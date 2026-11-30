// Films the Delegate tutorial, one chapter at a time, as 1920×1080 MP4 clips.
//
// It drives the real app (built, demo mode, see run.sh) with a visible cursor, chapter titles
// and callouts, and grabs frames straight from the browser at high quality (sharper than a
// normal screen recorder). Each chapter is its own clip so it can be re-filmed or stretched to
// fit the narrator's voice on its own.
//
//   node tutorial/record.mjs                  film every chapter
//   TUT_ONLY=04,05 node tutorial/record.mjs   film some chapters again
//   TUT_PACE='{"04":1.2}' ...                 slow a chapter down by 20% (to fit a longer voice-over)
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.TUT_BASE ?? 'http://localhost:4100';
const OUT = process.env.TUT_OUT ?? path.join(here, 'out');
const ONLY = process.env.TUT_ONLY ? process.env.TUT_ONLY.split(',') : null;
const PACE = JSON.parse(process.env.TUT_PACE ?? '{}');
const FPS = 30;
/** A 1440×810 browser shown at 1920×1080: everything a third larger, easy to read on a phone. */
const VIEW = { width: 1440, height: 810 };
const SCALE = 4 / 3;
const SUPABASE = 'https://tutorial.supabase.co';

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

/* ----------------------------------------------------------------------------- the hands */

