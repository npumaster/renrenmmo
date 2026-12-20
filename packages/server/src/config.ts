import { SERVER_PORT } from '@mmo/shared';
import { availableParallelism } from 'node:os';
import { PATH_BATCH } from './compute';

export interface Config {
  port: number;
  /** 监听的地址。不设置时监听所有网卡。 */
  host: string | undefined;
  /** 构建好的客户端所在的目录。设置后服务器同时提供页面，不设置时只提供接口。 */
  staticDir: string | undefined;
  /** 仅本机运维命令使用的 Unix 套接字；开发环境不配置时不开放。 */
  adminSocket: string | undefined;
  mapSeed: number;
  maxPlayers: number;
  pathWorkers: number;
  pathBatch: number;
  syncWorkers: number;
  syncPipeline: boolean;
  syncWorkerViews: boolean;
  gatewayPort: number;
  gatewaySharedPort: boolean;
  gatewayEarlyAck: boolean;
  saveConcurrency: number;
  databaseUrl: string;
  redisUrl: string;
}

/** 读取配置。本地开发时先加载 packages/server/.env，已经存在的环境变量优先。 */
export function loadConfig(): Config {
  try {
    process.loadEnvFile(new URL('../.env', import.meta.url));
  } catch (err) {
    // 没有 .env 是正常情况（比如线上直接用环境变量），其他错误要报出来。
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const cores = availableParallelism();
  const port = Number(process.env.PORT) || SERVER_PORT;
  const gatewayPort = integer('WS_GATEWAY_PORT', 0, 0, 65535);
  const gatewaySharedPort = integer('WS_GATEWAY_SHARED_PORT', 0, 0, 1) === 1;
  const gatewayEarlyAck = integer('WS_GATEWAY_EARLY_ACK', 0, 0, 1) === 1;
  if (gatewaySharedPort) {
    if (process.env.HOST !== '::1' && process.env.HOST !== '127.0.0.1') throw new Error('同端口网关只允许监听回环地址');
    if (gatewayPort || gatewayEarlyAck) throw new Error('同端口网关不能同时设置独立端口或提前确认');
  }
  if (gatewayPort && (process.env.HOST !== '127.0.0.1' || gatewayPort < 1024 || gatewayPort === 5173 ||
      gatewayPort === port)) throw new Error('独立网关端口仅限本机开发服');
  return {
    port,
    host: process.env.HOST || undefined,
    staticDir: process.env.STATIC_DIR || undefined,
    adminSocket: process.env.RENRENMMO_ADMIN_SOCKET || undefined,
    mapSeed: Number(process.env.MAP_SEED) || 20261127,
    maxPlayers: Number(process.env.MAX_PLAYERS) || 2000,
    pathWorkers: integer('PATH_WORKERS', cores >= 8 ? 4 : 2, 0, 8),
    pathBatch: integer('PATH_BATCH_SIZE', PATH_BATCH, 1, 32),
    syncWorkers: integer('SYNC_WORKER', cores >= 12 ? 4 : cores >= 6 ? 2 : 1, 0, 6),
    syncPipeline: integer('SYNC_PIPELINE', 1, 0, 1) === 1,
    syncWorkerViews: integer('SYNC_WORKER_VIEWS', 0, 0, 1) === 1,
    gatewayPort, gatewaySharedPort, gatewayEarlyAck,
    saveConcurrency: integer('SAVE_CONCURRENCY', 4, 1, 8),
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL'),
  };
}

function integer(name: string, fallback: number, min: number, max: number): number {
  if (process.env[name] === undefined) return fallback;
  const n = Number(process.env[name]);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} 必须是 ${min} 到 ${max} 的整数`);
  return n;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`缺少环境变量 ${name}。请参考 packages/server/.env.example 创建 packages/server/.env。`);
  }
  return value;
}
