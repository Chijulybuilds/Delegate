// Films the Delegate tutorial, one chapter at a time, as 1920×1080 MP4 clips, in time with the
// narrator's voice.
//
// It drives the real app (built, demo mode, see run.sh) with a visible cursor, chapter titles and
// callouts, and grabs frames straight from the browser at high quality. When the narrator's clips
// have been lined up with the script (align_voice.py → voice/alignment.json), every click, callout
// and scroll waits for the words that describe it: "click New task" clicks New task as it's said.
// Without them, each step simply takes a moment.
//
//   node tutorial/record.mjs                  film every chapter
//   TUT_ONLY=04,05 node tutorial/record.mjs   film some chapters again (earlier ones are rehearsed)
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.TUT_BASE ?? 'http://localhost:4100';
/** The stand-in voice service (mock-gemini.mjs): it says when each line of the conversation started. */
const MOCK = process.env.TUT_MOCK ?? 'http://localhost:4199';
const OUT = process.env.TUT_OUT ?? path.join(here, 'out');
const ONLY = process.env.TUT_ONLY ? process.env.TUT_ONLY.split(',') : null;
const FPS = 30;
/** A 1440×810 browser shown at 1920×1080: everything a third larger, easy to read on a phone. */
const VIEW = { width: 1440, height: 810 };
const SCALE = 4 / 3;
const SUPABASE = 'https://tutorial.supabase.co';
/** The voice starts this long into each chapter, and the chapter ends this long after it. */
const LEAD = 0.6;
const TAIL = 1.1;

// Which narration to follow: tutorial/voice (the narrator's own) or e.g. TUT_VOICE_DIR=voice-ai.
const alignmentFile = path.join(here, process.env.TUT_VOICE_DIR ?? 'voice', 'alignment.json');
const ALIGNMENT = fs.existsSync(alignmentFile) ? JSON.parse(fs.readFileSync(alignmentFile, 'utf8')) : {};

fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ----------------------------------------------------------------------------- the camera */

/** Frames from the browser's own compositor, written to ffmpeg at a steady 30 fps. */
class Camera {
  constructor(page, file) {
    this.page = page;
    this.file = file;
  }
  async start() {
    this.ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', this.file], { stdio: ['pipe', 'inherit', 'inherit'] });
    this.done = new Promise((resolve, reject) => this.ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)))));
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.t0 = Date.now() / 1000;
    this.last = null;
    this.written = 0;
    this.queue = Promise.resolve();
    this.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      void this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
      const buf = Buffer.from(data, 'base64');
      this.queue = this.queue.then(() => this.frame(buf, metadata.timestamp ?? Date.now() / 1000));
    });
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  }
  async fill(until) {
    const target = Math.round((until - this.t0) * FPS);
    while (this.last && this.written < target) {
      this.written++;
      if (!this.ff.stdin.write(this.last)) await new Promise((r) => this.ff.stdin.once('drain', r));
    }
  }
  async frame(buf, ts) {
    if (this.last) await this.fill(ts);
    this.last = buf;
  }
  async stop() {
    const end = Date.now() / 1000;
    await this.cdp.send('Page.stopScreencast').catch(() => undefined);
    await this.queue;
    await this.fill(end);
    if (this.written === 0 && this.last) this.ff.stdin.write(this.last);
    this.ff.stdin.end();
    await this.done;
    return this.written / FPS;
  }
}

/* ----------------------------------------------------------------------------- the voice */

