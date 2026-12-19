#!/usr/bin/env bash
#
# 把仓库里已经提交的代码部署到本机，作为 systemd 服务运行。
#
# 用法（需要 root）：
#   deploy/deploy.sh [git 引用]        默认部署 HEAD。没有提交的改动不会被部署。
#
# 做的事情：
#   1. 把指定的提交导出到 /opt/renrenmmo/releases/<时间>-<提交>，和开发目录完全分开；
#   2. 在里面安装依赖、跑类型检查和单测、构建客户端，任何一步失败都不会影响正在运行的版本；
#   3. 把 /opt/renrenmmo/current 指向新版本，重启服务；
#   4. 检查服务是否正常；普通更新失败时切回上一个版本。世界坐标或法力格式变化时保留兼容版本。
#
# 第一次运行时会创建 /etc/renrenmmo/env（数据库和 Redis 的连接信息、端口），
# 内容取自仓库里的 packages/server/.env。之后要改配置就直接改这个文件，再重启服务。
#
# 重启服务时在线的玩家会断线（位置和血量会先保存），怪物全部重新生成。

set -euo pipefail

SERVICE=renrenmmo
APP_DIR=/opt/renrenmmo
ENV_DIR=/etc/renrenmmo
ENV_FILE="$ENV_DIR/env"
UNIT_FILE="/etc/systemd/system/$SERVICE.service"
# 旧安装只用于首次迁移和失败回退；不能从开发配置覆盖线上连接信息。
LEGACY_SERVICE=renrengame
LEGACY_APP_DIR=/opt/renrengame
LEGACY_ENV_FILE=/etc/renrengame/env
# 第一次部署时写进配置文件的默认值。
DEFAULT_PORT=5173
DEFAULT_HOST=::1
KEEP_RELEASES=3

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REF="${1:-HEAD}"

say() { printf '[deploy] %s\n' "$*"; }
die() { printf '[deploy] 失败：%s\n' "$*" >&2; exit 1; }
# 执行一条命令，成功时不输出，失败时把它的输出打印出来。
quiet() {
  local log
  log="$(mktemp)"
  if "$@" > "$log" 2>&1; then
    rm -f "$log"
  else
    cat "$log" >&2
    rm -f "$log"
    return 1
  fi
}

[ "$(id -u)" -eq 0 ] || die "需要用 root 运行。"
for cmd in git node pnpm curl systemctl ss flock; do
  command -v "$cmd" >/dev/null || die "找不到命令 $cmd。"
done

commit="$(git -C "$REPO_DIR" rev-parse --verify --quiet "$REF^{commit}")" || die "找不到提交 $REF。"
short="$(git -C "$REPO_DIR" rev-parse --short "$commit")"
if [ -n "$(git -C "$REPO_DIR" status --porcelain)" ]; then
  say "注意：工作区有没提交的改动，它们不会被部署。"
fi

# ---- 配置文件 ----

install -d -m 700 "$ENV_DIR"
exec 9>"$ENV_DIR/deploy.lock"
flock -n 9 || die "另一个部署正在执行。"

legacy_current="$(readlink -f "$LEGACY_APP_DIR/current" 2>/dev/null || true)"
migrating=0
legacy_active=0
legacy_enabled=0
if [ ! -e "$APP_DIR/current" ] && [ ! -L "$APP_DIR/current" ] && [ -d "$legacy_current" ]; then
  migrating=1
fi
if systemctl is-active --quiet "$LEGACY_SERVICE"; then
  legacy_active=1
  [ "$migrating" = 1 ] || die "旧服务 $LEGACY_SERVICE 仍在运行，请先确认两个安装的状态。"
  systemctl is-active --quiet "$SERVICE" && die "新旧服务同时运行，不能自动迁移。"
fi
if systemctl is-enabled --quiet "$LEGACY_SERVICE"; then legacy_enabled=1; fi

if [ "$migrating" = 1 ]; then
  [ -f "$LEGACY_ENV_FILE" ] || die "旧安装缺少线上配置 $LEGACY_ENV_FILE，不能使用开发配置代替。"
  if [ -f "$ENV_FILE" ]; then
    cmp -s "$LEGACY_ENV_FILE" "$ENV_FILE" || die "新旧线上配置不一致，请核对后再迁移。"
  else
    install -m 600 "$LEGACY_ENV_FILE" "$ENV_FILE"
  fi
  say "迁移旧安装：沿用原有线上配置，构建完成后切换服务。"
