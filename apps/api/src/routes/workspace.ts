import { Router, type Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ASSISTANT_VOICES, FEEDBACK_KINDS, MEMBER_ROLES, orgForRole, TASK_PRIORITIES, TASK_SIZES, taskRef, type AssistantVoice, type TransitionAction } from '@delegate/shared';
import { badRequest, conflict, forbidden } from '../lib/errors.js';
import type { TaskSizer } from '../services/ai.js';
import { standupToText, type MetricsService } from '../services/metrics.js';
import type { AccountService } from '../services/account.js';
import type { BillingService } from '../services/billing.js';
import type { FeedbackService } from '../services/feedback.js';
import type { PlannerService } from '../services/planner.js';
import type { Ctx, WorkspaceService } from '../services/workspace.js';
import type { Store } from '../store/types.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

/** A file the browser says is 0 bytes: usually one in OneDrive or iCloud that isn't downloaded to this device yet. */
const EMPTY_FILE = 'That file is empty (0 bytes). If it’s in OneDrive or iCloud, open it once so it downloads, then attach it again, or choose another copy.';

const ctxOf = (req: Request): Ctx => ({ userId: req.user!.id, orgId: req.member!.orgId, role: req.member!.role });
const id = z.string().min(1).max(64);
const isoDate = z.string().datetime({ offset: true });

const createTask = z.object({
  title: z.string().trim().min(3, 'Give the task a clear title').max(160),
  description: z.string().max(4000).optional(),
  assigneeId: id.optional(),
  departmentId: id.nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  size: z.enum(TASK_SIZES).nullable().optional(),
  dueAt: isoDate.nullable().optional(),
});

const transition = z.object({
  action: z.enum(['start', 'block', 'unblock', 'submit', 'approve', 'request_changes']),
  reason: z.string().max(500).optional(),
  waitingOnId: id.nullable().optional(),
  comment: z.string().max(2000).optional(),
  proofs: z
    .array(
      z.object({
        kind: z.enum(['link', 'note', 'file']),
        url: z.string().max(2000).nullable().optional(),
        note: z.string().max(2000).nullable().optional(),
        filePath: z.string().max(400).nullable().optional(),
        fileName: z.string().max(200).nullable().optional(),
        attestation: z.string().max(4000).nullable().optional(),
      }),
    )
    .max(10)
    .optional(),
});