function director(page, pace) {
  let cur = { x: 1100, y: 620 };
  const hold = (ms) => sleep(ms * pace);
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const visible = (sel) => page.locator(`${sel}:visible`).first();

  /** Glide the pointer there in `ms`, whatever the page's speed (steps are skipped, never slowed). */
  async function moveTo(x, y, ms = 650) {
    const from = { ...cur };
    const start = Date.now();
    for (;;) {
      const t = Math.min(1, (Date.now() - start) / ms);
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
    const b = await loc.boundingBox();
    if (!b) throw new Error(`no box for ${target}`);
    return b;
  }
  async function hover(target, ms = 600) {
    const b = await box(target);
    await moveTo(b.x + b.width / 2, b.y + b.height / 2, ms);
  }
  async function click(target, { after = 350, at } = {}) {
    const b = await box(target);
    const x = at ? b.x + at.x : b.x + b.width / 2;
    const y = at ? b.y + at.y : b.y + b.height / 2;
    await moveTo(x, y);
    await hold(140);
    await page.mouse.down();
    await sleep(70);
    await page.mouse.up();
    await hold(after);
  }
  async function type(target, text, { delay = 55, after = 300 } = {}) {
    if (target) await click(target, { after: 150 });
    await page.keyboard.type(text, { delay: delay * Math.min(pace, 1.4) });
    await hold(after);
  }
  async function choose(testId, value) {
    await click(`[data-testid="${testId}"]`, { after: 450 });
    await click(page.locator(`[role="listbox"] [role="option"][data-value="${value}"]`).first(), { after: 450 });
  }
  /** Ring part of the screen with a label for `ms` (and wait while it's up). */
  async function spot(target, text, ms = 3000, opts = {}) {
    const b = typeof target === 'object' && 'width' in target ? target : await box(target);
    const rect = { x: b.x, y: b.y, width: b.width, height: opts.height ?? b.height };
    await page.evaluate(([r, t, d, side]) => window.__tut.spot(r, t, d, side), [rect, text, ms * pace, opts.side ?? 'auto']);
    await hold(ms + 350);
  }
  async function chapter(n, title, sub) {
    await page.evaluate(([a, b, c]) => window.__tut.chapter(a, b, c), [n, title, sub]);
  }
  async function scroll(dy, ms = 1200) {
    const start = Date.now();
    let done = 0;
    for (;;) {
      const t = Math.min(1, (Date.now() - start) / ms);
      const target = dy * ease(t);
      await page.mouse.wheel(0, target - done);
      done = target;
      if (t >= 1) break;
      await sleep(16);
    }
  }
  async function park(x, y) {
    await page.mouse.move(x, y);
    cur = { x, y };
  }
  const nav = (id) => click(`[data-testid="nav-${id}"]`, { after: 900 });
  if (process.env.TUT_DEBUG) {
    const t0 = Date.now();
    const wrap = (name, fn) => async (...args) => {
      const s = Date.now();
      const r = await fn(...args);
      console.log(`   ${((s - t0) / 1000).toFixed(1).padStart(5)}s +${((Date.now() - s) / 1000).toFixed(1)}s ${name} ${String(typeof args[0] === 'string' ? args[0] : args[1] ?? '').slice(0, 60)}`);
      return r;
    };
    return { page, hold, moveTo, hover: wrap('hover', hover), click: wrap('click', click), type: wrap('type', type), choose: wrap('choose', choose), spot: wrap('spot', spot), chapter, scroll, park, nav: wrap('nav', nav), visible };
  }
  return { page, hold, moveTo, hover, click, type, choose, spot, chapter, scroll, park, nav, visible };
}

/* ----------------------------------------------------------------------------- set-up helpers */

async function api(pathname, body) {
  const res = await fetch(`${BASE}/api${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  if (!res.ok) throw new Error(`${pathname}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
const demoToken = async (body) => (await api('/auth/demo', body)).token;

function fakeJwt(email) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'tutorial-user', email, aud: 'authenticated', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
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
  void fakeJwt;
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

/* ----------------------------------------------------------------------------- the chapters */

const card = (title) => `[data-testid="task-card"][data-task-title="${title}"]`;
const inLane = (lane, title) => `[data-testid="lane-${lane}"] ${card(title)}`;
const POSTERS = 'Design the launch campaign posters';

const SCENES = [
  {
    id: '00',
    name: 'intro',
    page: 'intro.html',
    noCursor: true,
    async run(d) {
      await d.page.evaluate(() => window.play());
      await d.hold(14_500);
    },
  },
  {
    id: '01',
    name: 'what-is-delegate',
    url: '/',
    async run(d) {
      await d.chapter('01', 'What is Delegate?', 'One board for who is doing what, with proof');
      await d.hold(3800);
      // "How it works": the phone walks through a task's life as the page scrolls.
      for (let i = 0; i < 4; i++) {
        await d.scroll(700, 1100);
        await d.hold(1300);
      }
      await d.scroll(1100, 1300);
      await d.hold(1200);
      await d.page.evaluate(() => document.getElementById('start')?.scrollIntoView({ behavior: 'smooth' }));
      await d.hold(1800);
      await d.spot(d.page.locator('#start a[href="/login?intent=signup"]').first(), 'Let’s create an account', 2600);
      await d.hold(300);
    },
  },
  {
    id: '02',
    name: 'create-your-account',
    url: '/',
    signup: { email: 'amaka@brightpath.example', fullName: 'Amaka Eze' },
    async run(d) {
      await d.chapter('02', 'Create your account', 'Google, or email with a 6-digit code');
      await d.hold(1500);
      await d.click(d.page.getByRole('link', { name: 'Get started' }).first(), { after: 1400 });
      await d.spot('[data-testid="google-signin"]', 'One click with Google, or use your work email', 3000);
      await d.type('[data-testid="auth-fullname"]', 'Amaka Eze');
      await d.type('[data-testid="auth-email"]', 'amaka@brightpath.example');
      await d.type('[data-testid="auth-password"]', 'Brightpath-Lagos-26', { delay: 70, after: 700 });
      await d.click('[data-testid="auth-submit"]', { after: 1300 });
      await d.spot('[data-testid="auth-code"]', 'We email a 6-digit code to confirm it’s really you', 3200);
      await d.page.keyboard.type('482913', { delay: 260 });
      await d.page.waitForURL('**/onboarding', { timeout: 15_000 });
      await d.hold(1600);
      await d.type(d.page.getByLabel('Company or team name'), 'Brightpath Studio', { after: 600 });
      await d.type('[data-testid="onboarding-assistant-name"]', 'Bright', { after: 400 });
      await d.spot('[data-testid="onboarding-assistant-name"]', 'Name your voice assistant: “Hey Bright”', 2600);
      await d.click(d.page.getByRole('button', { name: 'Create workspace' }), { after: 1800 });
      await d.page.waitForURL('**/app', { timeout: 15_000 });
      await d.hold(1200);
      await d.spot(d.page.getByRole('heading', { name: 'Today’s board' }), 'Your workspace is ready: four lanes, empty for now', 3000);
      await d.nav('team');
      await d.spot('[data-testid="invite-code"]', 'Share this code: teammates join from their own phones', 3800);
      await d.hold(600);
    },
  },
  {
    id: '03',
    name: 'the-board',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('03', 'Your team’s board', 'Lumen & Co. · signed in as Ada, the owner');
      await d.hold(2800);
      for (const [lane, text] of [
        ['open', 'Open: given out, not started yet'],
        ['active', 'In motion: being worked on'],
        ['done', 'Executed: done, with proof, waiting for your audit'],
        ['approved', 'Audited: checked and closed today'],
      ]) {
        await d.spot(`[data-testid="lane-${lane}"]`, text, 2300, { height: 52 });
      }
      await d.spot('[data-testid="glance"]', 'At a glance: overdue, blocked and waiting on you', 2800);
      await d.choose('filter-person', 'demo-maya');
      await d.spot(d.page.locator('[data-testid="task-card"]:visible').first(), 'Filter to one person’s work', 2400);
      await d.choose('filter-person', 'all');
      await d.click(card('Finalize Q4 board deck'), { after: 1300 });
      await d.spot('[data-testid="drawer-title"]', 'Every task: owner, size, deadline, history and chat', 3000);
      await d.type('[data-testid="chat-input"]', 'Looks sharp. Send it to the board by five.', { delay: 40 });
      await d.page.keyboard.press('Enter');
      await d.hold(1600);
      await d.page.keyboard.press('Escape');
      await d.hold(900);
    },
  },
  {
    id: '04',
    name: 'give-out-a-task',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('04', 'Give out a task', 'Delegate suggests its size and a fair deadline');
      await d.hold(2200);
      await d.click('[data-testid="new-task"]', { after: 1100 });
      await d.type('[data-testid="task-title"]', POSTERS, { after: 900 });
      await d.spot('[data-testid="task-size"]', 'Size guessed from the title (you can change it)', 3000);
      await d.spot('[data-testid="task-due"]', 'A fair deadline for that size, suggested for you', 3000);
      await d.type(d.page.getByLabel('Brief'), 'Three sizes: Instagram, flyer and web banner, with the launch date.', { delay: 35 });
      await d.choose('task-assignee', 'demo-sara');
      await d.hold(500);
      await d.click('[data-testid="task-submit"]', { after: 1500 });
      await d.spot(inLane('open', POSTERS), 'It lands in Open, and Sara is notified', 3200);
      await d.hold(600);
    },
  },
  {
    id: '05',
    name: 'team-member',
    url: '/app',
    persona: 'demo-sara',
    async run(d) {
      await d.chapter('05', 'The team member’s side', 'Sara only sees her own work');
      await d.hold(2600);
      await d.spot(card(POSTERS), 'The new task, with a red badge until she opens it', 3000);
      await d.click(`${card(POSTERS)} [data-testid="quick-start"]`, { after: 1500 });
      await d.spot(inLane('active', POSTERS), 'Started: it moves to In motion', 2600);
      await d.click(`${card(POSTERS)} [data-testid="quick-submit"]`, { after: 1300 });
      await d.spot('[data-testid="proof-form"]', 'Done means proof: a link, a note or a file', 3000);
      await d.type('[data-testid="proof-url"]', 'https://figma.com/file/launch-posters', { delay: 35 });
      await d.type('[data-testid="proof-note"]', 'All three sizes exported and shared in the launch folder.', { delay: 35 });
      await d.click('[data-testid="proof-submit"]', { after: 1400 });
      await d.page.keyboard.press('Escape');
      await d.hold(1200);
      await d.spot(inLane('done', POSTERS), 'Executed: now it waits for the owner to check it', 3400);
      await d.hold(500);
    },
  },
  {
    id: '06',
    name: 'audit',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('06', 'Audit the work', 'Approve it, or send it back with a note');
      await d.hold(2400);
      await d.click(inLane('done', POSTERS), { after: 1400 });
      await d.spot('[data-testid="proof-list"]', 'Sara’s proof, right on the task', 3000);
      await d.click('[data-testid="action-approve"]', { after: 1200 });
      await d.page.keyboard.press('Escape');
      await d.hold(1000);
      await d.spot(inLane('approved', POSTERS), 'Audited: sealed in the record, counted for Sara', 3200);
      await d.click(card('Draft brand guidelines for Kora launch'), { after: 1300 });
      await d.click('[data-testid="action-request_changes"]', { after: 900 });
      await d.type(d.page.getByLabel('What needs to change?'), 'Add the dark version of the logo on page 3, please.', { delay: 38 });
      await d.click(d.page.getByRole('button', { name: 'Send back' }), { after: 1500 });
      await d.page.keyboard.press('Escape');
      await d.hold(900);
      await d.spot(inLane('active', 'Draft brand guidelines for Kora launch'), 'Sent back: in motion again, with your note', 3200);
      await d.hold(400);
    },
  },
  {
    id: '07',
    name: 'stuck-work',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('07', 'When work gets stuck', 'Blocked, reassign and recall');
      await d.hold(2200);
      await d.nav('waiting');
      await d.click('[data-testid="history-view-blocked"]', { after: 1300 });
      await d.spot(card('Integrate SSO for enterprise pilot'), 'Blocked work leaves the board and waits here', 3000);
      await d.click(card('Integrate SSO for enterprise pilot'), { after: 1300 });
      await d.spot('[data-testid="drawer-actions"]', 'See why it’s stuck, then unblock it or bring it back', 3000);
      await d.page.keyboard.press('Escape');
      await d.hold(700);
      await d.nav('today');
      const onboarding = card('Ship onboarding email sequence v2');
      await d.hover(onboarding, 700);
      await d.click(`${onboarding} [data-testid="quick-reassign"]`, { after: 1000 });
      await d.choose('reassign-to', 'demo-leo');
      await d.type('[data-testid="reassign-note"]', 'Tunde is on the payment fix today.', { delay: 40 });
      await d.click('[data-testid="reassign-confirm"]', { after: 1500 });
      await d.spot(inLane('open', 'Ship onboarding email sequence v2'), 'Reassigned to Leo: it starts again in Open', 3000);
      await d.nav('waiting');
      await d.click('[data-testid="history-view-all"]', { after: 1200 });
      const renew = card('Renew domain and SSL certificates');
      await d.hover(renew, 700);
      await d.click(`${renew} [data-testid="quick-recall"]`, { after: 1000 });
      await d.type('[data-testid="recall-note"]', 'Renew the staging certificate too.', { delay: 40 });
      await d.click('[data-testid="recall-confirm"]', { after: 1500 });
      await d.nav('today');
      await d.spot(inLane('open', 'Renew domain and SSL certificates'), 'Recalled: back on today’s board', 3000);
      await d.hold(400);
    },
  },
  {
    id: '08',
    name: 'voice-assistant',
    url: '/app/settings?tab=workspace',
    persona: 'demo-ada',
    voice: true,
    async run(d) {
      await d.chapter('08', 'Talk to Delegate', 'A voice assistant you name yourself');
      await d.hold(1800);
      await d.page.locator('[data-testid="assistant-card"]').scrollIntoViewIfNeeded();
      await d.hold(600);
      await d.spot('[data-testid="assistant-card"]', 'Name it, pick its voice, switch it on', 2600, { side: 'right' });
      await d.click('[data-testid="assistant-name"]', { after: 200 });
      await d.page.keyboard.press('ControlOrMeta+a');
      await d.page.keyboard.type('Lumi', { delay: 90 });
      await d.click('[data-testid="assistant-save"]', { after: 1200 });
      await d.click('[data-testid="assistant-wake"]', { after: 1100 });
      await d.spot('[data-testid="assistant-wake"]', 'Wake it by voice: just say “Hey Lumi”', 2600, { side: 'right' });
      await d.nav('today');
      await d.hold(900);
      await d.spot('[data-testid="voice-wake-hint"]', 'Listening for “Hey Lumi”', 2400, { side: 'above' });
      await d.page.evaluate(() => window.__say('hey Lumi'));
      await d.page.locator('[data-testid="voice-panel"]').waitFor();
      // The conversation plays out by itself (about 30 seconds), then it says goodbye.
      await d.moveTo(1040, 420, 900);
      await d.page.locator('[data-testid="voice-orb"][aria-label="Talk to Lumi"]').waitFor({ timeout: 70_000 });
      await d.hold(1600);
      await d.spot(inLane('open', 'Fix the payment page error'), 'Created by voice, for Tunde, with a deadline', 3200);
      await d.hold(400);
    },
  },
  {
    id: '09',
    name: 'insights',
    url: '/app/insights',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('09', 'Fair insights', 'Hard work counts for more than easy work');
      await d.hold(2400);
      await d.spot(d.page.locator('[data-testid="leaderboard-row"]').first(), 'Ranked by impact: task size and on-time delivery, not task count', 3600);
      await d.click('[data-testid="how-scored"]', { after: 900 });
      await d.spot('[data-testid="how-scored-text"]', 'Five video edits outweigh twenty-five phone calls', 3400);
      await d.choose('insights-size', 'l');
      await d.spot('[data-testid="leaderboard-scope"]', 'Compare people on one kind of work', 2800);
      await d.choose('insights-size', 'all');
      await d.click('[data-testid="insights-day"]', { after: 900 });
      await d.click('[data-testid="insights-day-yesterday"]', { after: 1400 });
      await d.spot('[data-testid="kpi-completed"]', 'Or look at a single day', 2800);
      await d.click(d.page.getByRole('tab', { name: 'Standup' }), { after: 1300 });
      await d.spot('[data-testid="standup-brief"]', 'The 8 AM morning brief, written for you', 3200);
      await d.hold(400);
    },
  },
  {
    id: '10',
    name: 'records',
    url: '/app/audits',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('10', 'Audits and activity', 'A permanent record of who did what');
      await d.hold(2400);
      await d.spot('[data-testid="audits-total"]', 'Every audited task, all time', 2600);
      await d.type('[data-testid="audit-filters-search"]', 'invoice', { delay: 90, after: 1400 });
      await d.spot('[data-testid="audits-table"]', 'Search by task, person, date or priority', 2800);
      await d.nav('activity');
      await d.spot(d.page.locator('[data-testid="heartbeat-list"]').first(), 'Activity: every action, as it happens', 3000);
      await d.hold(400);
    },
  },
  {
    id: '11',
    name: 'where-your-team-is',
    url: '/app/settings?tab=integrations',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('11', 'Works where your team already is', 'WhatsApp, Slack, Teams and automations');
      await d.hold(2200);
      await d.click('[data-testid="whatsapp-toggle"]', { after: 1400 });
      const sim = '[data-testid="whatsapp-simulator"]';
      await d.page.locator(sim).scrollIntoViewIfNeeded();
      await d.hold(500);
      await d.type(`${sim} [data-testid="wa-input"]`, 'new Restock printer paper @Tunde tomorrow !high', { delay: 45 });
      await d.click(`${sim} [data-testid="wa-send"]`, { after: 1600 });
      await d.spot(d.page.locator(`${sim} [data-testid="wa-reply"]`).last(), 'A task created from a WhatsApp message', 3200);
      await d.click('[data-testid="slack-connect"]', { after: 1300 });
      await d.spot('[data-testid="slack-connect"]', 'Slack and Microsoft Teams connect the same way', 2600).catch(() => undefined);
      await d.nav('playbooks');
      await d.spot(d.page.locator('[data-testid="playbook-card"]').first(), 'Playbooks: recurring work, given out automatically', 3200);
      await d.hold(400);
    },
  },
  {
    id: '12',
    name: 'make-it-yours',
    url: '/app',
    persona: 'demo-ada',
    async run(d) {
      await d.chapter('12', 'Make it yours', 'Dark mode, and it works on any phone');
      await d.hold(2000);
      await d.click('[data-testid="user-menu"]', { after: 900 });
      await d.click('[data-testid="theme-dark"]', { after: 1800 });
      await d.page.keyboard.press('Escape');
      await d.hold(1500);
      await d.spot(d.page.getByRole('heading', { name: 'Today’s board' }), 'Easy on the eyes, day or night', 2600);
      await d.hold(1000);
    },
  },
  {
    id: '13',
    name: 'outro',
    page: 'outro.html',
    noCursor: true,
    async run(d) {
      await d.page.evaluate(() => window.play());
      await d.hold(9000);
    },
  },
];

