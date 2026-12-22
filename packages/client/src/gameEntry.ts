import { defaultAppearance } from '@mmo/shared';
import { loadItemAssets } from './drops';
import { CharacterAssets } from './entities';
import { GameMenu } from './gameMenu';
import { Hud } from './hud';
import { loadNatureAssets } from './natureAssets';
import { loadLandscapeTextures } from './terrain';

export { Net } from './net';
export { prepareMap } from './prepareMap';
export { WebGLContextError, disposeRenderer, isWebGPU } from './renderer';
export { worldRenderer } from './worldRenderer';
export { RenderProfile } from './renderProfile';
export { prepareEntryModels, protectedEntryView } from './entryModels';

/** 登录提交时可以先取代码。确认进入后再绑定页面，选角和场景共用角色缓存。 */
export function createInterface() {
  const menu = new GameMenu(document.querySelector<HTMLDialogElement>('#game-menu')!);
  const hud = new Hud(document.getElementById('hud')!, document.getElementById('banner')!, menu);
  return { menu, hud, characters: new CharacterAssets() };
}

let assets: ReturnType<typeof loadAssets> | undefined;

async function loadAssets(characters: CharacterAssets) {
  const [items, landscape, nature, { Game }] = await Promise.all([
    loadItemAssets(), loadLandscapeTextures(), loadNatureAssets(), import('./game'), characters.load(defaultAppearance('male')),
  ]);
  return { items, landscape, nature, Game };
}

/** 仅在 welcome 后下载场景素材。重连可复用已完成的请求，失败时允许重试。 */
export function worldAssets(characters: CharacterAssets) {
  return assets ??= loadAssets(characters).catch((error: unknown) => {
    assets = undefined;
    throw error;
  });
}
