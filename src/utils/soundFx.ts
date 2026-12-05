const SOUND_STORAGE_KEY = 'clipfy_sound_enabled';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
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
      window.localStorage.setItem(
        SOUND_STORAGE_KEY,
        enabled ? 'true' : 'false'
      );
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
    playSliceTick();
  }
  return next;
}

function scheduleTone(options: {
  startFreq: number;
  endFreq?: number;
  durationSec: number;
  delaySec?: number;
  gainPeak: number;
  type?: OscillatorType;
  lowPassHz?: number;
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
      osc.frequency.exponentialRampToValueAtTime(
        options.endFreq,
        now + options.durationSec
      );
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(options.gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.durationSec);

    if (options.lowPassHz && typeof ctx.createBiquadFilter === 'function') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(options.lowPassHz, now);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + options.durationSec + 0.025);
  } catch {
    // Never interrupt UX if Web Audio playback fails
  }
}

/**
 * Soft, warm two-note emerald harmonic chime triggered when claiming daily
 * Studio Credits or completing a +$1.00 activation step.
 */
export function playCreditChime(): void {
  // Note 1: E5 fundamental + warm octave shimmer
  scheduleTone({
    startFreq: 659.25,
    durationSec: 0.16,
    delaySec: 0,
    gainPeak: 0.032,
    type: 'sine',
  });
  scheduleTone({
    startFreq: 1318.5,
    durationSec: 0.14,
    delaySec: 0,
    gainPeak: 0.01,
    type: 'sine',
    lowPassHz: 2400,
  });
  // Note 2: B5 fifth interval resolve
  scheduleTone({
    startFreq: 987.77,
    durationSec: 0.24,
    delaySec: 0.085,
    gainPeak: 0.034,
    type: 'sine',
    lowPassHz: 2600,
  });
}

/**
 * Crisp low-pass percussive lock tone triggered when Rejection Shield verifies
 * a caption or a campaign brief audit finishes.
 */
export function playShieldLock(): void {
  // Low-pass percussive body lock
  scheduleTone({
    startFreq: 310,
    endFreq: 165,
    durationSec: 0.095,
    delaySec: 0,
    gainPeak: 0.04,
    type: 'triangle',
    lowPassHz: 820,
  });
  // Clean harmonic lock confirmation ping
  scheduleTone({
    startFreq: 880,
    durationSec: 0.18,
    delaySec: 0.06,
    gainPeak: 0.03,
    type: 'sine',
    lowPassHz: 2200,
  });
}

/**
 * Subtle high-precision UI click when SLICE responds or campaigns switch.
 */
export function playSliceTick(): void {
  scheduleTone({
    startFreq: 1020,
    endFreq: 1360,
    durationSec: 0.048,
    delaySec: 0,
    gainPeak: 0.024,
    type: 'triangle',
    lowPassHz: 2800,
  });
}

/**
 * Gentle two-pulse radar ping when a watched campaign pool warning triggers.
 */
export function playPoolAlert(): void {
  scheduleTone({
    startFreq: 880,
    endFreq: 830,
    durationSec: 0.13,
    delaySec: 0,
    gainPeak: 0.028,
    type: 'sine',
    lowPassHz: 1900,
  });
  scheduleTone({
    startFreq: 740,
    endFreq: 698,
    durationSec: 0.16,
    delaySec: 0.15,
    gainPeak: 0.026,
    type: 'sine',
    lowPassHz: 1700,
  });
}