/** Words as align_voice.py spells them (names the dictionary doesn't know are spelled as they sound). */
const SOUNDS_LIKE = { whatsapp: 'whats app', lumi: 'lou me', tunde: 'tune day', sara: 'sarah', workspace: 'work space', leaderboard: 'leader board', standup: 'stand up', playbooks: 'play books', unblock: 'un block', colour: 'color', favourite: 'favorite', brightpath: 'bright path' };
const norm = (w) => w.toLowerCase().replace(/[’']/g, '');
const tokens = (phrase) =>
  phrase
    .toLowerCase()
    .replace(/’/g, "'")
    .match(/[a-z][a-z'-]*/g)
    .flatMap((w) => (SOUNDS_LIKE[w.replace(/'s$/, '')] ? SOUNDS_LIKE[w.replace(/'s$/, '')].split(' ') : w.replace(/-/g, ' ').split(' ')))
    .map(norm);

/** Finds phrases in one clip's words, in order. */
function transcript(entry, label) {
  const words = (entry?.words ?? []).map(([w, start]) => ({ w: norm(w), start }));
  let at = 0;
  const locate = (phrase) => {
    const want = tokens(phrase);
    for (let i = at; i <= words.length - want.length; i++) {
      if (want.every((t, j) => words[i + j].w === t || words[i + j].w === `${t}s` || `${words[i + j].w}s` === t)) return i;
    }
    throw new Error(`"${phrase}" isn't in the ${label} recording (after word ${at})`);
  };
  return {
    length: entry?.length ?? 0,
    /** When the phrase starts, in seconds into the clip; later phrases are searched for after it. */
    next(phrase) {
      const i = locate(phrase);
      at = i + tokens(phrase).length;
      return words[i].start;
    },
    peek: (phrase) => words[locate(phrase)].start,
  };
}

/* ----------------------------------------------------------------------------- the hands */

function director(page, { voice, closingVoice, rehearse, number }) {
  let cur = { x: 1100, y: 620 };
  let t0 = Date.now();
  let closingAt = null;
  const lags = [];
  /** Other recordings heard in this chapter (the assistant conversation), and when. */
  const sounds = [];
  const fast = rehearse ? 0.15 : 1;
  const hold = (ms) => sleep(ms * fast);
  const now = () => (Date.now() - t0) / 1000;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const visible = (sel) => page.locator(`${sel}:visible`).first();
  const main = voice ? transcript(voice, 'main') : null;
  const closing = closingVoice ? transcript(closingVoice, 'closing') : null;

  /** Wait until `sec` seconds into the chapter (no wait if already past; note how late we are). */
  async function until(sec, label) {
    if (rehearse) return;
    const wait = sec - now();
    if (wait > 0) await sleep(wait * 1000);
    else if (wait < -0.6) lags.push(`${label} ${(-wait).toFixed(1)}s late`);
  }
  /** Wait for the narrator to reach `phrase` (starting a little `early`, so the action lands on the words). */
  async function cue(phrase, { early = 0.15, fallback = 900 } = {}) {
    if (!main) return hold(fallback);
    const t = main.next(phrase);
    await until(LEAD + t - early, `"${phrase}"`);
  }
  /** The same, in the chapter's closing clip (chapter 8 has one, said after the conversation). */
  async function cueClosing(phrase, { early = 0.15 } = {}) {
    if (!closing || closingAt === null) return hold(600);
    await until(closingAt + closing.next(phrase) - early, `"${phrase}"`);
  }
  /** Seconds into the chapter at which a phrase is said (for animations timed in advance). */
  const timeOf = (phrase) => (main ? LEAD + main.next(phrase) : null);
  const peekTime = (phrase) => (main ? LEAD + main.peek(phrase) : null);
  /** Starts the closing clip now. */
  function startClosing() {
    closingAt = now() + 0.3;
  }
  /** Keep filming until the voice (and the closing line) has finished, plus a breath. */
  async function finish(minimum = 0) {
    const ends = [minimum];
    if (main) ends.push(LEAD + main.length + TAIL);
    if (closing && closingAt !== null) ends.push(closingAt + closing.length + TAIL);
    await until(Math.max(...ends), 'end');
  }

  /** Glide the pointer there in `ms`, whatever the page's speed (steps are skipped, never slowed). */
  async function moveTo(x, y, ms = 600) {
    const from = { ...cur };
    const start = Date.now();
    const total = ms * fast;
    for (;;) {
      const t = Math.min(1, (Date.now() - start) / total);
      const e = ease(t);
      await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      if (t >= 1) break;
      await sleep(14);
    }
    cur = { x, y };
  }
  async function box(target) {
    const loc = typeof target === 'string' ? visible(target) : target;
    await loc.waitFor({ state: 'visible', timeout: 15_000 });
    await loc.scrollIntoViewIfNeeded().catch(() => undefined);
    // Wait for it to stop moving (cards slide into place after a filter or a move).
    let b = await loc.boundingBox();
    for (let i = 0; i < 20; i++) {
      await sleep(50);
      const c = await loc.boundingBox();
      const still = b && c && Math.abs(c.x - b.x) < 0.5 && Math.abs(c.y - b.y) < 0.5 && Math.abs(c.height - b.height) < 0.5;
      b = c;
      if (still) break;
    }
    if (!b) throw new Error(`no box for ${target}`);
    return b;
  }
  async function hover(target, ms = 500) {
    const b = await box(target);
    await moveTo(b.x + b.width / 2, b.y + b.height / 2, ms);
  }
  async function click(target, { after = 250, move = 550, top = false } = {}) {
    const point = (b) => ({ x: b.x + (top ? Math.min(b.width / 2, 150) : b.width / 2), y: top ? b.y + Math.min(44, b.height / 3) : b.y + b.height / 2 });
    const first = point(await box(target));
    // `top`: a task card's title, not the buttons in its middle.
    await moveTo(first.x, first.y, move);
    // If it moved while the pointer travelled (a list re-sorting), follow it before pressing.
    const loc = typeof target === 'string' ? visible(target) : target;
    const again = await loc.boundingBox().catch(() => null);
    if (again) {
      const p = point(again);
      if (Math.hypot(p.x - first.x, p.y - first.y) > 4) await moveTo(p.x, p.y, 160);
    }
    await hold(110);
    await page.mouse.down();
    await sleep(60);
    await page.mouse.up();
    await hold(after);
  }
  /**
   * Types `text` in about `total` ms. Each keystroke costs the page a re-render, so when time is
   * short the letters go in small bursts (still visibly typed, just quicker), never slower than asked.
   */
  async function keys(text, total) {
    const budget = Math.max(150, total * fast);
    const events = Math.max(1, Math.min(text.length, Math.floor(budget / 70)));
    const size = Math.ceil(text.length / events);
    const gap = budget / Math.ceil(text.length / size);
    for (let i = 0; i < text.length; i += size) {
      const start = Date.now();
      await page.keyboard.insertText(text.slice(i, i + size));
      await sleep(Math.max(0, gap - (Date.now() - start)));
    }
  }
  async function type(target, text, { delay = 45, after = 150, within } = {}) {
    if (target) await click(target, { after: 80, move: 380 });
    await keys(text, within ?? delay * text.length);
    await hold(after);
  }
  /** Types so the last letter lands just before the narrator reaches `phrase`. */
  async function typeUntil(target, text, phrase, { min = 22, max = 95 } = {}) {
    if (target) await click(target, { after: 80, move: 380 });
    // No phrase: finish a second before the narrator does.
    const until = main ? (phrase ? peekTime(phrase) - 0.35 : LEAD + main.length - 1) : 0;
    const left = main ? (until - now()) * 1000 : text.length * 45;
    await keys(text, Math.max(min * text.length * 0.4, Math.min(max * text.length, left)));
  }
  async function pick(testId, value, { move = 550 } = {}) {
    await click(`[data-testid="${testId}"]`, { after: 220, move });
    await click(page.locator(`[role="listbox"] [role="option"][data-value="${value}"]`).first(), { after: 120, move });
  }
  /** Ring part of the screen with a label for `ms`. With a voice it doesn't wait: the next cue does. */
  async function spot(target, text, ms = 3000, opts = {}) {
    const b = typeof target === 'object' && target && 'width' in target ? target : await box(target);
    const rect = { x: b.x, y: b.y, width: opts.width ?? b.width, height: opts.height ?? b.height };
    await page.evaluate(([r, t, d, side]) => window.__tut.spot(r, t, d, side), [rect, text, ms * fast, opts.side ?? 'auto']);
    await hold(main ? 200 : ms + 300);
  }
  async function chapter(title, sub) {
    await page.evaluate(([a, b, c]) => window.__tut.chapter(a, b, c), [number ?? '', title, sub]);
  }
  async function scroll(dy, ms = 1200) {
    const start = Date.now();
    const total = ms * fast;
    let done = 0;
    for (;;) {
      const t = Math.min(1, (Date.now() - start) / total);
      const target = dy * ease(t);
      await page.mouse.wheel(0, target - done);
      done = target;
      if (t >= 1) break;
      await sleep(16);
    }
  }
  async function scrollToY(y, ms) {
    const from = await page.evaluate(() => window.scrollY);
    await scroll(y - from, ms);
  }
  async function park(x, y) {
    await page.mouse.move(x, y);
    cur = { x, y };
  }
  const nav = (id) => click(`[data-testid="nav-${id}"]`, { after: 250, move: 420 });
  return {
    page,
    hold,
    now,
    cue,
    cueClosing,
    timeOf,
    startClosing,
    finish,
    moveTo,
    hover,
    click,
    type,
    typeUntil,
    pick,
    spot,
    chapter,
    scroll,
    scrollToY,
    park,
    nav,
    visible,
    startClock: () => (t0 = Date.now()),
    /** Seconds into the chapter of a moment given as a clock time (ms). */
    since: (epochMs) => (epochMs - t0) / 1000,
    sound: (file, at) => sounds.push({ file, at: Math.round(at * 1000) / 1000 }),
    sounds,
    get closingAt() {
      return closingAt;
    },
    lags,
  };
}

/* ----------------------------------------------------------------------------- set-up helpers */

async function api(pathname, body) {
  const res = await fetch(`${BASE}/api${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  if (!res.ok) throw new Error(`${pathname}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
const demoToken = async (body) => (await api('/auth/demo', body)).token;

/** Calls the API as someone in the sample workspace. */
async function as(token, method, pathname, body) {
  const res = await fetch(`${BASE}/api${pathname}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${pathname}: ${res.status} ${await res.text()}`);
  return res.json();
}

/**
 * A busy day already under way, so no lane on the board is ever empty on camera: a few tasks
 * were checked and closed earlier today (Audited), and Sara is in the middle of one (In motion).
 */
async function prepareBoard() {
  const t = {};
  for (const p of ['demo-ada', 'demo-sara', 'demo-leo', 'demo-maya']) t[p] = await demoToken({ personaId: p });
  const give = async (assignee, title, size, priority) => (await as(t['demo-ada'], 'POST', '/tasks', { title, assigneeId: assignee, size, priority })).task;
  const done = [
    ['demo-sara', 'Retouch the catalogue product photos', 'm', 'medium', [{ kind: 'link', url: 'https://drive.example.com/catalogue-photos' }, { kind: 'note', note: '24 photos retouched and exported.' }]],
    ['demo-leo', 'Raise the API rate limits', 's', 'high', [{ kind: 'note', note: 'Limits raised to 600 a minute; load test passed.' }]],
    ['demo-maya', 'Send the weekly supplier report', 'xs', 'medium', [{ kind: 'note', note: 'Sent to all six suppliers at 9:10.' }]],
  ];
  for (const [who, title, size, priority, proofs] of done) {
    const task = await give(who, title, size, priority);
    await as(t[who], 'POST', `/tasks/${task.id}/transitions`, { action: 'start' });
    await as(t[who], 'POST', `/tasks/${task.id}/transitions`, { action: 'submit', proofs });
    await as(t['demo-ada'], 'POST', `/tasks/${task.id}/transitions`, { action: 'approve' });
  }
  for (const [who, title, size] of [
    ['demo-sara', 'Cut the 30-second testimonial video', 'l'],
    ['demo-maya', 'Reconcile November card payments', 'm'],
  ]) {
    const task = await give(who, title, size, 'medium');
    await as(t[who], 'POST', `/tasks/${task.id}/transitions`, { action: 'start' });
  }
  // And one more waiting to start, so Sara's Open lane isn't empty once she flags her storyboard as blocked.
  await give('demo-sara', 'Resize the launch banner for LinkedIn', 's', 'low');
}

/** Shows the production sign-up (Google + email with a 6-digit code) with a stand-in for the email service. */
async function productionSignIn(ctx, person) {
  const token = await demoToken(person);
  const user = { id: 'tutorial-user', aud: 'authenticated', role: 'authenticated', email: person.email, app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: { full_name: person.fullName }, identities: [{ id: 'tutorial-user', user_id: 'tutorial-user', provider: 'email', identity_data: { email: person.email } }], created_at: new Date().toISOString() };
  await ctx.route('**/api/config', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), authMode: 'supabase', supabaseUrl: SUPABASE, supabaseAnonKey: 'sb_publishable_tutorial' } });
  });
  await ctx.route(`${SUPABASE}/**`, async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.startsWith('/auth/v1/signup')) return route.fulfill({ json: user });
    if (p.startsWith('/auth/v1/verify'))
      return route.fulfill({ json: { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'refresh', user } });
    if (p.startsWith('/auth/v1/user')) return route.fulfill({ json: user });
    return route.fulfill({ status: 404, json: {} });
  });
}

