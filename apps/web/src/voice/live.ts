import { MicCapture, MicError, PcmPlayer } from './audio';

/**
 * One spoken conversation with the assistant over Gemini Live.
 *
 * The server hands out a one-use pass (and the setup it's locked to); this connects straight to
 * Google over a WebSocket, streams the microphone, plays the answers, and passes any action the
 * assistant wants to take to Delegate's API (as the signed-in person). It ends on goodbye, after a
 * quiet spell, or when the pass runs out.
 */

export interface LiveSessionInfo {
  url: string;
  token: string;
  model: string;
  assistantName: string;
  setup: Record<string, unknown>;
  maxSeconds: number;
  /** Sent as soon as the line is open, so the assistant speaks first ("Yes, Prince?"), like Siri. */
  greeting?: string;
}

export type LivePhase = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ended';

export interface LiveEvents {
  phase: (p: LivePhase) => void;
  /** A running caption line: `final` once the turn is over. */
  caption: (who: 'you' | 'assistant', text: string, final: boolean) => void;
  /** The assistant took an action ("Created DLG-245 …") or tried and couldn't. */
  action: (summary: string, ok: boolean) => void;
  ended: (reason: 'goodbye' | 'quiet' | 'time' | 'closed' | 'error', message?: string) => void;
  /** Something stops the answer being heard: the browser is holding sound back, or none came. */
  problem: (kind: 'blocked' | 'no-audio') => void;
}

type Call = { id: string; name: string; args?: Record<string, unknown> };
type ServerMessage = {
  setupComplete?: unknown;
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { data: string; mimeType?: string }; text?: string }> };
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    interrupted?: boolean;
    turnComplete?: boolean;
    generationComplete?: boolean;
  };
  toolCall?: { functionCalls?: Call[] };
  goAway?: { timeLeft?: string };
  error?: { message?: string };
};

/** It stays open this long with nothing said either way (like Gemini, it doesn't hang up on a pause). */
export const IDLE_MS = 120_000;
/** The microphone stays shut this long after the assistant stops talking (its last words echo). */
const ECHO_TAIL_MS = 450;
/** 100 ms of silence at 16 kHz, sent instead of the microphone while the assistant talks. */
let SILENCE: string | null = null;
const silence = () => (SILENCE ??= btoa(String.fromCharCode(...new Uint8Array(3200))));

export class LiveConversation {
  private ws: WebSocket | null = null;
  private mic = new MicCapture();
  readonly player: PcmPlayer;
  private ready = false;
  private done = false;
  private lastActivity = Date.now();
  private timers: number[] = [];
  private heard = '';
  private said = '';
  private ending = false;
  private lastSpoke = 0;
  private turnAudio = 0;
  private isMuted = false;
  private greetedAt = 0;
  private repliedSinceGreeting = false;

  constructor(
    private info: LiveSessionInfo,
    private on: LiveEvents,
    /** Runs one of Delegate's actions and returns its result for the assistant. */
    private runTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
    player?: PcmPlayer,
  ) {
    this.player = player ?? new PcmPlayer();
    this.player.onBlocked = () => this.on.problem('blocked');
  }

  get micLevel() {
    return this.isMuted ? 0 : this.mic.level;
  }

  get muted() {
    return this.isMuted;
  }

  /** Muted: it stays on and can still talk, but hears nothing until unmuted. */
  setMuted(on: boolean) {
    this.isMuted = on;
    this.lastActivity = Date.now();
  }

  /** How long until it closes for quiet. */
  get idleLeftMs() {
    return Math.max(0, IDLE_MS - (Date.now() - this.lastActivity));
  }

  /** The greeting went out and the line closed before any answer: this model may not take it. */
  get greetingUnanswered() {
    return this.greetedAt > 0 && !this.repliedSinceGreeting;
  }

