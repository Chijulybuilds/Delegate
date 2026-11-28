import { wakePhraseMatches } from '@delegate/shared';

/**
 * Listens for "Hey <name>" while Delegate is open and on screen, using the browser's own speech
 * recognition (Chrome and Edge, on computers and Android). Nothing goes to Gemini until the phrase
 * is heard. Browsers stop listening on their own every so often; this restarts quietly.
 */

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionCtor = new () => Recognition;

const ctor = (): RecognitionCtor | null => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const wakeWordSupported = () => typeof window !== 'undefined' && !!ctor();

export type WakeState = 'off' | 'listening' | 'paused' | 'denied' | 'unsupported';

export class WakeWordListener {
  private rec: Recognition | null = null;
  private want = false;
  private paused = false;
  private failures = 0;
  private restartTimer: number | null = null;

  constructor(
    private name: string,
    private onWake: () => void,
    private onState: (s: WakeState) => void,
  ) {}

  setName(name: string) {
    this.name = name;
  }

  start() {
    const Ctor = ctor();
    if (!Ctor) return this.onState('unsupported');
    this.want = true;
    this.paused = false;
    this.failures = 0;
    this.listen();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** While a conversation has the microphone. */
  pause() {
    this.paused = true;
    this.halt();
    if (this.want) this.onState('paused');
  }

  resume() {
    if (!this.want) return;
    this.paused = false;
    this.listen();
  }

  stop() {
    this.want = false;
    this.halt();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.onState('off');
  }

  private onVisibility = () => {
    if (document.hidden) this.halt();
    else if (this.want && !this.paused) this.listen();
  };

  private halt() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const r = this.rec;
    this.rec = null;
    if (r) {
      r.onend = null;
      r.onresult = null;
      r.onerror = null;
      try {
        r.abort();
      } catch {
        /* not running */
      }
    }
  }

  private listen() {
    if (!this.want || this.paused || document.hidden || this.rec) return;
    const Ctor = ctor();
    if (!Ctor) return this.onState('unsupported');
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || 'en-US';
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i]?.[0]?.transcript ?? '';
        if (wakePhraseMatches(said, this.name)) {
          this.failures = 0;
          this.pause();
          this.onWake();
          return;
        }
      }
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.want = false;
        this.halt();
        this.onState('denied');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.failures++;
      }
    };
    r.onend = () => {
      this.rec = null;
      if (!this.want || this.paused || document.hidden) return;
      // Restart quietly; back off if it keeps failing (e.g. offline).
      const wait = Math.min(30_000, 250 * 2 ** Math.min(this.failures, 7));
      this.restartTimer = window.setTimeout(() => this.listen(), wait);
    };
    this.rec = r;
    try {
      r.start();
      this.onState('listening');
    } catch {
      this.rec = null;
    }
  }
}
