import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MemoryStore } from '../src/store/memory.js';
import { seedDemo } from '../src/store/seed.js';

const config = loadConfig({ NODE_ENV: 'test', SUPABASE_URL: '', ADMIN_EMAIL: '', CRON_SECRET: 'x' });

async function setup() {
  const store = new MemoryStore();
  await seedDemo(store);
  const app = createApp({ config, store });
  const login = async (p: string) => (await request(app).post('/api/auth/demo').send({ personaId: p }).expect(200)).body.token as string;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  return { store, app, login, auth };
}

describe('deleting a task', () => {
  it('the owner can delete any task, even an audited one; it goes with its chat and history, and the deletion is on the record', async () => {
    const { store, app, login, auth } = await setup();
    const ada = await login('demo-ada');
    for (const status of ['open', 'in_progress', 'done', 'approved'] as const) {
      const task = [...store.tasks.values()].find((t) => t.status === status)!;
      store.comments.set(`c-${status}`, { id: `c-${status}`, taskId: task.id, orgId: task.orgId, authorId: 'demo-ada', body: 'hi', createdAt: new Date().toISOString() });
      const res = await request(app).delete(`/api/tasks/${task.id}`).set(auth(ada)).expect(200);
      expect(res.body.deleted).toMatchObject({ id: task.id, title: task.title });
      expect(store.tasks.has(task.id)).toBe(false);
      expect(store.comments.has(`c-${status}`)).toBe(false);
      expect(store.events.some((e) => e.taskId === task.id)).toBe(false);
      expect(store.events.some((e) => e.type === 'task.deleted' && e.meta.title === task.title && e.taskId === null)).toBe(true);
      await request(app).get(`/api/tasks/${task.id}`).set(auth(ada)).expect(404);
    }
  });

  it('nobody else can delete tasks, not even a manager or the assignee', async () => {
    const { store, app, login, auth } = await setup();
    const task = [...store.tasks.values()].find((t) => t.assigneeId === 'demo-tunde')!;
    for (const persona of ['demo-kemi', 'demo-tunde']) {
      await request(app).delete(`/api/tasks/${task.id}`).set(auth(await login(persona))).expect(403);
    }
    expect(store.tasks.has(task.id)).toBe(true);
  });
});

describe('beta feedback', () => {
  it('anyone in the workspace can send feedback; it needs a message', async () => {
    const { store, app, login, auth } = await setup();
    const tunde = await login('demo-tunde');
    await request(app).post('/api/feedback').set(auth(tunde)).send({ kind: 'idea', message: '' }).expect(400);
    await request(app).post('/api/feedback').set(auth(tunde)).send({ kind: 'nonsense', message: 'Hello there' }).expect(400);
    await request(app).post('/api/feedback').set(auth(tunde)).send({ kind: 'problem', rating: 4, message: 'The board is slow on my phone.', page: '/app' }).expect(201);
    await request(app).post('/api/feedback').set(auth(await login('demo-ada'))).send({ kind: 'praise', message: 'Love the leaderboard.' }).expect(201);
    expect(store.feedback).toHaveLength(2);
    expect(store.feedback[1]).toMatchObject({ userId: 'demo-tunde', role: 'member', kind: 'problem', rating: 4, page: '/app' });
  });
});

describe('proof files', () => {
  it('an empty file (0 bytes) is refused with a plain explanation, not a number error', async () => {
    const { store, app, login, auth } = await setup();
    const task = [...store.tasks.values()].find((t) => t.assigneeId === 'demo-tunde' && t.status === 'in_progress')!;
    const tunde = await login('demo-tunde');
    const res = await request(app).post(`/api/tasks/${task.id}/proof-uploads`).set(auth(tunde)).send({ fileName: 'Screenshot 2026-12-01.png', size: 0 }).expect(400);
    expect(res.body.error.message).toContain('That file is empty (0 bytes)');
    const upload = await request(app).post(`/api/tasks/${task.id}/proof-files`).set(auth(tunde)).attach('file', Buffer.alloc(0), 'Screenshot.png').expect(400);
    expect(upload.body.error.message).toMatch(/empty|Choose a file/);
  });
});