  async start() {
    this.on.phase('connecting');
    this.player.unlock();
    const ws = new WebSocket(`${this.info.url}?access_token=${encodeURIComponent(this.info.token)}`);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ setup: this.info.setup }));
    ws.onmessage = (e) => void this.receive(e.data);
    ws.onerror = () => this.finish('error', 'Couldn’t reach the voice service.');
    ws.onclose = (e) => {
      if (this.done) return;
      if (!this.ready) this.finish('error', e.reason || 'The voice service refused the connection.');
      else this.finish('closed', e.reason ? `${e.reason} (${e.code})` : `code ${e.code}`);
    };
    this.timers.push(window.setTimeout(() => this.finish('time'), this.info.maxSeconds * 1000));
    this.timers.push(
      window.setInterval(() => {
        if (this.ready && !this.player.speaking && Date.now() - this.lastActivity > IDLE_MS) this.finish('quiet');
      }, 1000),
    );
  }

  private async receive(data: unknown) {
    const text = typeof data === 'string' ? data : data instanceof Blob ? await data.text() : new TextDecoder().decode(data as ArrayBuffer);
    let msg: ServerMessage;
    try {
      msg = JSON.parse(text) as ServerMessage;
    } catch {
      return;
    }
    if (msg.error) return this.finish('error', msg.error.message);
    if (msg.setupComplete !== undefined && !this.ready) {
      this.ready = true;
      this.lastActivity = Date.now();
      try {
        await this.mic.start((chunk) => {
          if (this.ws?.readyState !== WebSocket.OPEN || this.ending) return;
          // While it talks (and a moment after), it must not hear itself through the speakers:
          // that would cut it off mid-sentence. Silence keeps the stream steady instead.
          if (this.player.speaking) this.lastSpoke = Date.now();
          const shut = this.isMuted || Date.now() - this.lastSpoke < ECHO_TAIL_MS;
          this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: shut ? silence() : chunk, mimeType: 'audio/pcm;rate=16000' } } }));
        });
      } catch (e) {
        return this.finish('error', e instanceof MicError ? e.message : 'Couldn’t start the microphone on this device.');
      }
      this.on.phase('listening');
      // Speak first, by name, the way "Hey Siri" answers.
      if (this.info.greeting && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ realtimeInput: { text: this.info.greeting } }));
        this.greetedAt = Date.now();
      }
      return;
    }
    const sc = msg.serverContent;
    if (sc || msg.toolCall) this.repliedSinceGreeting = true;
    if (sc) {
      if (sc.interrupted) this.player.interrupt();
      if (sc.inputTranscription?.text) {
        this.lastActivity = Date.now();
        this.heard += sc.inputTranscription.text;
        this.on.caption('you', this.heard.trim(), false);
        this.on.phase('thinking');
      }
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data && (part.inlineData.mimeType ?? 'audio/pcm').startsWith('audio/')) {
          this.lastActivity = Date.now();
          this.lastSpoke = Date.now();
          this.turnAudio++;
          this.player.play(part.inlineData.data);
          this.on.phase('speaking');
        }
      }
      if (sc.outputTranscription?.text) {
        this.said += sc.outputTranscription.text;
        this.on.caption('assistant', this.said.trim(), false);
      }
      if (sc.turnComplete) {
        if (this.said.trim() && this.turnAudio === 0) this.on.problem('no-audio');
        this.turnAudio = 0;
        if (this.heard.trim()) this.on.caption('you', this.heard.trim(), true);
        if (this.said.trim()) this.on.caption('assistant', this.said.trim(), true);
        this.heard = '';
        this.said = '';
        void this.player.drained().then(() => !this.done && !this.ending && this.on.phase('listening'));
      }
    }
    if (msg.toolCall?.functionCalls?.length) await this.tools(msg.toolCall.functionCalls);
    if (msg.goAway) this.finish('time');
  }

  private async tools(calls: Call[]) {
    this.lastActivity = Date.now();
    this.on.phase('thinking');
    const responses = [];
    let goodbye = false;
    for (const call of calls) {
      if (call.name === 'end_conversation') {
        goodbye = true;
        responses.push({ id: call.id, name: call.name, response: { ok: true } });
        continue;
      }
      let result: Record<string, unknown>;
      try {
        result = await this.runTool(call.name, call.args ?? {});
      } catch (e) {
        result = { ok: false, error: e instanceof Error ? e.message : 'That didn’t work.' };
      }
      if (typeof result.done === 'string') this.on.action(result.done, true);
      else if (result.ok === false && typeof result.error === 'string' && call.args?.confirmed === true) this.on.action(result.error, false);
      responses.push({ id: call.id, name: call.name, response: result });
    }
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
    if (goodbye) {
      this.ending = true;
      // Let the goodbye be heard, then hang up.
      window.setTimeout(() => void this.player.drained(6000).then(() => this.finish('goodbye')), 1500);
    }
  }

  /** Hang up now. */
  stop() {
    this.finish('goodbye');
  }

  private finish(reason: 'goodbye' | 'quiet' | 'time' | 'closed' | 'error', message?: string) {
    if (this.done) return;
    this.done = true;
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.mic.stop();
    if (reason !== 'goodbye') this.player.interrupt();
    try {
      this.ws?.close();
    } catch {
      /* already closed */
    }
    this.on.phase('ended');
    this.on.ended(reason, message);
  }
}