/** Mounted behind requireUser + requireMember. */
export function workspaceRoutes(deps: {
  store: Store;
  workspace: WorkspaceService;
  metrics: MetricsService;
  billing: BillingService;
  account: AccountService;
  sizer: TaskSizer;
  feedback: FeedbackService;
  planner: PlannerService;
}) {
  const { store, workspace, metrics, billing, sizer, feedback, planner } = deps;
  /** The team-wide views (standup, sizing every task) are the owner's. */
  const ownerOnly = (req: Request) => {
    if (req.member!.role !== 'owner') throw forbidden('Only the workspace owner can see the whole team');
  };
  const r = Router();

  /* ------------------------------ Beta feedback ------------------------------ */

  /** Anyone in the workspace can tell us how to make Delegate better. */
  r.post('/feedback', async (req, res) => {
    const body = z
      .object({
        kind: z.enum(FEEDBACK_KINDS),
        rating: z.number().int().min(1).max(5).nullable().optional(),
        message: z.string().trim().min(3, 'Tell us a little more').max(4000),
        page: z.string().trim().max(200).nullable().optional(),
      })
      .parse(req.body);
    const saved = await feedback.send(ctxOf(req), body, req.get('user-agent') ?? null);
    res.status(201).json({ feedback: { id: saved.id, createdAt: saved.createdAt } });
  });

  /* ------------------------------ Workspace ------------------------------ */

  r.get('/workspace', async (req, res) => {
    const { orgId, org, role, departmentId } = req.member!;
    const [members, departments, entitlements] = await Promise.all([store.listMembers(orgId), store.listDepartments(orgId), billing.entitlements(orgId)]);
    // Optional features that wait on a database update (the app works without them meanwhile).
    const features = { taskSize: store.features?.().taskSize ?? true };
    res.json({ org: orgForRole(org, role), members, departments, entitlements, features, me: { userId: req.user!.id, role, departmentId } });
  });

  r.patch('/workspace', async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(2).max(60).optional(),
        timezone: z.string().max(64).optional(),
        regenerateInvite: z.boolean().optional(),
        settings: z
          .object({
            escalation: z
              .object({
                enabled: z.boolean(),
                blockedManagerHours: z.number().min(0.5).max(168),
                blockedOwnerHours: z.number().min(1).max(336),
                overdueHours: z.number().min(0).max(168),
              })
              .partial()
              .optional(),
            digest: z.object({ enabled: z.boolean(), hour: z.number().int().min(0).max(23) }).partial().optional(),
            assistant: z
              .object({ enabled: z.boolean(), name: z.string().trim().max(40), voice: z.enum(ASSISTANT_VOICES.map(([v]) => v) as [AssistantVoice, ...AssistantVoice[]]) })
              .partial()
              .optional(),
          })
          .optional(),
      })
      .parse(req.body);
    res.json({ org: orgForRole(await workspace.updateOrg(ctxOf(req), body as Parameters<WorkspaceService['updateOrg']>[1]), req.member!.role) });
  });

  r.patch('/members/:userId', async (req, res) => {
    const body = z.object({ role: z.enum(MEMBER_ROLES).optional(), departmentId: id.nullable().optional() }).parse(req.body);
    await workspace.updateMember(ctxOf(req), String(req.params.userId), body);
    res.json({ ok: true });
  });

  // Someone left the company: take them off the workspace and hand their unfinished work to you.
  r.delete('/members/:userId', async (req, res) => {
    res.json(await deps.account.remove(req.user!.id, req.member!.orgId, String(req.params.userId)));
  });

  r.post('/departments', async (req, res) => {
    const body = z
      .object({ name: z.string().trim().min(2).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() })
      .parse(req.body);
    res.status(201).json({ department: await workspace.createDepartment(ctxOf(req), body) });
  });

  /* -------------------------------- Tasks -------------------------------- */

  r.get('/tasks', async (req, res) => {
    res.json(await workspace.listBoard(ctxOf(req)));
  });

  r.post('/tasks', async (req, res) => {
    const task = await workspace.createTask(ctxOf(req), createTask.parse(req.body));
    res.status(201).json({ task });
  });

  /** Weighted scheduling: weighs a task being written (AI when set up) and suggests a fair deadline for the person it's for. */
  r.post('/tasks/plan', async (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(3).max(160),
        description: z.string().max(4000).default(''),
        assigneeId: z.string().max(64).nullable().optional(),
        priority: z.enum(TASK_PRIORITIES).default('medium'),
        size: z.enum(TASK_SIZES).nullable().optional(),
      })
      .parse(req.body ?? {});
    const members = await store.listMembers(req.member!.orgId);
    // Only someone in this workspace; staff only plan their own work.
    const assigneeId = body.assigneeId && members.some((m) => m.userId === body.assigneeId) && (req.member!.role !== 'member' || body.assigneeId === req.user!.id) ? body.assigneeId : req.user!.id;
    res.json({ plan: await planner.plan(req.member!.orgId, { ...body, assigneeId }) });
  });

  r.get('/tasks/:id', async (req, res) => {
    res.json(await workspace.detail(ctxOf(req), String(req.params.id)));
  });

  r.patch('/tasks/:id', async (req, res) => {
    const task = await workspace.updateTask(ctxOf(req), String(req.params.id), createTask.partial().parse(req.body));
    res.json({ task });
  });

  /** Delete: the owner removes a task for good (any state). */
  r.delete('/tasks/:id', async (req, res) => {
    res.json(await workspace.deleteTask(ctxOf(req), String(req.params.id)));
  });

  r.post('/tasks/:id/transitions', async (req, res) => {
    const { action, ...input } = transition.parse(req.body);
    res.json(await workspace.transition(ctxOf(req), String(req.params.id), action as TransitionAction, input));
  });

  /** Recall: bring an earlier task back onto today's board (as a new, linked task). */
  r.post('/tasks/:id/recall', async (req, res) => {
    const body = z
      .object({ assigneeId: z.string().max(64).optional(), dueAt: isoDate.nullable().optional(), note: z.string().trim().max(2000).optional() })
      .parse(req.body ?? {});
    res.status(201).json(await workspace.recall(ctxOf(req), String(req.params.id), body));
  });

  /** Reassign: an unfinished task changes hands (it keeps its day). */
  r.post('/tasks/:id/reassign', async (req, res) => {
    const body = z.object({ assigneeId: z.string().min(1).max(64), note: z.string().trim().max(2000).optional() }).parse(req.body ?? {});
    res.json({ task: await workspace.reassign(ctxOf(req), String(req.params.id), { assigneeId: body.assigneeId, ...(body.note ? { note: body.note } : {}) }) });
  });

  r.post('/recall', async (req, res) => {
    const { taskIds } = z.object({ taskIds: z.array(z.string().min(1).max(64)).min(1).max(100) }).parse(req.body);
    res.json(await workspace.recallMany(ctxOf(req), taskIds));
  });

  r.post('/tasks/:id/comments', async (req, res) => {
    const body = z.object({ body: z.string().trim().min(1, 'Write something first').max(2000) }).parse(req.body);
    res.status(201).json({ comment: await workspace.comment(ctxOf(req), String(req.params.id), body.body) });
  });

  /** Step 1 of a proof upload: direct-to-storage URL (Supabase) or "send it to the API" (demo). */
  r.post('/tasks/:id/proof-uploads', async (req, res) => {
    const body = z
      .object({
        fileName: z.string().min(1, 'The file needs a name').max(200, 'That file name is too long. Rename it and try again.'),
        size: z.number().int().min(1, EMPTY_FILE),
      })
      .parse(req.body);
    res.json(await workspace.prepareProofUpload(ctxOf(req), String(req.params.id), body.fileName, body.size));
  });

  r.post('/tasks/:id/proof-files', upload.single('file'), async (req, res) => {
    if (!req.file) throw badRequest('Choose a file to upload');
    if (req.file.size === 0) throw badRequest(EMPTY_FILE);
    res.status(201).json(await workspace.uploadProofFile(ctxOf(req), String(req.params.id), req.file));
  });

  r.get('/tasks/:id/proofs/:proofId/file', async (req, res) => {
    const { file, fileName } = await workspace.proofFile(ctxOf(req), String(req.params.id), String(req.params.proofId));
    if ('url' in file) {
      res.json({ url: file.url });
      return;
    }
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.data);
  });

  /* ------------------------------ Audits (owner only) ------------------------------ */

  const auditFilters = z.object({
    q: z.string().trim().max(120).optional(),
    assigneeId: z.string().max(64).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  });

  r.get('/audits', async (req, res) => {
    const { page, ...f } = auditFilters.extend({ page: z.coerce.number().int().min(1).max(10_000).default(1) }).parse(req.query);
    res.json(await workspace.audits(ctxOf(req), f, page));
  });

  /** The same filters as a spreadsheet (CSV), every matching row. */
  r.get('/audits/export', async (req, res) => {
    const { rows } = await workspace.audits(ctxOf(req), auditFilters.parse(req.query), 1, 100_000);
    const cell = (v: unknown) => {
      const text = v === null || v === undefined ? '' : String(v);
      // Quote everything; neutralise spreadsheet formulas (=, +, -, @) in user text.
      return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    };
    const lines = [
      ['Task', 'Title', 'Assigned to', 'Priority', 'Department', 'Created', 'Proof submitted', 'Audited', 'Audited by', 'Hours to green'],
      ...rows.map((r) => [
        taskRef(r.task.seq),
        r.task.title,
        r.assigneeName,
        r.task.priority,
        r.departmentName ?? '',
        r.task.createdAt,
        r.task.submittedAt ?? '',
        r.task.approvedAt ?? '',
        r.auditorName ?? '',
        r.hoursToGreen === null ? '' : r.hoursToGreen.toFixed(1),
      ]),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="delegate-audits-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${lines.map((l) => l.map(cell).join(',')).join('\r\n')}`);
  });

  /* ------------------------------ Earlier days (owner only) ------------------------------ */

  const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
  r.get('/history', async (req, res) => {
    const { page, pageSize, ...f } = auditFilters
      .extend({
        status: z.enum(['open', 'active', 'done', 'approved', 'unfinished', 'blocked']).optional(),
        recallable: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
        fromTime: hhmm.optional(),
        toTime: hhmm.optional(),
        page: z.coerce.number().int().min(1).max(10_000).default(1),
        pageSize: z.coerce.number().int().min(1).max(500).default(60),
      })
      .parse(req.query);
    res.json(await workspace.history(ctxOf(req), f, page, pageSize));
  });

  /* ------------------------ Heartbeat, velocity, standup ------------------------ */

  r.get('/feed', async (req, res) => {
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: isoDate.optional() })
      .parse(req.query);
    res.json({ events: await workspace.feed(ctxOf(req), q) });
  });

  /** Insights: the owner sees the whole team; everyone else sees only their own work. */
  r.get('/metrics/velocity', async (req, res) => {
    const q = z
      .object({
        days: z.coerce.number().int().refine((d) => [7, 14, 30].includes(d), 'days must be 7, 14 or 30').default(14),
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'day must be YYYY-MM-DD').optional(),
        size: z.enum(TASK_SIZES).optional(),
      })
      .parse(req.query);
    const ent = await billing.entitlements(req.member!.orgId);
    res.json(await metrics.velocity(req.member!.orgId, Math.min(q.days, ent.velocityDays), ctxOf(req), { day: q.day, size: q.size, maxDays: ent.velocityDays }));
  });

  /** Sizes every task nobody sized (AI when it's set up, else the word rules), so complexity counts everywhere. */
  r.post('/metrics/size-tasks', async (req, res) => {
    ownerOnly(req);
    if (store.features?.().taskSize === false) throw conflict('Run supabase/migrations/20261122000000_task_size.sql first (Supabase → SQL Editor), then try again.');
    res.json(await metrics.sizeUnsized(req.member!.orgId, sizer));
  });

  r.get('/standup', async (req, res) => {
    ownerOnly(req);
    const brief = await metrics.standup(req.member!.orgId, new Date(), ctxOf(req));
    res.json({ brief, text: standupToText(brief) });
  });

  return r;
}
