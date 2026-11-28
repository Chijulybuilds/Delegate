// Resamples the microphone to 16 kHz 16-bit PCM for Gemini Live (100 ms chunks). Loaded by src/voice/audio.ts.
class Pcm16Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.out = new Int16Array(1600); // 100 ms at 16 kHz
    this.n = 0;
    this.level = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    let peak = 0;
    // Linear-interpolated resampling to 16 kHz.
    while (this.pos < input.length - 1) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      const v = input[i] * (1 - f) + input[i + 1] * f;
      const c = Math.max(-1, Math.min(1, v));
      if (Math.abs(c) > peak) peak = Math.abs(c);
      this.out[this.n++] = c < 0 ? c * 0x8000 : c * 0x7fff;
      if (this.n === this.out.length) {
        this.port.postMessage({ pcm: this.out.buffer, level: this.level }, [this.out.buffer]);
        this.out = new Int16Array(1600);
        this.n = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= input.length;
    this.level = Math.max(peak, this.level * 0.85);
    return true;
  }
}
registerProcessor('pcm16-capture', Pcm16Capture);
