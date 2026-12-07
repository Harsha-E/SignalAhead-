/**
 * Signal Ahead! — Documentary Web Audio Engine (story-audio.js)
 * Restrained ambient harmonic bed + contextual engineering cues.
 * Never autoplays before user gesture; persists preference in localStorage.
 */

const AUDIO_PREF_KEY = 'signal_ahead_doc_audio_v1';

class DocumentaryAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.ambientGain = null;
    this.ambientFilter = null;
    this.oscA = null;
    this.oscB = null;
    this.enabled = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  getSavedPreference() {
    try {
      return localStorage.getItem(AUDIO_PREF_KEY) === 'on';
    } catch {
      return false;
    }
  }

  savePreference(on) {
    try {
      localStorage.setItem(AUDIO_PREF_KEY, on ? 'on' : 'off');
    } catch {
      // Ignore storage errors
    }
  }

  ensureContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0;
    this.masterGain.connect(this.ctx.destination);

    // Subtle warm documentary ambient drone (low-passed 110Hz + 164.8Hz fifth)
    this.ambientFilter = this.ctx.createBiquadFilter();
    this.ambientFilter.type = 'lowpass';
    this.ambientFilter.frequency.value = 340;

    this.ambientGain = this.ctx.createGain();
    this.ambientGain.gain.value = 0.032;

    this.oscA = this.ctx.createOscillator();
    this.oscA.type = 'sine';
    this.oscA.frequency.value = 110;

    this.oscB = this.ctx.createOscillator();
    this.oscB.type = 'triangle';
    this.oscB.frequency.value = 164.81;

    this.oscA.connect(this.ambientFilter);
    this.oscB.connect(this.ambientFilter);
    this.ambientFilter.connect(this.ambientGain);
    this.ambientGain.connect(this.masterGain);

    this.oscA.start();
    this.oscB.start();
  }

  async toggle() {
    this.enabled = !this.enabled;
    this.savePreference(this.enabled);

    if (this.enabled) {
      this.ensureContext();
      if (this.ctx?.state === 'suspended') {
        await this.ctx.resume();
      }
      if (this.masterGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.linearRampToValueAtTime(0.85, now + 0.45);
      }
      this.playCue('chapter');
    } else if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(0, now + 0.3);
    }

    return this.enabled;
  }

  setAtmosphere(mode) {
    if (!this.enabled || !this.ctx || !this.ambientFilter) return;
    const now = this.ctx.currentTime;
    const targetFreq =
      mode === 'degraded' || mode === 'tunnel'
        ? 180
        : mode === 'predicted'
          ? 260
          : 360;
    this.ambientFilter.frequency.cancelScheduledValues(now);
    this.ambientFilter.frequency.setTargetAtTime(targetFreq, now, 0.35);
  }

  playCue(type) {
    if (!this.enabled || !this.ctx || !this.masterGain || this.reducedMotion) return;
    if (this.ctx.state === 'suspended') return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.masterGain);

    if (type === 'chapter') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(330, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.14);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.24);
    } else if (type === 'ping') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.03, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.14);
    } else if (type === 'tunnel') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(196, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.32);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.start(now);
      osc.stop(now + 0.38);
    } else if (type === 'confirm') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.08);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.05, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  }
}

export const docAudio = new DocumentaryAudio();
