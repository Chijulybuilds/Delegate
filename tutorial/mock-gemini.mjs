// A stand-in for Gemini Live used only to film the tutorial: it plays one scripted, natural
// conversation with the assistant ("Lumi") so the video shows the real panel, captions and the
// task appearing on the board.
//
// The lines are in convo/lines.json. When their recordings exist (convo/<id>.wav, made by
// convo_voice.py), every line takes exactly as long as its recording, its captions appear as the
// words are said, and GET /timeline says when each line started, so the recorder can place the
// sound in the video. (The audio sent to the browser is silent: the video is filmed without sound.)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.MOCK_GEMINI_PORT ?? 4199);
const CONVO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'convo');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const silence = (ms) => Buffer.alloc(Math.round(24000 * (ms / 1000)) * 2).toString('base64');

/** Seconds of audio in a WAV file (read from its header), or null. */
function wavSeconds(file) {
  try {
    const b = fs.readFileSync(file);
    let i = 12;
    let rate = 0;
    let block = 0;
    while (i + 8 <= b.length) {
      const id = b.toString('ascii', i, i + 4);
      const size = b.readUInt32LE(i + 4);
      if (id === 'fmt ') {
        rate = b.readUInt32LE(i + 12);
        block = b.readUInt16LE(i + 20);
      }
      if (id === 'data') return rate && block ? Math.min(size, b.length - i - 8) / block / rate : null;
      i += 8 + size + (size % 2);
    }
  } catch {}
  return null;
}

/** The scripted lines, each with how long it takes to say (from its recording, or estimated). */
function lines() {
  const spec = JSON.parse(fs.readFileSync(path.join(CONVO, 'lines.json'), 'utf8'));
  const byId = Object.fromEntries(
    spec.lines.map((l) => {
      const seconds = wavSeconds(path.join(CONVO, `${l.id}.wav`));
      return [l.id, { ...l, seconds: seconds ?? 0.75 + l.text.split(' ').length * 0.36, recorded: seconds !== null }];
    }),
  );
  return { due: spec.due, byId };
}

/** When the task is due: the phrase the lines use ("today at 6 PM"), in Lagos time. */
function deadline(said) {
  const lagos = new Date(Date.now() + 60 * 60 * 1000); // UTC+1, no daylight saving
  const tomorrow = /tomorrow/i.test(said);
  const [, h, , ampm] = said.match(/(\d{1,2})(:\d\d)?\s*(AM|PM)/i) ?? [null, '6', null, 'PM'];
  const hour = (Number(h) % 12) + (/pm/i.test(ampm) ? 12 : 0);
  if (!tomorrow && lagos.getUTCHours() >= hour - 1) console.warn(`  careful: it's nearly ${said.replace(/today at /i, '')} in Lagos, so "${said}" will look overdue`);
  const day = new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() + (tomorrow ? 1 : 0)));
  return `${day.toISOString().slice(0, 10)}T${String(hour).padStart(2, '0')}:00:00+01:00`;
}

/** The latest conversation: when each line started (epoch ms). */
let timeline = [];

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1beta/auth_tokens') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: `tutorial-token-${Date.now()}` }));
      return;
    }
    if (req.url === '/timeline') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(timeline));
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
  const { due, byId } = lines();
  const dueIso = deadline(due);
  timeline = [];

  /** Sends a line's words over its length, each about when it's said (by its share of the letters). */
  async function words(text, seconds, field) {
    const list = text.split(' ');
    const total = list.reduce((n, w) => n + w.length + 1, 0);
    const speak = Math.max(0.4, seconds - 0.35) * 1000; // recordings end with a short breath of room
    const t0 = Date.now();
    let done = 0;
    for (let i = 0; i < list.length; i++) {
      const wait = t0 + (done / total) * speak - Date.now();
      if (wait > 0) await sleep(wait);
      send({ serverContent: { [field]: { text: (i ? ' ' : '') + list[i] } } });
      done += list[i].length + 1;
    }
  }
  /** The assistant speaks: (silent) audio exactly as long as its recording, captions as it goes. */
  async function say(id) {
    const line = byId[id];
    const ms = line.seconds * 1000;
    // The browser starts playing about 50 ms after the first sound arrives.
    timeline.push({ id, who: 'lumi', at: Date.now() + 50, seconds: line.seconds });
    const audio = (async () => {
      for (let sent = 0; sent < ms; sent += 200) {
        send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: silence(Math.min(200, ms - sent)) } }] } } });
        await sleep(sent < 400 ? 0 : 190); // a little ahead, like the real service
      }
    })();
    await Promise.all([audio, words(line.text, line.seconds, 'outputTranscription')]);
    send({ serverContent: { turnComplete: true } });
    await sleep(Math.max(0, timeline.at(-1).at + ms - Date.now()));
  }
  /** The person speaks: their words appear as they're heard. Then the assistant takes a moment. */
  async function hear(id) {
    const line = byId[id];
    timeline.push({ id, who: 'you', at: Date.now(), seconds: line.seconds });
    await words(line.text, line.seconds, 'inputTranscription');
    await sleep(Math.max(0, timeline.at(-1).at + line.seconds * 1000 - Date.now()) + 650);
  }
  async function call(id, name, args) {
    send({ toolCall: { functionCalls: [{ id, name, args }] } });
    return answered(id);
  }

  async function script() {
    await sleep(600); // the moment a real assistant takes to answer
    await say('l1');
    await sleep(700);
    await hear('y1');
    await say('l2');
    await sleep(600);
    await hear('y2');
    await call('c1', 'create_task', { title: 'Fix the payment page error', assignee: 'Tunde', size: 's', priority: 'urgent', due: dueIso, brief: 'Customers see an error when paying by card. Find it, fix it, and confirm with a test payment.', confirmed: true });
    await say('l3');
    await sleep(800);
    await hear('y3');
    await call('c2', 'board_overview', { focus: 'overdue' });
    await say('l4');
    await sleep(800);
    await hear('y4');
    await say('l5');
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
