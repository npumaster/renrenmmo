import { CameraRig } from '../src/camera';
import { Hud } from '../src/hud';
import { Input } from '../src/input';
import { VirtualJoystick } from '../src/virtualJoystick';

export { Hud };
export { VillagePanel } from '../src/villagePanel';
export { EnhancePanel } from '../src/enhancePanel';

/** 在真实画布和 HUD 上分发触点，仅替换世界与网络出口。 */
export function mountTouch(hud: Hud) {
  const root = document.querySelector<HTMLElement>('#app')!;
  const canvas = document.createElement('canvas');
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  root.append(canvas);
  const events: string[] = [];
  const input = new Input(canvas, new CameraRig(canvas, innerWidth / innerHeight).camera,
    () => events.push('moveTo'), () => { events.push('pick'); return true; },
    () => events.push('zoom'), () => events.push('rotate'));
  const joystick = new VirtualJoystick(root, canvas, p => events.push(p ? 'walk' : 'stop'),
    id => input.cancelTouchPointer(id), () => input.hasActiveLandscapeLook());
  input.setLandscapeTouchMode(true, hud.touch.media.matches);
  joystick.setFixedHost(hud.touch.stick);
  joystick.setVisible(true);
  hud.touch.onAttack = () => { events.push('start'); return true; };
  hud.touch.onHold = () => events.push('hold');
  hud.touch.onRelease = () => events.push('release');
  hud.touch.onInteract = () => events.push('interact');
  hud.onSkill = id => events.push(id);
  hud.onPanelVisibility = open => joystick.setVisible(!open);
  hud.touch.media.addEventListener('change', () => {
    hud.touch.cancel();
    joystick.setFixedHost(null);
    joystick.setVisible(false);
  });
  return events;
}
