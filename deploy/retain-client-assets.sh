#!/usr/bin/env bash
# 已打开的登录页会在进场或选角时才请求带哈希的脚本。切换版本时保留它引用的旧文件。
set -euo pipefail

release=$1
keep=$2
current=$3
assets=packages/client/dist/assets

# 单独记录本版自己构建的文件，避免旧文件被每一版继续向后传递。硬链接不重复占用磁盘。
cp -al "$release/$assets" "$release/built-assets"
mapfile -t previous < <(find "$(dirname "$release")" -mindepth 1 -maxdepth 1 -type d ! -path "$release" ! -path "$current" | LC_ALL=C sort -r)
if [[ -d "$current" ]]; then previous=("$current" "${previous[@]}"); fi
for old in "${previous[@]:0:$((keep - 1))}"; do
  source_assets="$old/built-assets"
  # 首次使用本流程时，已有发布目录的 assets 就是当时的原始产物。
  if [[ ! -d "$source_assets" ]]; then source_assets="$old/$assets"; fi
  if [[ -d "$source_assets" ]]; then
    tar -C "$source_assets" -cf - . | tar -C "$release/$assets" --skip-old-files -xf -
  fi
done