fi

if [ ! -f "$ENV_FILE" ]; then
  source_env="$REPO_DIR/packages/server/.env"
  [ -f "$source_env" ] || die "没有 $ENV_FILE，也没有 $source_env 可以用来生成它。"
  install -d -m 700 "$ENV_DIR"
  (
    umask 077
    {
      echo "# renrenmmo 线上服务的配置。改完之后执行 systemctl restart $SERVICE 生效。"
      grep -E '^(DATABASE_URL|REDIS_URL|MAP_SEED|MAX_PLAYERS|PATH_WORKERS|PATH_BATCH_SIZE|SYNC_WORKER|SYNC_PIPELINE|SAVE_CONCURRENCY)=' "$source_env"
      echo "PORT=$DEFAULT_PORT"
      echo "# 只监听本机，外面的访问都经过前面的代理（HTTPS）。"
      echo "HOST=$DEFAULT_HOST"
    } > "$ENV_FILE"
  )
  grep -q '^DATABASE_URL=' "$ENV_FILE" && grep -q '^REDIS_URL=' "$ENV_FILE" \
    || { rm -f "$ENV_FILE"; die "$source_env 里缺少 DATABASE_URL 或 REDIS_URL。"; }
  say "创建了 $ENV_FILE（只有 root 能读）。"
fi

env_value() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-; }
port="$(env_value PORT)"; port="${port:-8080}"
host="$(env_value HOST)"; host="${host:-127.0.0.1}"
case "$host" in *:*) health_url="http://[$host]:$port/stats" ;; *) health_url="http://$host:$port/stats" ;; esac

# 服务还没在跑、端口却被别的程序占着（比如开发服务器），启动一定会失败，提前说清楚。
if ! systemctl is-active --quiet "$SERVICE" && [ "$legacy_active" = 0 ] && [ -n "$(ss -ltnH "sport = :$port")" ]; then
  die "端口 $port 已经被别的程序占用（开发服务器还开着？）。先把它停掉，或者改 $ENV_FILE 里的 PORT。"
fi

# ---- 准备新版本 ----