/** The browser's speech recognition, replaced so the video can "say" the wake phrase on cue. */
const FAKE_SPEECH = () => {
  const w = window;
  w.__rec = { live: null };
  class FakeRecognition {
    constructor() {
      this.continuous = false;
      this.interimResults = false;
      this.lang = 'en';
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
    }
    start() {
      w.__rec.live = this;
    }
    stop() {
      this.abort();
    }
    abort() {
      if (w.__rec.live === this) w.__rec.live = null;
    }
  }
  w.webkitSpeechRecognition = FakeRecognition;
  w.SpeechRecognition = FakeRecognition;
  w.__say = (text) => {
    const live = w.__rec.live;
    live?.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    return !!live;
  };
};

/** A screenshot of the board on a phone (dark mode), for "it works just as well on your phone". */
async function phoneShot(browser) {
  const token = await demoToken({ personaId: 'demo-ada' });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: 'dark', locale: 'en-GB', timezoneId: 'Africa/Lagos' });
  await ctx.addInitScript(([t]) => {
    localStorage.setItem('delegate.demoToken', t);
    localStorage.setItem('delegate.theme', 'dark');
  }, [token]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.getByRole('heading', { name: 'Today’s board' }).waitFor();
  await sleep(1500);
  const png = await page.screenshot();
  await ctx.close();
  return `data:image/png;base64,${png.toString('base64')}`;
}

/* ----------------------------------------------------------------------------- the chapters */

const card = (title) => `[data-testid="task-card"][data-task-title="${title}"]`;
const inLane = (lane, title) => `[data-testid="lane-${lane}"] ${card(title)}`;
const POSTERS = 'Design the launch campaign posters';
const ms = (sec) => (sec === null ? undefined : Math.round(sec * 1000));

