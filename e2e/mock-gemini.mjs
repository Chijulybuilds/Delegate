// A local stand-in for Gemini Live, for end-to-end tests of the voice assistant.
// It hands out passes, accepts the browser's WebSocket, and plays one scripted conversation:
// it greets the person by name (with real sound), the person asks for a task, "Gemini" calls
// create_task, confirms out loud, then says goodbye.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.MOCK_GEMINI_PORT ?? 3199);
const state = { tokens: [], sessions: [], dropNext: false };
let n = 0;

const silence = (ms) => Buffer.alloc(Math.round(24000 * (ms / 1000)) * 2).toString('base64');
/** A 440 Hz tone as 24 kHz 16-bit PCM: something that really has to be played. */
function tone(ms) {
  const n = Math.round(24000 * (ms / 1000));
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / 24000) * 6000), i * 2);
  return b;
}
const GREETING_MS = 1500;
const isSilent = (b64) => Buffer.from(b64, 'base64').every((x) => x === 0);

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1beta/auth_tokens') {
      if (req.headers['x-goog-api-key'] !== 'test-key') {
        res.writeHead(401).end('{"error":{"message":"bad key"}}');
        return;
      }
      const token = `mock-token-${++n}`;
      state.tokens.push({ token, request: JSON.parse(body || '{}') });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: token }));
      return;
    }
    if (req.method === 'POST' && req.url === '/drop-next') {
      // The next conversation's line drops shortly after it starts, as Google sometimes does.
      state.dropNext = true;
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/state') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(state));
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200).end('ok');
      return;
    }
    res.writeHead(404).end();
  });
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const token = url.searchParams.get('access_token');
  if (url.pathname !== '/ws' || !state.tokens.some((t) => t.token === token)) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => converse(ws, token));
});

function converse(ws, token) {
  const session = { token, setup: null, audioChunks: 0, silentChunks: 0, texts: [], toolResponses: [] };
  state.sessions.push(session);
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  let asked = false;
  let greetedAt = 0;
  let heardAfterGreeting = 0;
  const drop = state.dropNext;
  state.dropNext = false;
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.setup) {
      session.setup = msg.setup;
      send({ setupComplete: {} });
      return;
    }
    if (msg.realtimeInput?.text) {
      session.texts.push(msg.realtimeInput.text);
      // The greeting, spoken (split at an odd byte, as real streams can be).
      const pcm = tone(GREETING_MS);
      send({ serverContent: { outputTranscription: { text: 'Hi Ada, what can I do for you?' } } });
      send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.subarray(0, 24001).toString('base64') } }] } } });
      send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.subarray(24001).toString('base64') } }] } } });
      send({ serverContent: { turnComplete: true } });
      greetedAt = Date.now();
      if (drop) setTimeout(() => ws.close(1011, 'Internal error'), GREETING_MS + 500);
      return;
    }
    if (msg.realtimeInput?.audio) {
      session.audioChunks++;
      if (isSilent(msg.realtimeInput.audio.data)) session.silentChunks++;
      else if (greetedAt && Date.now() > greetedAt + GREETING_MS + 600) heardAfterGreeting++;
      // Once it has finished greeting and the person speaks, "hear" a request and act on it.
      if (heardAfterGreeting >= 3 && !asked) {
        asked = true;
        send({ serverContent: { inputTranscription: { text: 'Give Maya a quick task to call the venue' } } });
        send({ toolCall: { functionCalls: [{ id: 'c1', name: 'create_task', args: { title: 'Call the venue', assignee: 'Maya', size: 'xs', confirmed: true } }] } });
      }
      return;
    }
    if (msg.toolResponse) {
      for (const r of msg.toolResponse.functionResponses) {
        session.toolResponses.push(r);
        if (r.id === 'c1') {
          send({ serverContent: { outputTranscription: { text: 'Done. Maya has it.' } } });
          send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: silence(300) } }] } } });
          send({ serverContent: { turnComplete: true } });
          setTimeout(() => send({ toolCall: { functionCalls: [{ id: 'c2', name: 'end_conversation', args: {} }] } }), 400);
        }
      }
    }
  });
}

server.listen(PORT, () => console.log(`mock Gemini on ${PORT}`));
