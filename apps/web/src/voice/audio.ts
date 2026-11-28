/**
 * Audio for the voice assistant. Gemini Live takes raw 16-bit PCM at 16 kHz and answers with
 * 16-bit PCM at 24 kHz (little-endian, base64 in JSON). The microphone runs at whatever rate the
 * device uses (often 48 kHz), so a tiny AudioWorklet resamples it to 16 kHz off the main thread.
 */

/** The worklet lives in /public: the site's security policy doesn't allow scripts built on the fly. */
const WORKLET_URL = '/voice/pcm16-capture.js';

export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): ArrayBuffer {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes.buffer;
}

export class MicError extends Error {}

/** The microphone, as 100 ms chunks of 16 kHz PCM. */
export class MicCapture {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  /** 0–1, for the "listening" animation. */
  level = 0;

  async start(onChunk: (base64: string) => void) {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      throw new MicError('Allow the microphone to talk to the assistant.');
    }
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule(WORKLET_URL);
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'pcm16-capture');
    this.node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      this.level = e.data.level;
      onChunk(toBase64(e.data.pcm));
    };
    source.connect(this.node);
    // Worklets only run when connected to the output; a muted gain keeps the mic out of the speakers.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(this.ctx.destination);
  }

  stop() {
    this.node?.port.close();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => undefined);
    this.node = null;
    this.stream = null;
    this.ctx = null;
    this.level = 0;
  }
}

/** Plays Gemini's 24 kHz PCM in order, gaplessly; `interrupt()` stops at once (the person spoke over it). */
export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private next = 0;
  private playing = new Set<AudioBufferSourceNode>();

  private context() {
    this.ctx ??= new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Call from a click or tap first: browsers only allow sound after the person did something. */
  unlock() {
    this.context();
  }

  get speaking() {
    return this.playing.size > 0;
  }

  play(base64: string) {
    const ctx = this.context();
    const pcm = new Int16Array(fromBase64(base64));
    if (!pcm.length) return;
    const buf = ctx.createBuffer(1, pcm.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 0x8000;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    this.next = Math.max(this.next, ctx.currentTime + 0.03);
    src.start(this.next);
    this.next += buf.duration;
    this.playing.add(src);
    src.onended = () => this.playing.delete(src);
  }

  interrupt() {
    for (const s of this.playing) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear();
    this.next = 0;
  }

  /** Resolves when everything queued has been heard (or after `maxMs`). */
  drained(maxMs = 8000) {
    return new Promise<void>((resolve) => {
      const started = Date.now();
      const tick = () => (this.playing.size === 0 || Date.now() - started > maxMs ? resolve() : setTimeout(tick, 120));
      tick();
    });
  }

  close() {
    this.interrupt();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}

/** A short two-note chime: "I'm listening". */
export function chime(player: PcmPlayer) {
  try {
    player.unlock();
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    [660, 990].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0, now + i * 0.12);
      g.gain.linearRampToValueAtTime(0.15, now + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(now + i * 0.12);
      o.stop(now + i * 0.12 + 0.3);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 800);
  } catch {
    /* no audio: fine */
  }
}