const SCENES = [
  {
    id: '00',
    name: 'intro',
    page: 'intro.html',
    noCursor: true,
    async run(d) {
      const cues = { welcome: ms(d.timeOf('welcome')), chaos: ms(d.timeOf("if your team's")), headline: ms(d.timeOf('did you see')), collapse: ms(d.timeOf('this is for you')), brand: ms(d.timeOf('let me show you')) };
      await d.page.evaluate((c) => window.play(JSON.parse(JSON.stringify(c))), cues);
      await d.finish(14.5);
    },
  },
  {
    id: '01',
    name: 'what-is-delegate',
    url: '/',
    async run(d) {
      await d.chapter('What is Delegate?', 'One board for who is doing what, with proof');
      // "How it works": the phone walks one task through its four colours as the page scrolls.
      const step = (k) => d.page.evaluate((k) => {
        const el = document.getElementById('how');
        const top = el.getBoundingClientRect().top + window.scrollY;
        const end = top + el.offsetHeight - window.innerHeight;
        return top + ((k - 0.45) / 4) * (end - top);
      }, k);
      await d.cue('every task has', { early: 0.3 });
      await d.scrollToY(await step(1), 1700);
      await d.cue('amber', { early: 0.5 });
      await d.scrollToY(await step(2), 800);
      await d.cue('green', { early: 0.5 });
      await d.scrollToY(await step(3), 800);
      await d.cue('blue', { early: 0.5 });
      await d.scrollToY(await step(4), 800);
      await d.cue("let's create an account", { early: 0.9 });
      await d.scrollToY(await d.page.evaluate(() => document.getElementById('start').getBoundingClientRect().top + window.scrollY), 1100);
      await d.spot(d.page.locator('#start a[href="/login?intent=signup"]').first(), 'Let’s create an account', 2600);
      await d.finish();
    },
  },
  {
    id: '02',
    name: 'create-your-account',
    url: '/',
    signup: { email: 'amaka@brightpath.example', fullName: 'Amaka Eze' },
    async run(d) {
      await d.chapter('Create your account', 'Google, or email with a 6-digit code');
      await d.cue('click get started', { early: 0.5 });
      await d.click(d.page.getByRole('link', { name: 'Get started' }).first());
      await d.cue('you can sign up with google');
      await d.spot('[data-testid="google-signin"]', 'One click with Google, or use your work email', 3400);
      await d.cue("i'll use email", { early: 0.1 });
      await d.typeUntil('[data-testid="auth-fullname"]', 'Amaka Eze', 'my email');
      await d.cue('my email', { early: 0.5 });
      await d.typeUntil('[data-testid="auth-email"]', 'amaka@brightpath.example', 'and a password');
      await d.cue('and a password', { early: 0.5 });
      await d.typeUntil('[data-testid="auth-password"]', 'Brightpath-Lagos-26', 'delegate sends');
      await d.cue('delegate sends', { early: 0.5 });
      await d.click('[data-testid="auth-submit"]', { after: 500 });
      await d.spot('[data-testid="auth-code"]', 'A 6-digit code arrives by email', 3300);
      await d.cue('i type it in', { early: 0.1 });
      await d.page.keyboard.type('482913', { delay: 110 });
      await d.page.waitForURL('**/onboarding', { timeout: 15_000 });
      await d.cue('now i name my', { early: 0.1 });
      await d.typeUntil(d.page.getByLabel('Company or team name'), 'Brightpath Studio', 'and give my voice');
      await d.cue('and give my voice assistant', { early: 0.2 });
      await d.click('[data-testid="onboarding-assistant-name"]', { after: 100 });
      await d.cue("i'll call it bright", { early: 0 });
      await d.page.keyboard.type('Bright', { delay: 85 });
      await d.spot('[data-testid="onboarding-assistant-name"]', 'Your team will say “Hey Bright”', 2200);
      await d.cue('click create', { early: 0.5 });
      await d.click(d.page.getByRole('button', { name: 'Create workspace' }));
      await d.page.waitForURL('**/app', { timeout: 15_000 });
      await d.cue('and my board is ready', { early: -0.2 });
      await d.spot(d.page.getByRole('heading', { name: 'Today’s board' }), 'Your workspace is ready', 2400);
      await d.cue('open team', { early: 0.6 });
      await d.nav('team');
      await d.cue('this invite code');
      await d.spot('[data-testid="invite-code"]', 'Teammates join with this code, from their own phones', 5000);
      await d.finish();
    },
  },
  {
    id: '03',
    name: 'the-board',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('Your team’s board', 'Lumen & Co. · signed in as Ada, the owner');
      await d.cue("i'm signed in as ada");
      await d.spot('[data-testid="user-menu"]', 'Ada, the owner, sees everyone’s work', 2600);
      for (const [lane, phrase, text, len] of [
        ['open', 'open', 'Open: given out', 1000],
        ['active', 'in motion', 'In motion: being done', 1100],
        ['done', 'executed', 'Executed: done, with proof', 1100],
        ['approved', 'audited', 'Audited: checked', 1500],
      ]) {
        await d.cue(phrase, { early: 0.05 });
        await d.spot(`[data-testid="lane-${lane}"]`, text, len, { height: 52 });
      }
      await d.cue('at the top');
      await d.spot('[data-testid="glance"]', 'Overdue, blocked, and waiting on you', 5600);
      await d.cue('you can filter to one person', { early: 0.3 });
      await d.click('[data-testid="filter-person"]', { after: 200 });
      await d.cue('like maya', { early: 0.1 });
      await d.click(d.page.locator('[role="listbox"] [role="option"][data-value="demo-maya"]').first(), { after: 100 });
      // Only Maya's cards left, and they've finished sliding into place.
      await d.page.waitForFunction(() => [...document.querySelectorAll('[data-testid="task-card"]')].every((c) => c.textContent?.includes('Maya')));
      await d.hold(450);
      await d.cue('and click any task', { early: 0.1 });
      await d.click(card('Write job post for ops associate'), { after: 100, top: true });
      await d.cue('who has it');
      await d.spot(d.page.getByRole('dialog', { name: 'Task details' }), 'Owner, size, deadline and history, all in one place', 4000, { side: 'left' });
      await d.cue('and a chat right on the task', { early: 0.3 });
      await d.typeUntil('[data-testid="chat-input"]', 'Please add the salary band.', null, { max: 60 });
      await d.page.keyboard.press('Enter');
      await d.finish();
    },
  },
  {
    id: '04',
    name: 'give-out-a-task',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('Give out a task', 'Delegate suggests its size and a fair deadline');
      await d.cue('click new task', { early: 0.5 });
      await d.click('[data-testid="new-task"]', { after: 100 });
      await d.cue('and type what needs doing', { early: 0.1 });
      await d.typeUntil('[data-testid="task-title"]', POSTERS, 'delegate guesses', { max: 60 });
      await d.cue('delegate guesses');
      await d.spot('[data-testid="task-size"]', 'Size guessed from the title', 3700);
      await d.cue('and suggests a fair deadline');
      await d.spot('[data-testid="task-due"]', 'A fair deadline for that size', 3900);
      await d.cue('add a short brief', { early: 0.3 });
      await d.typeUntil(d.page.getByLabel('Brief'), 'Instagram, flyer and web banner.', 'choose who');
      await d.cue('choose who', { early: 0.2 });
      await d.click('[data-testid="task-assignee"]', { after: 100 });
      await d.cue('sarah', { early: 0.3 });
      await d.click(d.page.locator('[role="listbox"] [role="option"][data-value="demo-sara"]').first(), { after: 100 });
      await d.cue('and assign it', { early: 0.3 });
      await d.click('[data-testid="task-submit"]', { after: 100 });
      await d.cue('it lands in open', { early: -0.2 });
      await d.spot(inLane('open', POSTERS), 'In Open, and Sara is notified', 4600);
      await d.finish();
    },
  },
  {
    id: '05',
    name: 'team-member',
    replacedBy: 'm1', // the two team-member chapters cover this in more depth, when narrated
    url: '/app',
    persona: 'demo-sara',
    async run(d) {
      await d.chapter('The team member’s side', 'Sara only sees her own work');
      await d.cue('she only sees her own work');
      await d.spot(d.page.getByRole('heading', { name: 'Today’s board' }), 'Sara’s board: only her tasks', 1800);
      await d.cue('the new task has a red badge');
      await d.spot(card(POSTERS), 'New: a red badge until she opens it', 3000);
      await d.cue('she clicks start', { early: 0.1 });
      await d.click(`${card(POSTERS)} [data-testid="quick-start"]`, { after: 100 });
      await d.cue('and it moves to in motion', { early: -0.3 });
      await d.spot(inLane('active', POSTERS), 'In motion', 1900);
      await d.cue("when she's done", { early: 0.1 });
      await d.hover(`${card(POSTERS)} [data-testid="quick-submit"]`);
      await d.cue('submits it', { early: 0.3 });
      await d.click(`${card(POSTERS)} [data-testid="quick-submit"]`, { after: 100 });
      await d.cue('and delegate always asks for proof');
      await d.spot('[data-testid="proof-form"]', 'Proof is required', 3300);
      await d.cue('a link', { early: 0.3 });
      await d.typeUntil('[data-testid="proof-url"]', 'https://figma.com/file/launch-posters', 'a note');
      await d.cue('a note', { early: 0.2 });
      await d.typeUntil('[data-testid="proof-note"]', 'All three sizes exported.', 'she adds');
      await d.cue('and a note', { early: 0.1 });
      await d.click('[data-testid="proof-submit"]', { after: 300 });
      await d.page.keyboard.press('Escape');
      await d.cue('and the task moves to executed', { early: -0.3 });
      await d.spot(inLane('done', POSTERS), 'Executed: waiting for Ada to check it', 3800);
      await d.finish();
    },
  },
  {
    id: 'm1',
    name: 'member-dashboard',
    url: '/app',
    persona: 'demo-sara',
    optional: true, // filmed only when this chapter has been narrated
    async run(d) {
      await d.chapter('A team member’s dashboard', 'What Sara sees when she signs in');
      await d.cue("this is sara's dashboard");
      await d.spot('[data-testid="user-menu"]', 'Sara Idowu: a designer, signed in as staff', 2800);
      await d.cue('notice what', { early: 0.2 });
      const navBox = await d.page.evaluate(() => {
        const a = document.querySelector('[data-testid="nav-today"]')?.getBoundingClientRect();
        const b = document.querySelector('[data-testid="nav-settings"]')?.getBoundingClientRect();
        return a && b ? { x: a.x, y: a.y, width: a.width, height: b.bottom - a.y } : null;
      });
      if (navBox) await d.spot(navBox, 'No Audits, no Insights: those are for the owner', 3600, { side: 'right' });
      await d.cue('and every task on this board is hers');
      const lanes = await d.page.evaluate(() => {
        const a = document.querySelector('[data-testid="lane-open"]')?.getBoundingClientRect();
        const b = document.querySelector('[data-testid="lane-approved"]')?.getBoundingClientRect();
        return a && b ? { x: a.x, y: a.y, width: b.right - a.x, height: Math.min(a.height, 330) } : null;
      });
      if (lanes) await d.spot(lanes, 'Only her own tasks: never her teammates’', 4200, { side: 'above' });
      await d.cue("here's the new task");
      await d.spot(card(POSTERS), 'New from Ada, with a red badge', 2600);
      await d.cue('she opens it', { early: 0.3 });
      await d.click(card(POSTERS), { after: 100, top: true });
      await d.cue('the brief', { early: 0 });
      await d.spot(d.page.getByRole('dialog', { name: 'Task details' }), 'The brief, the deadline, and who it’s from', 3200, { side: 'left' });
      await d.cue('she replies right on the task', { early: 0.2 });
      await d.typeUntil('[data-testid="chat-input"]', 'On it! First drafts by 3 PM.', 'then she clicks start');
      await d.page.keyboard.press('Enter');
      await d.cue('then she clicks start', { early: 0 });
      await d.click('[data-testid="action-start"]', { after: 300 });
      await d.page.keyboard.press('Escape');
      await d.cue('and the task is in motion', { early: -0.2 });
      await d.spot(inLane('active', POSTERS), 'In motion', 2400);
      await d.finish();
    },
  },
  {
    id: 'm2',
    name: 'member-gets-it-done',
    url: '/app',
    persona: 'demo-sara',
    optional: true,
    async run(d) {
      await d.chapter('Getting it done', 'Stuck? Flag it. Finished? Prove it.');
      const film = card('Storyboard Q1 campaign film');
      await d.cue('on her campaign film', { early: 0.3 });
      await d.click(film, { after: 100, top: true });
      await d.cue('she flags a blocker', { early: 0.3 });
      await d.click('[data-testid="action-block"]', { after: 150 });
      await d.cue('says why', { early: 0.3 });
      await d.typeUntil('[data-testid="block-reason"]', 'Waiting for the campaign script.', 'and picks who');
      await d.cue('and picks who', { early: 0.3 });
      await d.pick('block-waiting-on', 'demo-kemi', { move: 380 });
      await d.cue('that person gets pinged', { early: 0.3 });
      await d.click('[data-testid="block-submit"]', { after: 300 });
      await d.cue('and the task steps off the board', { early: 0.1 });
      await d.page.keyboard.press('Escape');
      await d.spot('[data-testid="lane-open"]', 'Blocked work waits in History until it’s unblocked', 3000, { height: 52 });
      await d.cue('when the posters are finished', { early: 0.2 });
      await d.hover(`${card(POSTERS)} [data-testid="quick-submit"]`, 450);
      await d.cue('she submits them', { early: 0.3 });
      await d.click(`${card(POSTERS)} [data-testid="quick-submit"]`, { after: 100, move: 200 });
      await d.cue('delegate always asks for proof');
      await d.spot('[data-testid="proof-form"]', 'Proof is required', 3000);
      await d.cue('a link', { early: 0.3 });
      await d.typeUntil('[data-testid="proof-url"]', 'https://figma.com/file/launch-posters', 'a note');
      await d.cue('a note', { early: 0.2 });
      await d.typeUntil('[data-testid="proof-note"]', 'All three sizes exported.', 'she adds');
      await d.cue('and a note', { early: 0.1 });
      await d.click('[data-testid="proof-submit"]', { after: 300 });
      await d.page.keyboard.press('Escape');
      await d.cue('and it moves to executed', { early: -0.3 });
      await d.spot(inLane('done', POSTERS), 'Executed: ready for Ada to check', 3600);
      await d.finish();
    },
  },
  {
    id: '06',
    name: 'audit',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('Audit the work', 'Approve it, or send it back with a note');
      await d.cue("i open sarah's task", { early: 0.4 });
      await d.click(inLane('done', POSTERS), { after: 100, top: true });
      await d.cue('and her proof is right there');
      await d.spot('[data-testid="proof-list"]', 'Sara’s proof', 3000);
      await d.cue('i approve it', { early: 0.6 });
      await d.click('[data-testid="action-approve"]', { after: 200 });
      await d.page.keyboard.press('Escape');
      await d.cue('and it moves to audited', { early: -0.3 });
      await d.spot(inLane('approved', POSTERS), 'Audited: it counts for Sara', 3800);
      await d.cue('if something is missing', { early: 0.3 });
      await d.click(card('Draft brand guidelines for Kora launch'), { after: 100, top: true });
      await d.cue('i send it back', { early: 0.4 });
      await d.click('[data-testid="action-request_changes"]', { after: 100 });
      await d.cue('here i ask', { early: 0.2 });
      await d.typeUntil(d.page.getByLabel('What needs to change?'), 'Add the dark logo on page 3.', 'and the task goes back');
      await d.cue('and the task goes back', { early: 0.3 });
      await d.click(d.page.getByRole('button', { name: 'Send back' }), { after: 300 });
      await d.page.keyboard.press('Escape');
      await d.cue('to in motion', { early: 0.1 });
      await d.spot(inLane('active', 'Draft brand guidelines for Kora launch'), 'Back in motion, with your note', 3200);
      await d.finish();
    },
  },
  {
    id: '07',
    name: 'stuck-work',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('When work gets stuck', 'Blocked, reassign and recall');
      await d.cue('it leaves the board', { early: 0.2 });
      await d.nav('waiting');
      await d.cue('under blocked', { early: 0.5 });
      await d.click('[data-testid="history-view-blocked"]', { after: 100 });
      await d.cue('open it to see why', { early: 0.3 });
      await d.click(card('Integrate SSO for enterprise pilot'), { after: 100, top: true });
      await d.cue("and who it's waiting on", { early: 0 });
      await d.spot(d.page.getByRole('dialog', { name: 'Task details' }), 'Why it’s stuck, and who it’s waiting on', 3000, { side: 'left' });
      await d.cue('then you can unblock it');
      await d.spot('[data-testid="drawer-actions"]', 'Unblock it, or bring it back to today', 3400);
      // Back to the board in the pause before the next sentence, so it's ready when it starts.
      await d.cue('today', { early: -0.3 });
      await d.page.keyboard.press('Escape');
      await d.nav('today');
      await d.cue("if someone's too busy", { early: 0 });
      const onboarding = card('Ship onboarding email sequence v2');
      await d.hover(`${onboarding} [data-testid="quick-reassign"]`, 300);
      await d.cue('reassign the task', { early: 0.45 });
      await d.click(`${onboarding} [data-testid="quick-reassign"]`, { after: 80, move: 150 });
      await d.cue('pick the new person', { early: 0.9 });
      await d.pick('reassign-to', 'demo-leo', { move: 280 });
      await d.cue('add a note', { early: 0.4 });
      await d.typeUntil('[data-testid="reassign-note"]', 'Tunde is busy today.', 'and it starts again');
      await d.cue('and it starts again', { early: 0.3 });
      await d.click('[data-testid="reassign-confirm"]', { after: 100 });
      await d.cue('on their board', { early: 0.3 });
      await d.spot(inLane('open', 'Ship onboarding email sequence v2'), 'Now on Leo’s board', 2400);
      await d.cue('and if you need an earlier task', { early: 0.4 });
      await d.nav('waiting');
      await d.click('[data-testid="history-view-all"]', { after: 100 });
      const renew = card('Renew domain and SSL certificates');
      await d.cue('find it in history', { early: 0.2 });
      await d.hover(renew, 400);
      await d.cue('and recall it', { early: 0.5 });
      await d.click(`${renew} [data-testid="quick-recall"]`, { after: 200, move: 300 });
      await d.click('[data-testid="recall-confirm"]', { after: 80, move: 380 });
      await d.cue('it comes straight back', { early: 0.4 });
      await d.nav('today');
      await d.cue("to today's board", { early: 0.1 });
      await d.spot(inLane('open', 'Renew domain and SSL certificates'), 'Back on today’s board', 3000);
      await d.finish();
    },
  },
  {
    id: '08',
    name: 'voice-assistant',
    url: '/app/settings?tab=workspace',
    persona: 'demo-ada',
    voice: true,
    closing: '08b',
    async run(d) {
      await d.chapter('Talk to Delegate', 'A voice assistant you name yourself');
      await d.cue('in settings', { early: 0.2 });
      await d.page.evaluate(() => document.querySelector('[data-testid="assistant-card"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await d.cue('you give your voice assistant a name');
      await d.spot('[data-testid="assistant-card"]', 'Name it, pick its voice', 3000, { side: 'right' });
      await d.cue("we'll call it", { early: 0.3 });
      await d.click('[data-testid="assistant-name"]', { after: 100 });
      await d.page.keyboard.press('ControlOrMeta+a');
      await d.cue('lumi', { early: 0.2 });
      await d.page.keyboard.type('Lumi', { delay: 70 });
      await d.click('[data-testid="assistant-save"]', { after: 100 });
      await d.cue('tick wake by voice', { early: 0.2 });
      await d.click('[data-testid="assistant-wake"]', { after: 100 });
      await d.spot('[data-testid="assistant-wake"]', 'Wake it by voice', 2600, { side: 'right' });
      await d.cue('and from then on', { early: 0.3 });
      await d.nav('today');
      await d.cue('you just say');
      await d.spot('[data-testid="voice-wake-hint"]', 'Listening for “Hey Lumi”', 2000, { side: 'above' });
      // It wakes once "Hey Lumi" has been said (just after the last syllable), as a real wake word does.
      await d.cue('hey lumi', { early: -0.75 });
      await d.page.evaluate(() => window.__say('hey Lumi'));
      await d.page.locator('[data-testid="voice-panel"]').waitFor();
      // The conversation plays out by itself (captions on screen), then it says goodbye.
      await d.moveTo(1040, 420, 900);
      await d.page.locator('[data-testid="voice-orb"][aria-label="Talk to Lumi"]').waitFor({ timeout: 70_000 });
      // The conversation's recordings go in exactly where each line started.
      const lines = await fetch(`${MOCK}/timeline`).then((r) => r.json()).catch(() => []);
      for (const line of lines) {
        const file = path.join('convo', `${line.id}.wav`);
        if (fs.existsSync(path.join(here, file))) d.sound(file, d.since(line.at));
      }
      await d.hold(300);
      d.startClosing();
      await d.cueClosing('tunde', { early: 0.3 });
      await d.spot(inLane('open', 'Fix the payment page error'), 'Created by voice, for Tunde', 3400);
      await d.finish();
    },
  },
  {
    id: '09',
    name: 'insights',
    url: '/app/insights',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('Fair insights', 'Hard work counts for more than easy work');
      await d.cue('the leaderboard ranks');
      await d.spot(d.page.locator('[data-testid="leaderboard-row"]').first(), 'Ranked by impact, not by task count', 5800);
      await d.cue('a big job', { early: 0.7 });
      await d.click('[data-testid="how-scored"]', { after: 200 });
      await d.spot('[data-testid="how-scored-text"]', 'Five video edits outweigh twenty-five phone calls', 7600);
      await d.cue('you can compare people', { early: 0.3 });
      await d.click('[data-testid="insights-size"]', { after: 100 });
      await d.cue('on one size of work', { early: 0.2 });
      await d.click(d.page.locator('[role="listbox"] [role="option"][data-value="l"]').first(), { after: 100 });
      await d.spot('[data-testid="leaderboard-scope"]', 'Large tasks only', 1600);
      await d.cue('look at a single day', { early: 0.8 });
      await d.click('[data-testid="insights-day"]', { after: 150, move: 400 });
      await d.click('[data-testid="insights-day-yesterday"]', { after: 80, move: 380 });
      await d.spot('[data-testid="kpi-completed"]', 'Just yesterday', 1700);
      await d.cue('and every morning', { early: 0.2 });
      await d.click(d.page.getByRole('tab', { name: 'Standup' }), { after: 100 });
      await d.cue('writes your standup brief', { early: 0.1 });
      await d.spot('[data-testid="standup-brief"]', 'Your morning brief, written for you', 3600);
      await d.finish();
    },
  },
  {
    id: '10',
    name: 'records',
    url: '/app/audits',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('Audits and activity', 'A permanent record of who did what');
      await d.cue('audits keeps');
      await d.spot('[data-testid="audits-total"]', 'Every checked task, all time', 3600);
      await d.cue('search by name', { early: 0.3 });
      await d.typeUntil('[data-testid="audit-filters-search"]', 'invoice', 'person');
      await d.cue('person', { early: 0.1 });
      await d.spot('[data-testid="audits-table"]', 'Find it by name, person, date or priority', 3000);
      await d.cue('and activity shows', { early: 0.5 });
      await d.nav('activity');
      await d.cue('every action', { early: 0 });
      await d.spot(d.page.locator('[data-testid="heartbeat-list"]').first(), 'Every action, as it happens', 3200);
      await d.finish();
    },
  },
  {
    id: '11',
    name: 'where-your-team-is',
    url: '/app/settings?tab=integrations',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('Works where your team already is', 'WhatsApp, Slack, Teams and automations');
      const sim = '[data-testid="whatsapp-simulator"]';
      await d.cue('switch on whatsapp', { early: 0.5 });
      await d.click('[data-testid="whatsapp-toggle"]', { after: 100 });
      await d.cue('and people can create', { early: 0.2 });
      await d.page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), sim);
      await d.cue('type new', { early: 0.4 });
      await d.typeUntil(`${sim} [data-testid="wa-input"]`, 'new Restock printer paper @Tunde tomorrow !high', "and it's on the board");
      await d.cue("and it's on the board", { early: 0.3 });
      await d.click(`${sim} [data-testid="wa-send"]`, { after: 600 });
      await d.spot(d.page.locator(`${sim} [data-testid="wa-reply"]`).last(), 'A task, straight from WhatsApp', 2200);
      await d.cue('slack and microsoft teams', { early: 0.3 });
      await d.click('[data-testid="slack-connect"]', { after: 300 });
      await d.spot(d.page.locator('[data-testid="slack"]').first(), 'Slack and Teams connect the same way', 2200).catch(() => undefined);
      await d.cue('and playbooks', { early: 0.4 });
      await d.nav('playbooks');
      await d.cue('give out recurring work', { early: 0 });
      await d.spot(d.page.locator('[data-testid="playbook-card"]').first(), 'Recurring work, given out automatically', 4400);
      await d.finish();
    },
  },
  {
    id: '12',
    name: 'make-it-yours',
    url: '/app',
    persona: 'demo-ada',
    phone: true,
    async run(d, extra) {
      await d.chapter('Make it yours', 'Dark mode, and it works on any phone');
      await d.cue('prefer it darker', { early: 0.2 });
      await d.click('[data-testid="user-menu"]', { after: 100 });
      await d.cue('switch to dark mode', { early: 0 });
      await d.click('[data-testid="theme-dark"]', { after: 400 });
      await d.page.keyboard.press('Escape');
      await d.cue('and delegate works just as well', { early: 0.3 });
      // The same board on a phone, fading in over the screen.
      await d.page.evaluate((src) => {
        const el = document.createElement('div');
        el.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#0f0f0e;display:flex;align-items:center;justify-content:center;gap:64px;opacity:0;transition:opacity .6s;font-family:inherit';
        el.innerHTML = `<div style="color:#f2f2ee;font-size:44px;font-weight:620;letter-spacing:-.03em;line-height:1.1">Works on<br><span style="color:#8f8f88">any phone.</span></div><img src="${src}" style="height:86vh;border-radius:42px;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 40px 120px rgba(0,0,0,.6)">`;
        document.body.appendChild(el);
        requestAnimationFrame(() => (el.style.opacity = '1'));
      }, extra.phone);
      await d.finish();
    },
  },
  {
    id: '13',
    name: 'outro',
    page: 'outro.html',
    noCursor: true,
    async run(d) {
      const cues = { mark: ms(d.timeOf("that's delegate")), cta: ms(d.timeOf('sign up')), small: ms(d.timeOf('tell us')) };
      await d.page.evaluate((c) => window.play(JSON.parse(JSON.stringify(c))), cues);
      await d.finish(8);
    },
  },
];

