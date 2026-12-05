export {
  isStudioSoundEnabled,
  playCreditChime,
  playPoolAlert,
  playShieldLock,
  playSliceTick,
  setStudioSoundEnabled,
  toggleStudioSound,
} from './soundFx';

import { playShieldLock, playSliceTick } from './soundFx';

export function playCopyTick(): void {
  playSliceTick();
}

export function playScanComplete(): void {
  playShieldLock();
}

export function playShieldVerified(): void {
  playShieldLock();
}
