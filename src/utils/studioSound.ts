const SOUND_STORAGE_KEY = 'clipfy_sound_enabled';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function isStudioSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== 'false' && raw !== '0';
  } catch {
    return true;
  }
}

export function setStudioSoundEnabled(enabled: boolean): boolean {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Ignore storage quota errors
    }
  }
  return enabled;
}

export function toggleStudioSound(): boolean {
  const next = !isStudioSoundEnabled();
  setStudioSoundEnabled(next);
  if (next) {
    playCopyTick();
  }
  return next;
}

function playTone(options: {
  startFreq: number;
  endFreq?: number;
  durationSec: number;
  delaySec?: number;
  gainPeak: number;
  type?: OscillatorType;
}) {
  if (!isStudioSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime + (options.delaySec ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = options.type ?? 'sine';
    osc.frequency.setValueAtTime(options.startFreq, now);
    if (options.endFreq && options.endFreq !== options.startFreq) {
      osc.frequency.exponentialRampToValueAtTime(options.endFreq, now + options.durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(options.gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + options.durationSec + 0.02);
  } catch {
    // Never interrupt UX if Web Audio playback fails
  }
}

export function playCopyTick(): void {
  playTone({
    startFreq: 980,
    endFreq: 1320,
    durationSec: 0.055,
    gainPeak: 0.028,
    type: 'triangle',
  });
}

export function playScanComplete(): void {
  playTone({
    startFreq: 523.25, // C5
    durationSec: 0.11,
    delaySec: 0,
    gainPeak: 0.032,
    type: 'sine',
  });
  playTone({
    startFreq: 659.25, // E5
    durationSec: 0.14,
    delaySec: 0.065,
    gainPeak: 0.036,
    type: 'sine',
  });
  playTone({
    startFreq: 783.99, // G5
    durationSec: 0.2,
    delaySec: 0.13,
    gainPeak: 0.034,
    type: 'sine',
  });
}

export function playShieldVerified(): void {
  playTone({
    startFreq: 587.33, // D5
    durationSec: 0.1,
    delaySec: 0,
    gainPeak: 0.032,
    type: 'triangle',
  });
  playTone({
    startFreq: 880, // A5
    durationSec: 0.19,
    delaySec: 0.075,
    gainPeak: 0.038,
    type: 'sine',
  });
}