/* ----------------------------------------------------------------------------- filming */

async function film(browser, scene, { rehearse = false } = {}) {
  // A rehearsal plays a chapter quickly without filming it, so later chapters find the board as they expect.
  const extra = scene.phone && !rehearse ? { phone: await phoneShot(browser) } : {};
  const ctx = await browser.newContext({
    viewport: null, // the window itself is 1440×810 at 4/3 scale (see the launch flags), so frames are a true 1920×1080
    colorScheme: 'light',
    locale: 'en-GB',
    timezoneId: 'Africa/Lagos',
    bypassCSP: !!scene.signup,
    permissions: scene.voice ? ['microphone'] : [],
  });
  await ctx.addInitScript({ path: path.join(here, 'overlay.js') });
  if (scene.voice) await ctx.addInitScript(FAKE_SPEECH);
  if (scene.persona) {
    const token = await demoToken({ personaId: scene.persona });
    await ctx.addInitScript(([t]) => {
      try {
        localStorage.setItem('delegate.demoToken', t);
        if (!sessionStorage.getItem('tut.themed')) {
          localStorage.setItem('delegate.theme', 'light');
          sessionStorage.setItem('tut.themed', '1');
        }
      } catch {}
    }, [token]);
  }
  if (scene.signup) await productionSignIn(ctx, scene.signup);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  if (scene.page) await page.goto(`file://${path.join(here, scene.page)}`);
  else {
    await page.goto(`${BASE}${scene.url}`);
    await page.waitForLoadState('networkidle').catch(() => undefined);
  }
  await sleep(1500);
  const voice = ALIGNMENT[scene.id];
  const closingVoice = scene.closing ? ALIGNMENT[scene.closing] : undefined;
  const d = director(page, { voice, closingVoice, rehearse, number: scene.number });
  await d.park(1100, 620);
  if (scene.noCursor) await page.addStyleTag({ content: '#tut-cursor{display:none!important}' });
  const file = path.join(OUT, `${scene.id}-${scene.name}.mp4`);
  if (rehearse) {
    try {
      await scene.run(d, extra);
    } finally {
      await ctx.close();
    }
    return null;
  }
  const cam = new Camera(page, file);
  await cam.start();
  d.startClock();
  let error = null;
  try {
    await scene.run(d, extra);
  } catch (e) {
    error = e;
    await page.screenshot({ path: path.join(OUT, `${scene.id}-FAILED.png`) }).catch(() => undefined);
  }
  const seconds = await cam.stop();
  await ctx.close();
  if (error) throw new Error(`chapter ${scene.id} (${scene.name}): ${error.message}`);
  return {
    id: scene.id,
    name: scene.name,
    file: path.basename(file),
    seconds: Math.round(seconds * 100) / 100,
    voiceAt: voice ? LEAD : null,
    closingAt: d.closingAt === null ? null : Math.round(d.closingAt * 100) / 100,
    sounds: d.sounds.length ? d.sounds : undefined,
    late: d.lags,
  };
}

