// A stand-in for Gemini Live used only to film the tutorial: it plays one scripted, natural
// conversation with the assistant ("Lumi") so the video shows the real panel, captions and the
// task appearing on the board. The words are captions only; the narrator's voice is added later.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.MOCK_GEMINI_PORT ?? 4199);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const silence = (ms) => Buffer.alloc(Math.round(24000 * (ms / 1000)) * 2).toString('base64');

/** "today at 6 PM" if there's time left today in Lagos, otherwise "tomorrow at 10 AM". */
function deadline() {
  const lagos = new Date(Date.now() + 60 * 60 * 1000); // UTC+1, no daylight saving
  const late = lagos.getUTCHours() >= 16;
  const day = new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() + (late ? 1 : 0)));
  const ymd = day.toISOString().slice(0, 10);
  return late ? { said: 'tomorrow at 10 AM', iso: `${ymd}T10:00:00+01:00` } : { said: 'today at 6 PM', iso: `${ymd}T18:00:00+01:00` };
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1beta/auth_tokens') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: `tutorial-token-${Date.now()}` }));
      return;
    }
    res.writeHead(req.url === '/health' ? 200 : 404).end('ok');
  });
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => converse(ws)));

function converse(ws) {
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const waiting = new Map();
  const answered = (id) => new Promise((resolve) => waiting.set(id, resolve));
  const due = deadline();

  /** The assistant speaks: captions word by word, with (silent) audio of the same length. */
  async function say(text, ms) {
    const words = text.split(' ');
    const step = ms / words.length;
    let sent = 0;
    for (let i = 0; i < words.length; i++) {
      send({ serverContent: { outputTranscription: { text: (i ? ' ' : '') + words[i] } } });
      while (sent < (i + 1) * step) {
        send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: silence(200) } }] } } });
        sent += 200;
      }
      await sleep(step * 0.55);
    }
    send({ serverContent: { turnComplete: true } });
    await sleep(ms * 0.5);
  }
  /** The person speaks: their words appear as they're heard. */
  async function hear(text) {
    const words = text.split(' ');
    for (let i = 0; i < words.length; i++) {
      send({ serverContent: { inputTranscription: { text: (i ? ' ' : '') + words[i] } } });
      await sleep(210);
    }
    await sleep(500);
  }
  async function call(id, name, args) {
    send({ toolCall: { functionCalls: [{ id, name, args }] } });
    return answered(id);
  }

  async function script() {
    await say('Hi Ada, what can I do for you?', 1800);
    await sleep(900);
    await hear(`Give Tunde the payment page fix. It's urgent, ${due.said}.`);
    await say(`Okay Ada, I heard you. A small, urgent task for Tunde Bakare: fix the payment page error, due ${due.said}. Shall I?`, 5200);
    await sleep(700);
    await hear('Yes, go ahead.');
    await call('c1', 'create_task', { title: 'Fix the payment page error', assignee: 'Tunde', size: 's', priority: 'urgent', due: due.iso, brief: 'Customers see an error when paying by card. Find it, fix it, and confirm with a test payment.', confirmed: true });
    await say('Done. Tunde has it, and he has been notified.', 2600);
    await sleep(900);
    await hear("What's overdue right now?");
    await call('c2', 'board_overview', { focus: 'overdue' });
    await say("Just one: Tunde's security patch for the image service. It's two days late.", 4200);
    await sleep(900);
    await hear("Great. That's all, thanks.");
    await say('Anytime, Ada. Talk soon.', 1600);
    await call('c3', 'end_conversation', {});
  }

  let started = false;
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.setup) return send({ setupComplete: {} });
    if (msg.realtimeInput?.text && !started) {
      started = true;
      void script();
    }
    for (const r of msg.toolResponse?.functionResponses ?? []) waiting.get(r.id)?.(r.response);
  });
}

server.listen(PORT, () => console.log(`tutorial Gemini stand-in on ${PORT}`));
