/**
 * Signal Ahead! — Reading Voice Narrator (story-voice.js)
 * Uses ElevenLabs TTS via Cloudflare Worker (/api/tts) when SIGNAL_AHEAD_API_BASE
 * is configured with ELEVENLABS_API_KEY, and falls back cleanly to Web Speech API
 * (window.speechSynthesis) so narration works locally and on GitHub Pages with zero exposed secrets.
 */

export const SLIDE_SCRIPTS = Object.freeze({
  '01': 'What happens when signal vanishes? The network fails. The delivery shouldn’t. Signal Ahead uses predictive connectivity intelligence for freight corridors where networks disappear.',
  '02': 'Why do standard apps collapse? They discover failure only after requests time out, stalling P0 confirmations and saturating weak links with heavy photos.',
  '03': 'What if we predicted the drop? WebPulse runs 1 hertz Holt double exponential smoothing to project round-trip time 15 seconds ahead, catching tunnel ramps before blackouts.',
  '04': 'How do we protect critical writes? Priority scheduling keeps P0 deliveries durable in IndexedDB, coalesces P1 fleet reads, and defers heavy P2 photos until recovery.',
  '05': 'Why Rust WebAssembly over 2.5D depth? A 1.4 kilobyte no-std Rust engine computes Catmull-Rom road tangents and Tunnel Sector 4 occlusion at 60 frames per second.',
  '06': 'Where is the measured proof? The Network Lab runs six deterministic chaos presets and side-by-side Standard versus WebPulse A/B benchmarks.',
  '07': 'What does the operator see? The live Dispatcher Console stays synced in real time with WebPulse signal transitions and offline-first durability.',
  '08': 'Connectivity is unpredictable. Delivery shouldn’t be. From Dispatcher UI and 15-second telemetry to Service Worker, Cloudflare Worker, and Supabase Postgres.',
});

class StoryVoiceNarrator {
  constructor() {
    this.enabled = false;
    this.currentAudio = null;
    this.audioCache = new Map();
    this.abortCtrl = null;
    this.onStateChange = null;
  }

  isEnabled() {
    return this.enabled;
  }

  stop() {
    if (this.abortCtrl) {
      this.abortCtrl.abort();
      this.abortCtrl = null;
    }
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.currentTime = 0;
      this.currentAudio = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  toggle(activeChapter) {
    this.enabled = !this.enabled;
    if (!this.enabled) {
      this.stop();
    } else if (activeChapter) {
      this.speakChapter(activeChapter);
    }
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(this.enabled);
    }
    return this.enabled;
  }

  async speakChapter(chapterId) {
    if (!this.enabled) return;
    const text = SLIDE_SCRIPTS[chapterId];
    if (!text) return;

    this.stop();

    const apiBase = typeof window !== 'undefined' ? window.SIGNAL_AHEAD_API_BASE : '';
    if (apiBase) {
      const played = await this.tryElevenLabs(`${apiBase.replace(/\/$/, '')}/api/tts`, text);
      if (played) return;
    }

    this.speakWithBrowserVoice(text);
  }

  async tryElevenLabs(endpoint, text) {
    try {
      let objectUrl = this.audioCache.get(text);
      if (!objectUrl) {
        this.abortCtrl = new AbortController();
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
          signal: this.abortCtrl.signal,
        });
        if (!res.ok) return false;
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        this.audioCache.set(text, objectUrl);
      }

      if (!this.enabled) return true;
      const audio = new Audio(objectUrl);
      this.currentAudio = audio;
      await audio.play();
      return true;
    } catch {
      return false;
    }
  }

  speakWithBrowserVoice(text) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.02;
      utter.pitch = 0.98;
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => /en/i.test(v.lang) && /(natural|google|microsoft|aria|daniel|samantha)/i.test(v.name)) ||
        voices.find((v) => /en/i.test(v.lang));
      if (preferred) utter.voice = preferred;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis restrictions
    }
  }
}

export const storyVoice = new StoryVoiceNarrator();
