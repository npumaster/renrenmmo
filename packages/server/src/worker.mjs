// Worker 也通过项目使用的 tsx 加载共享 TypeScript 和工作区包。
import { tsImport } from 'tsx/esm/api';
import { workerData } from 'node:worker_threads';
await tsImport(workerData.role === 'gateway' ? './gatewayWorker.ts' : './workerTask.ts', import.meta.url);
