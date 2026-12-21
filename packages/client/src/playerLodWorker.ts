import { simplifyPlayer } from './playerLodSimplify.ts';
import type { LodInput } from './playerLod.ts';

self.onmessage = async (event: MessageEvent<LodInput>) => {
  const indices = await simplifyPlayer(event.data).catch(() => null);
  self.postMessage(indices, { transfer: indices ? [indices.buffer] : [] });
};
