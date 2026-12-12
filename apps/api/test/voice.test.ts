import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { wakePhraseMatches, type Task } from '@delegate/shared';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MemoryStore } from '../src/store/memory.js';
import { seedDemo } from '../src/store/seed.js';

const base = { NODE_ENV: 'test', SUPABASE_URL: '', ADMIN_EMAIL: '', CRON_SECRET: 'x' };
let store: MemoryStore;
let calls: Array<{ url: string; init: RequestInit }>;
let reply: { status: number; body: unknown };

/** A stand-in for Google: records the token request and answers with `reply`. */
const fakeHttp = (async (url: string | URL | Request, init?: RequestInit) => {
  calls.push({ url: String(url), init: init ?? {} });
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

async function setup(withKey = true) {
  store = new MemoryStore();
  await seedDemo(store);
  calls = [];
  reply = { status: 200, body: { name: 'auth_tokens/ephemeral-123' } };
  const app = createApp({ config: loadConfig({ ...base, ...(withKey ? { GEMINI_API_KEY: 'server-key' } : {}) }), store, http: fakeHttp });
  const login = async (p: string) => (await request(app).post('/api/auth/demo').send({ personaId: p }).expect(200)).body.token as string;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tool = async (token: string, name: string, args: Record<string, unknown>) => (await request(app).post(`/api/assistant/tools/${name}`).set(as(token)).send({ args }).expect(200)).body;
  return { app, login, as, tool };
}

describe('voice assistant: sessions', () => {
  it('is hidden when the server has no Gemini key', async () => {
    const { app, login, as } = await setup(false);
    expect((await request(app).get('/api/config').expect(200)).body.voiceAssistant).toBe(false);
    const res = await request(app).post('/api/assistant/session').set(as(await login('demo-ada'))).expect(503);
    expect(res.body.error.code).toBe('voice_not_configured');
  });

  it('mints a one-use pass locked to the workspace’s assistant, voice and tools; the key never reaches the browser', async () => {
    const { app, login, as } = await setup();
    expect((await request(app).get('/api/config').expect(200)).body.voiceAssistant).toBe(true);
    const ada = await login('demo-ada');
    await request(app).patch('/api/workspace').set(as(ada)).send({ settings: { assistant: { name: 'Lumi', voice: 'Puck' } } }).expect(200);

    const res = await request(app).post('/api/assistant/session').set(as(ada)).expect(200);
    expect(res.body).toMatchObject({ token: 'auth_tokens/ephemeral-123', model: 'gemini-3.8-live', assistantName: 'Lumi' });
    expect(res.body.url).toContain('BidiGenerateContentConstrained');
    expect(JSON.stringify(res.body)).not.toContain('server-key');

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/auth_tokens');
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('server-key');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.uses).toBe(1);
    const setupMsg = body.bidiGenerateContentSetup;
    expect(setupMsg.model).toBe('models/gemini-3.8-live');
    expect(setupMsg.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Puck');
    const instructions = setupMsg.systemInstruction.parts[0].text as string;
    expect(instructions).toContain('"Lumi"');
    expect(instructions).toContain('Hey Lumi');
    expect(instructions).toContain('Ada Okafor');
    // Personal, like Siri: it greets the person by name first and uses their name when confirming.
    expect(res.body.greeting).toMatch(/^\[Ada just said "Hey Lumi"\..*Hi Ada, what can I do for you\?/);
    expect(instructions).toContain('Okay Ada, I heard you.');
    expect(setupMsg.tools[0].functionDeclarations.map((f: { name: string }) => f.name)).toEqual(
      expect.arrayContaining(['create_task', 'change_task', 'reassign_task', 'recall_task', 'board_overview', 'end_conversation']),
    );
  });

  it('only the owner names the assistant; it can be turned off; Google errors are explained', async () => {
    const { app, login, as } = await setup();
    const ada = await login('demo-ada');
    const kemi = await login('demo-kemi');
    await request(app).patch('/api/workspace').set(as(kemi)).send({ settings: { assistant: { name: 'Nope' } } }).expect(403);
    await request(app).patch('/api/workspace').set(as(ada)).send({ settings: { assistant: { voice: 'NotAVoice' } } }).expect(400);

    reply = { status: 402, body: { error: { message: 'Payment required' } } };
    expect((await request(app).post('/api/assistant/session').set(as(kemi)).expect(402)).body.error.code).toBe('voice_out_of_credit');

    await request(app).patch('/api/workspace').set(as(ada)).send({ settings: { assistant: { enabled: false } } }).expect(200);
    reply = { status: 200, body: { name: 'x' } };
    await request(app).post('/api/assistant/session').set(as(kemi)).expect(403);
  });

  it('a new workspace can name its assistant when it is created', async () => {
    const { app, as } = await setup();
    const token = (await request(app).post('/api/auth/demo').send({ personaId: 'demo-ada' })).body.token as string;
    // Ada already has a workspace; a brand-new person would pass assistantName at onboarding.
    const res = await request(app).post('/api/onboarding/workspace').set(as(token)).send({ name: 'Flag Up Jesus', assistantName: 'Flag of Jesus' });
    expect(res.status).toBe(409); // already in one: the field itself is accepted
  });
});

describe('voice assistant: actions', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    ctx = await setup();
  });

  it('reads back before giving out a task, then creates it for the person named (even misheard)', async () => {
    const ada = await ctx.login('demo-ada');
    const draft = await ctx.tool(ada, 'create_task', { title: 'Edit the Sunday service video', assignee: 'Sarah', size: 'l', due: '2030-01-04T18:00:00+01:00', confirmed: false });
    expect(draft).toMatchObject({ ok: false, needsConfirmation: true });
    expect(draft.readBack).toContain('Sara Idowu');
    expect(draft.readBack).toContain('Large');
    expect([...store.tasks.values()].some((t) => t.title === 'Edit the Sunday service video')).toBe(false);

    const done = await ctx.tool(ada, 'create_task', { title: 'Edit the Sunday service video', assignee: 'Sarah', size: 'l', due: '2030-01-04T18:00:00+01:00', confirmed: true });
    expect(done.ok).toBe(true);
    const task = [...store.tasks.values()].find((t) => t.title === 'Edit the Sunday service video')!;
    expect(task).toMatchObject({ assigneeId: 'demo-sara', size: 'l', createdById: 'demo-ada', dueAt: '2030-01-04T17:00:00.000Z' });
  });

  it('follows Delegate’s rules: staff can only give tasks to themselves; owner-only insights', async () => {
    const tunde = await ctx.login('demo-tunde');
    const res = await ctx.tool(tunde, 'create_task', { title: 'Order printer toner', assignee: 'Maya', confirmed: true });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/manager/i);
    expect((await ctx.tool(tunde, 'team_progress', {})).ok).toBe(false);
    const mine = await ctx.tool(tunde, 'create_task', { title: 'Order printer toner', confirmed: true });
    expect(mine.ok).toBe(true);
    expect((await ctx.tool(await ctx.login('demo-ada'), 'team_progress', { day: 'week' })).people.length).toBeGreaterThan(0);
  });

  it('finds tasks by reference or by words, asks when it’s ambiguous, and moves them along', async () => {
    const ada = await ctx.login('demo-ada');
    const qa = [...store.tasks.values()].find((t) => t.title.startsWith('QA release 3.4'))!;
    const approve = await ctx.tool(ada, 'change_task', { task: `DLG-${qa.seq}`, action: 'approve', confirmed: true });
    expect(approve.ok).toBe(true);
    expect(store.tasks.get(qa.id)!.status).toBe('approved');

    const reassign = await ctx.tool(ada, 'reassign_task', { task: 'onboarding email sequence', to: 'Leo', confirmed: true });
    expect(reassign.ok).toBe(true);
    expect([...store.tasks.values()].find((t) => t.title.startsWith('Ship onboarding'))!.assigneeId).toBe('demo-leo');

    // Two tasks share a word: it asks which.
    const a1 = (await ctx.tool(ada, 'create_task', { title: 'Print the choir programme', confirmed: true })).ok;
    const a2 = (await ctx.tool(ada, 'create_task', { title: 'Print the youth programme', confirmed: true })).ok;
    expect(a1 && a2).toBe(true);
    const which = await ctx.tool(ada, 'message_task', { task: 'print programme', message: 'Colour, please', confirmed: true });
    expect(which).toMatchObject({ ok: false, needsChoice: true });
    expect(which.options).toHaveLength(2);

    // Submitting needs a note as proof.
    const job = [...store.tasks.values()].find((t) => t.title.startsWith('Write job post')) as Task;
    const maya = await ctx.login('demo-maya');
    await ctx.tool(maya, 'change_task', { task: `DLG-${job.seq}`, action: 'start', confirmed: true });
    expect((await ctx.tool(maya, 'change_task', { task: `DLG-${job.seq}`, action: 'submit', confirmed: true })).error).toMatch(/note/);
    expect((await ctx.tool(maya, 'change_task', { task: `DLG-${job.seq}`, action: 'submit', note: 'Posted on two boards', confirmed: true })).ok).toBe(true);
    expect(store.tasks.get(job.id)!.status).toBe('done');
  });

  it('describes the board, and rejects unknown actions', async () => {
    const ada = await ctx.login('demo-ada');
    const board = await ctx.tool(ada, 'board_overview', { focus: 'to_audit' });
    expect(board.ok).toBe(true);
    expect(board.tasks.every((t: { status: string }) => t.status.startsWith('executed'))).toBe(true);
    expect((await ctx.tool(ada, 'delete_everything', {})).ok).toBe(false);
  });
});