/* ----------------------------------------------------------------------------- filming */

async function film(browser, scene, { rehearse = false } = {}) {
  // A rehearsal plays a chapter quickly without filming it, so later chapters find the board as they expect.
  const pace = rehearse ? 0.15 : (PACE[scene.id] ?? 1);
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
        localStorage.setItem('delegate.theme', 'light');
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
  const d = director(page, pace);
  await d.park(1100, 620);
  if (scene.noCursor) await page.addStyleTag({ content: '#tut-cursor{display:none!important}' });
  const file = path.join(OUT, `${scene.id}-${scene.name}.mp4`);
  if (rehearse) {
    try {
      await scene.run(d);
    } finally {
      await ctx.close();
    }
    return null;
  }
  const cam = new Camera(page, file);
  await cam.start();
  let error = null;
  try {
    await scene.run(d);
  } catch (e) {
    error = e;
    await page.screenshot({ path: path.join(OUT, `${scene.id}-FAILED.png`) }).catch(() => undefined);
  }
  const seconds = await cam.stop();
  await ctx.close();
  if (error) throw new Error(`chapter ${scene.id} (${scene.name}): ${error.message}`);
  return { id: scene.id, name: scene.name, file: path.basename(file), seconds: Math.round(seconds * 100) / 100, pace };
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
// Every run starts from the same sample workspace; chapters not being filmed are rehearsed.
await api('/demo/reset');
try {
  for (const scene of SCENES) {
    if (ONLY && !ONLY.includes(scene.id)) {
      if (!scene.page && SCENES.some((s) => ONLY.includes(s.id) && s.id > scene.id)) {
        await film(browser, scene, { rehearse: true });
        console.log(`· ${scene.id} ${scene.name}: rehearsed`);
      }
      continue;
    }
    const started = Date.now();
    const result = await film(browser, scene);
    manifest[scene.id] = result;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    console.log(`✓ ${scene.id} ${scene.name}: ${result.seconds}s (filmed in ${Math.round((Date.now() - started) / 1000)}s)`);
  }
} finally {
  await browser.close();
}
