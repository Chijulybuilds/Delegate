// A local stand-in for Gemini Live, for end-to-end tests of the voice assistant.
// It hands out passes, accepts the browser's WebSocket, and plays one scripted conversation:
// the person asks for a task, "Gemini" calls create_task, confirms out loud, then says goodbye.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.MOCK_GEMINI_PORT ?? 3199);
const state = { tokens: [], sessions: [] };
let n = 0;

const silence = (ms) => Buffer.alloc(Math.round(24000 * (ms / 1000)) * 2).toString('base64');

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
  const session = { token, setup: null, audioChunks: 0, toolResponses: [] };
  state.sessions.push(session);
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  let asked = false;
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.setup) {
      session.setup = msg.setup;
      send({ setupComplete: {} });
      return;
    }
    if (msg.realtimeInput?.audio) {
      session.audioChunks++;
      // After a little speech, "hear" a request and act on it.
      if (session.audioChunks >= 3 && !asked) {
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
