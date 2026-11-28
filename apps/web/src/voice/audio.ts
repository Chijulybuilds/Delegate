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

/**
 * Plays Gemini's 24 kHz PCM in order, gaplessly; `interrupt()` stops at once.
 * Browsers keep sound off until the person has touched the page: if that's why nothing can be
 * heard, `onBlocked` fires so the panel can ask for one tap, and `unlock()` (from that tap) fixes it.
 */
export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private next = 0;
  private playing = new Set<AudioBufferSourceNode>();
  /** A byte left over from a chunk with an odd length (16-bit samples can straddle chunks). */
  private carry: number | null = null;
  /** Chunks received in total: lets the panel tell "no sound arrived" from "sound is blocked". */
  chunks = 0;
  onBlocked: (() => void) | null = null;

  private context() {
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  /** Call from a click or tap: browsers only allow sound after the person did something. */
  unlock() {
    const ctx = this.context();
    // A silent blip inside the tap itself is what convinces every browser (Safari included).
    try {
      const b = ctx.createBuffer(1, 1, 22050);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start();
    } catch {
      /* fine */
    }
  }

  get blocked() {
    return !!this.ctx && this.ctx.state !== 'running';
  }

  get speaking() {
    return this.playing.size > 0;
  }

  play(base64: string) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(fromBase64(base64));
    } catch {
      return; // not audio we can read: skip it rather than stall the conversation
    }
    if (this.carry !== null) {
      const joined = new Uint8Array(bytes.length + 1);
      joined[0] = this.carry;
      joined.set(bytes, 1);
      bytes = joined;
      this.carry = null;
    }
    if (bytes.length % 2) {
      this.carry = bytes[bytes.length - 1]!;
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    if (!bytes.length) return;
    this.chunks++;
    const ctx = this.context();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const samples = bytes.length / 2;
    const buf = ctx.createBuffer(1, samples, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < samples; i++) ch[i] = view.getInt16(i * 2, true) / 0x8000;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    this.next = Math.max(this.next, ctx.currentTime + 0.05);
    src.start(this.next);
    this.next += buf.duration;
    this.playing.add(src);
    src.onended = () => this.playing.delete(src);
    if (ctx.state !== 'running') {
      // Nothing will be heard (and "ended" never fires) until the page is tapped.
      this.playing.delete(src);
      this.onBlocked?.();
    }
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
    this.carry = null;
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