release="$APP_DIR/releases/$(date -u +%Y%m%d-%H%M%S)-$short"
say "部署 $short 到 $release"
install -d -m 755 "$APP_DIR" "$APP_DIR/releases" "$release"
# 构建失败清理新目录。切换失败时检查旧服是否兼容新存档。
discard_release=1
switched=0
incompatible_migration=""
previous="$(readlink -f "$APP_DIR/current" 2>/dev/null || true)"
switch_to() {
  ln -sfn "$1" "$APP_DIR/current.new"
  mv -T "$APP_DIR/current.new" "$APP_DIR/current"
}
healthy() {
  local service="${1:-$SERVICE}"
  for _ in $(seq 1 30); do
    sleep 1
    systemctl is-active --quiet "$service" || continue
    curl -fsS -m 2 -o /dev/null "$health_url" 2>/dev/null && return 0
  done
  return 1
}
cleanup() {
  local status=$?
  trap - EXIT
  if [ "$status" -ne 0 ] && [ "$switched" = 1 ]; then
    set +e
    if [ -n "$incompatible_migration" ]; then
      # 新格式可能已由运维提前迁移或随新服启动生效。旧服不能安全读写这些存档。
      discard_release=0
      say "本次包含${incompatible_migration}迁移，不能自动回退；已保留新版本，请检查服务日志。"
      exit "$status"
    fi
    say "切换失败，恢复原服务…"
    # 停不下来时保留新目录，不让两个游戏进程同时写同一份存档。
    if ! systemctl stop "$SERVICE"; then
      say "无法停止新服务，已保留新目录，请检查 systemd 状态。"
      exit "$status"
    fi
    if [ "$migrating" = 1 ]; then
      systemctl disable --quiet "$SERVICE"
      rm -f "$APP_DIR/current"
      if [ "$legacy_enabled" = 1 ]; then systemctl enable --quiet "$LEGACY_SERVICE"; fi
      if [ "$legacy_active" = 1 ]; then
        systemctl start "$LEGACY_SERVICE"
        healthy "$LEGACY_SERVICE" && say "旧服务已恢复。" || say "旧服务恢复失败，请检查日志。"
      fi
    elif [ -n "$previous" ] && [ -d "$previous" ]; then
      if ! switch_to "$previous"; then
        say "无法恢复旧版本链接，已保留新目录，请检查目录权限。"
        exit "$status"
      fi
      systemctl restart "$SERVICE"
      healthy && say "上一个版本已经恢复运行。" || say "上一个版本恢复失败，请检查日志。"
    else
      systemctl disable --quiet "$SERVICE"
      rm -f "$APP_DIR/current"
    fi
  fi
  if [ "$discard_release" = 1 ]; then rm -rf "$release"; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

git -C "$REPO_DIR" archive --format=tar "$commit" | tar -x -C "$release"
echo "$commit" > "$release/REVISION"
rollback_target="$previous"
if [ "$migrating" = 1 ]; then rollback_target="$legacy_current"; fi
# 游戏内容有变动时检查小版本号。同一提交、回退到祖先提交和单独补记上线时间沿用原版本号。
# 经明确确认的同版本更新可单次设置 RENRENMMO_ALLOW_SAME_VERSION=1，其他发布检查照常执行。
version_file=packages/shared/src/constants.ts
if [ -n "$rollback_target" ] && [ -f "$rollback_target/REVISION" ] && [ -f "$rollback_target/$version_file" ]; then
  prior_commit="$(cat "$rollback_target/REVISION")"
  if git -C "$REPO_DIR" cat-file -e "$prior_commit^{commit}" &&
     ! git -C "$REPO_DIR" merge-base --is-ancestor "$commit" "$prior_commit" &&
     ! git -C "$REPO_DIR" diff --quiet "$prior_commit" "$commit" -- packages package.json pnpm-lock.yaml \
       ':(exclude)packages/*/test/**' ':(exclude)packages/*/scripts/**' ':(exclude)**/*.md'; then
    node --input-type=module - "$rollback_target/$version_file" "$release/$version_file" <<'JS' || die "请递增游戏小版本号，并同步 README.md 和 docs/RELEASE_NOTES.md。"
import { readFileSync } from 'node:fs';
function version(path) {
  const match = readFileSync(path, 'utf8').match(/^export const GAME_VERSION\s*=\s*['"](\d+\.\d+\.\d+)['"]/m);
  if (!match) throw Error('无法读取 GAME_VERSION');
  return match[1];
}
const oldVersion = version(process.argv[2]);
const nextVersion = version(process.argv[3]);
const [oldMajor, oldMinor] = oldVersion.split('.').map(Number);
const [major, minor] = nextVersion.split('.').map(Number);
if (process.env.RENRENMMO_ALLOW_SAME_VERSION === '1' && nextVersion === oldVersion) {
  console.log(`[deploy] 已确认同版本发布 ${nextVersion}`);
  process.exit(0);
}
if (major < oldMajor || (major === oldMajor && minor <= oldMinor)) process.exit(1);
JS
  fi
fi
compact_migration=packages/server/migrations/027_compact_valley.sql
backup_world=0
backup_version=027
profession_migration=packages/server/migrations/028_professions.sql
ranger_migration=packages/server/migrations/029_ranger_weapons.sql
isle_migration=packages/server/migrations/035_iron_isle.sql
if [ -n "$rollback_target" ] && [ -f "$rollback_target/$isle_migration" ] && [ ! -f "$release/$isle_migration" ]; then
  die "目标版本不能读取铁心洲坐标，请一并还原数据库和发布版本。"
fi
mining_migration=packages/server/migrations/034_mining.sql
if [ -n "$rollback_target" ] && [ -f "$rollback_target/$mining_migration" ] && [ ! -f "$release/$mining_migration" ]; then
  die "目标版本不能保存矿镐和宝石，请一并还原数据库和发布版本。"
fi
attribute_migration=packages/server/migrations/033_character_attributes.sql
if [ -n "$rollback_target" ] && [ -f "$rollback_target/$attribute_migration" ] && [ ! -f "$release/$attribute_migration" ]; then
  die "目标版本会按旧上限截断生命和法力，请使用能读取永久属性的版本。"
fi
if [ -n "$rollback_target" ] && [ -f "$rollback_target/$ranger_migration" ] && [ ! -f "$release/$ranger_migration" ]; then
  die "目标版本的武器职业限制与新存档不兼容，请一起还原数据库和发布版本。"
fi
if [ -n "$rollback_target" ] && [ -f "$rollback_target/$profession_migration" ] && [ ! -f "$release/$profession_migration" ]; then
  die "目标版本无法读取四职业存档，请按职业恢复说明一起还原数据库和发布版本。"
fi
if [ -n "$rollback_target" ] && [ -f "$rollback_target/$compact_migration" ] && [ ! -f "$release/$compact_migration" ]; then
  die "目标版本无法读取缩图后的坐标，请按地图恢复说明一起还原数据库和发布版本。"
fi
if [ -f "$release/$isle_migration" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/$isle_migration" ]; then
  incompatible_migration="铁心洲与河谷坐标"
  backup_world=1
  backup_version=035
elif [ -f "$release/$mining_migration" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/$mining_migration" ]; then
  incompatible_migration="矿镐与武器宝石"
  backup_world=1
  backup_version=034
elif [ -f "$release/$attribute_migration" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/$attribute_migration" ]; then
  incompatible_migration="永久属性"
  backup_world=1
  backup_version=033
elif [ -f "$release/$ranger_migration" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/$ranger_migration" ]; then
  incompatible_migration="游侠武器"
  backup_world=1
  backup_version=029
elif [ -f "$release/$profession_migration" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/$profession_migration" ]; then
  incompatible_migration="四职业存档"
  backup_world=1
  backup_version=028
elif [ -f "$release/$compact_migration" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/$compact_migration" ]; then
  incompatible_migration="河谷缩图坐标"
  backup_world=1
elif [ -f "$release/packages/server/migrations/026_river_valley.sql" ] &&
   [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
   [ ! -f "$rollback_target/packages/server/migrations/026_river_valley.sql" ]; then
  incompatible_migration="七桥河谷坐标"
elif [ -f "$release/packages/server/migrations/025_fractional_mana.sql" ] &&
   [ -n "$rollback_target" ] && [ -f "$rollback_target/packages/server/migrations/019_mage_class.sql" ] &&
   [ ! -f "$rollback_target/packages/server/migrations/025_fractional_mana.sql" ]; then
  incompatible_migration="小数法力"
elif [ -f "$release/packages/server/migrations/023_expand_world.sql" ] &&
     [ -n "$rollback_target" ] && [ -d "$rollback_target" ] &&
     [ ! -f "$rollback_target/packages/server/migrations/023_expand_world.sql" ]; then
  incompatible_migration="世界坐标"
fi

say "安装依赖、检查、构建…"
(
  cd "$release"
  # 检查和构建不需要数据库，也不该读到线上的配置。
  unset DATABASE_URL REDIS_URL RENRENMMO_ALLOW_SAME_VERSION
  # Git 只保存动作清单。新版本按提交中的摘要逐一校验本机动作，旧版本不受影响。
  if [ -f packages/client/combat-manifest.json ]; then
    if [ -z "${RENRENMMO_COMBAT_DIR:-}" ] && [ -d "$REPO_DIR/local-assets/combat" ]; then
      export RENRENMMO_COMBAT_DIR="$REPO_DIR/local-assets/combat"
    fi
    if [ -n "${RENRENMMO_COMBAT_DIR:-}" ] && [ "$RENRENMMO_COMBAT_DIR" != off ]; then
      say "构建时校验并载入本机持械动作包。"
    else
      say "使用基础持械动作。"
    fi
  fi
  quiet pnpm install --frozen-lockfile || die "安装依赖失败。"
  quiet pnpm typecheck || die "类型检查没有通过。"
  quiet pnpm test || die "单测没有通过。"
  quiet pnpm build || die "客户端构建失败。"
)
[ -f "$release/packages/client/dist/index.html" ] || die "构建没有产出 index.html。"
asset_previous="$previous"
if [ "$migrating" = 1 ]; then asset_previous="$legacy_current"; fi
bash "$REPO_DIR/deploy/retain-client-assets.sh" "$release" "$KEEP_RELEASES" "$asset_previous"

# ---- systemd 服务 ----

node_bin="$(readlink -f "$(command -v node)")"
unit_tmp="$(mktemp)"
cat > "$unit_tmp" <<EOF
[Unit]
Description=renrenmmo 游戏服务器（奇幻冒险3D网页MMO）
After=network-online.target postgresql.service redis-server.service
# 数据库或 Redis 暂时连不上时一直重试，不要重试几次就放弃。
StartLimitIntervalSec=0

[Service]
Type=simple
# 用一个临时的、没有任何权限的系统用户运行，不用 root。
DynamicUser=yes
WorkingDirectory=$APP_DIR/current/packages/server
Environment=NODE_ENV=production
Environment=STATIC_DIR=$APP_DIR/current/packages/client/dist
Environment=RENRENMMO_ADMIN_SOCKET=/run/renrenmmo/announce.sock
EnvironmentFile=$ENV_FILE
RuntimeDirectory=renrenmmo
RuntimeDirectoryMode=0700
ExecStart=$node_bin --import tsx src/index.ts
Restart=always
RestartSec=3
# 收到 SIGTERM 后服务器会先保存所有在线角色再退出。
TimeoutStopSec=15
NoNewPrivileges=yes
ProtectHome=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes

[Install]
WantedBy=multi-user.target
EOF
if ! cmp -s "$unit_tmp" "$UNIT_FILE"; then
  install -m 644 "$unit_tmp" "$UNIT_FILE"
  systemctl daemon-reload
  say "更新了 $UNIT_FILE"
fi
rm -f "$unit_tmp"

# ---- 切换并重启 ----

check_old_saves() {
  curl -fsS -m 2 "$health_url" | node -e '
    const stats = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (stats.unsavedCharacters !== 0 || stats.pendingPvpTransfers !== 0) process.exit(1);
  ' || die "旧服仍有未确认的存档或无法获取统计，已中止切换。请保留当前进程并检查写库日志。"
}

# 旧服关停时写库失败仍会退出。首次切换前跨两个自动存档周期检查，不能靠重启清除积压。
old_running=0
if [ -n "$incompatible_migration" ] &&
   { systemctl is-active --quiet "$SERVICE" || [ "$legacy_active" = 1 ]; }; then
  old_running=1
  say "检查旧服存档是否已经写入…"
  for round in 1 2 3; do
    if [ "$round" -gt 1 ]; then sleep 5; fi
    check_old_saves
  done
fi

# 跨越不兼容的存档迁移时，按最新迁移号备份一次。导出或验证失败仍保留旧服务和发布链接。
if [ "$backup_world" = 1 ]; then
  install -d -m 700 "$APP_DIR/backups"
  backup="$(mktemp -d "$APP_DIR/backups/before-${backup_version}-XXXXXX")"
  if ! (umask 077 && node "$release/deploy/backup-world.mjs" "$ENV_FILE" "$backup" "$rollback_target"); then
    die "首次${incompatible_migration}迁移前备份失败，未切换版本。请检查 $backup。"
  fi
  say "迁移前数据库和地图种子已备份到 $backup。"
  # 导出期间仍然有玩家写档。原先在线的旧服若已失联，也必须中止切换。
  if [ "$old_running" = 1 ] || systemctl is-active --quiet "$SERVICE"; then
    say "备份完成，复查旧服存档…"
    check_old_saves
  fi
fi

# 只给本次构建中待发布的登录页填入切换时间，已有的上线记录保持原样。
entry="$release/packages/client/dist/index.html"
pending='<span data-release-pending>待发布</span>'
if grep -Fq "$pending" "$entry"; then
  stamp="$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M')"
  sed -i "s|$pending|北京时间 <time datetime=\"${stamp/ /T}:00+08:00\">$stamp</time>|" "$entry"
  say "登录页版本说明已写入北京时间 $stamp"
fi

switch_to "$release"
switched=1
systemctl enable --quiet "$SERVICE"
if [ "$legacy_active" = 1 ]; then systemctl stop "$LEGACY_SERVICE"; fi
systemctl restart "$SERVICE"

if healthy; then
  if [ "$migrating" = 1 ]; then
    if [ "$legacy_enabled" = 1 ]; then systemctl disable --quiet "$LEGACY_SERVICE"; fi
    say "已停用旧服务的开机启动；旧目录和配置保留作迁移备份。"
  fi
  discard_release=0
  switched=0
  say "服务正常：$(curl -fsS -m 2 "$health_url")"
else
  say "新版本没有正常启动，最近的日志："
  journalctl -u "$SERVICE" -n 30 --no-pager || true
  die "部署没有完成。"
fi

# 只保留最近的几个版本。
ls -1d "$APP_DIR"/releases/*/ | sort | head -n "-$KEEP_RELEASES" | while read -r old; do
  [ "$(readlink -f "$old")" = "$(readlink -f "$APP_DIR/current")" ] || rm -rf "$old"
done

say "完成。当前版本 $short，日志：journalctl -u $SERVICE -f"
