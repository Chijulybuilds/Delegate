import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Task, TaskPlan } from '@delegate/shared';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { ruleSizer } from '../src/services/ai.js';
import { PlannerService } from '../src/services/planner.js';
import { MemoryStore } from '../src/store/memory.js';
import { seedDemo } from '../src/store/seed.js';

const H = 3_600_000;

async function setup() {
  const store = new MemoryStore();
  await seedDemo(store);
  const orgId = [...store.orgs.values()][0]!.id;
  store.orgs.set(orgId, { ...store.orgs.get(orgId)!, timezone: 'Africa/Lagos' });
  const template = [...store.tasks.values()][0]!;
  /** Gives Leo `n` open tasks of a size, and nothing else. */
  const load = (n: number, size: Task['size']) => {
    for (const t of [...store.tasks.values()]) if (t.assigneeId === 'demo-leo') store.tasks.delete(t.id);
    for (let i = 0; i < n; i++) store.tasks.set(`leo-${i}`, { ...template, id: `leo-${i}`, seq: 900 + i, assigneeId: 'demo-leo', status: 'open', size, submittedAt: null, approvedAt: null });
  };
  return { store, orgId, load, planner: new PlannerService(store, ruleSizer) };
}

describe('weighted scheduling', () => {
  // Tuesday 09:00 in Lagos.
  const now = new Date('2026-12-01T08:00:00Z');

  it('weighs the task from its words and gives it a fair deadline for its size', async () => {
    const { planner, orgId, load } = await setup();
    load(0, 'm');
    const plan = await planner.plan(orgId, { title: 'Edit the 1-hour conference video', description: '', assigneeId: 'demo-leo', priority: 'medium', now });
    expect(plan).toMatchObject({ size: 'l', method: 'rules', openTasks: 0, extraDays: 0 });
    expect(plan.dueAt).toBe('2026-12-02T17:00:00.000Z'); // tomorrow 18:00 Lagos
    expect(plan.dueReason).toContain('nothing else open');
  });

  it('a busy person gets more time; urgent work jumps the queue', async () => {
    const { planner, orgId, load } = await setup();
    load(4, 'l'); // four day-long tasks waiting: 24 h of work
    const busy = await planner.plan(orgId, { title: 'Edit the 1-hour conference video', description: '', assigneeId: 'demo-leo', priority: 'medium', now });
    expect(busy).toMatchObject({ openTasks: 4, hoursAhead: 24, extraDays: 4 });
    expect(Date.parse(busy.dueAt) - Date.parse('2026-12-02T17:00:00Z')).toBe(4 * 24 * H);
    expect(busy.dueReason).toContain('4 extra days');
    const urgent = await planner.plan(orgId, { title: 'Edit the 1-hour conference video', description: '', assigneeId: 'demo-leo', priority: 'urgent', now });
    expect(urgent).toMatchObject({ extraDays: 0, dueAt: '2026-12-02T17:00:00.000Z' });
    expect(urgent.dueReason).toContain('urgent');
    const high = await planner.plan(orgId, { title: 'Edit the 1-hour conference video', description: '', assigneeId: 'demo-leo', priority: 'high', now });
    expect(high.extraDays).toBe(2);
  });

  it('the endpoint plans for a teammate; staff can only plan their own work', async () => {
    const { store } = await setup();
    const app = createApp({ config: loadConfig({ NODE_ENV: 'test', SUPABASE_URL: '', ADMIN_EMAIL: '', CRON_SECRET: 'x' }), store });
    const token = async (p: string) => (await request(app).post('/api/auth/demo').send({ personaId: p }).expect(200)).body.token as string;
    const plan = async (p: string, assigneeId: string) =>
      (await request(app).post('/api/tasks/plan').set({ Authorization: `Bearer ${await token(p)}` }).send({ title: 'Call the venue manager', assigneeId }).expect(200)).body.plan as TaskPlan;
    expect((await plan('demo-ada', 'demo-leo')).size).toBe('xs');
    expect((await plan('demo-ada', 'demo-leo')).dueReason).toMatch(/^A fair time for a quick task\. Leo /);
    expect((await plan('demo-tunde', 'demo-leo')).dueReason).toContain('Tunde'); // planned for themselves instead
  });
});