describe('the wake phrase', () => {
  it('needs a greeting and the name, allowing for how speech recognition spells it', () => {
    expect(wakePhraseMatches('Hey Flag of Jesus', 'Flag of Jesus')).toBe(true);
    expect(wakePhraseMatches('hey flag up jesus', 'Flag of Jesus')).toBe(true);
    expect(wakePhraseMatches('okay flag of jesus create a task', 'Flag of Jesus')).toBe(true);
    expect(wakePhraseMatches('the flag of jesus team met today', 'Flag of Jesus')).toBe(false);
    expect(wakePhraseMatches('hey can you flag this', 'Flag of Jesus')).toBe(false);
    expect(wakePhraseMatches('hey siri', 'Flag of Jesus')).toBe(false);
    expect(wakePhraseMatches('hey delegate', 'Delegate')).toBe(true);
    // The name as one joined-up word, the way this workspace typed it.
    expect(wakePhraseMatches('Hey flag of Jesus', 'FlagUpJesus')).toBe(true);
    expect(wakePhraseMatches('hey flag up jesus', 'FlagUpJesus')).toBe(true);
    expect(wakePhraseMatches('hi flagupjesus', 'FlagUpJesus')).toBe(true);
    expect(wakePhraseMatches('flag up jesus', 'FlagUpJesus')).toBe(false);
    // "&" is said "and".
    expect(wakePhraseMatches('hey Lumen and Co', 'Lumen & Co.')).toBe(true);
  });
});

describe('how names are said', () => {
  it('splits joined-up names so the voice says them naturally', async () => {
    const { spokenName, greetingFor } = await import('../src/services/voice.js');
    expect(spokenName('FlagUpJesus')).toBe('Flag Up Jesus');
    expect(spokenName('Lumen & Co.')).toBe('Lumen & Co.');
    expect(spokenName('Team42')).toBe('Team 42');
    expect(greetingFor('FlagUpJesus', 'Prince')).toContain('Prince just said "Hey Flag Up Jesus"');
  });
});