const browser = await chromium.launch({
  args: [
    `--window-size=${VIEW.width},${VIEW.height}`,
    `--force-device-scale-factor=${SCALE}`,
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--font-render-hinting=none',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const manifestFile = path.join(OUT, 'manifest.json');
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
// This version's chapters: optional ones only when narrated, and none that a narrated chapter replaces.
const narrated = (id) => Object.keys(ALIGNMENT).length > 0 && !!ALIGNMENT[id];
const CHAPTERS = SCENES.filter((s) => (s.optional ? narrated(s.id) : !(s.replacedBy && narrated(s.replacedBy))));
let shown = 0;
for (const s of CHAPTERS) if (!s.page) s.number = String(++shown).padStart(2, '0');
for (const id of Object.keys(manifest)) if (!CHAPTERS.some((s) => s.id === id)) delete manifest[id];
// Every run starts from the same sample workspace; chapters not being filmed are rehearsed.
await api('/demo/reset');
await prepareBoard();
try {
  for (const [index, scene] of CHAPTERS.entries()) {
    if (ONLY && !ONLY.includes(scene.id)) {
      if (!scene.page && CHAPTERS.slice(index + 1).some((s) => ONLY.includes(s.id))) {
        await film(browser, scene, { rehearse: true });
        console.log(`· ${scene.id} ${scene.name}: rehearsed`);
      }
      continue;
    }
    const started = Date.now();
    const result = { ...(await film(browser, scene)), order: index };
    manifest[scene.id] = result;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    console.log(`✓ ${scene.id} ${scene.name}: ${result.seconds}s (filmed in ${Math.round((Date.now() - started) / 1000)}s)${result.late.length ? `  late: ${result.late.join('; ')}` : ''}`);
  }
} finally {
  await browser.close();
}
