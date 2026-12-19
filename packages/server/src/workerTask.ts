import { parentPort, workerData } from 'node:worker_threads';
import { Pathfinder } from '@mmo/shared';
import type { PathJob } from './compute';
import { SnapshotPlanner } from './snapshots';
import { unpackFrame, type PackedFrame } from './syncFrame';

const port = parentPort!;
if (workerData.role === 'path') {
  const finder = new Pathfinder(workerData.map);
  port.on('message', (jobs: PathJob[]) => {
    const start = performance.now();
    const paths = jobs.map(job => ({
      ...job, path: finder.findPath(job.from.x, job.from.z, job.to.x, job.to.z),
    }));
    port.postMessage({ paths, elapsed: performance.now() - start });
  });
} else {
  const planner = new SnapshotPlanner();
  port.on('message', (input: PackedFrame) => {
    const batch = planner.build(unpackFrame(input, workerData.shard, workerData.count));
    port.postMessage(batch, [batch.bytes.buffer as ArrayBuffer, batch.ids.buffer as ArrayBuffer]);
  });
}
