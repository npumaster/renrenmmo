import { prepareBodyIndices, type BodyJob } from './bodyIndices';

self.addEventListener('message', (event: MessageEvent<BodyJob>) => {
  const indices = prepareBodyIndices(event.data);
  self.postMessage(indices, { transfer: [...indices.values()].map(index => index.buffer) });
});
