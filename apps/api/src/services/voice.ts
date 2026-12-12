import {
  assistantNameOf,
  SIZE_META,
  taskRef,
  TASK_PRIORITIES,
  TASK_SIZES,
  type Member,
  type MemberRole,
  type Organization,
  type Task,
  type TaskPriority,
  type TaskSize,
  type TransitionAction,
} from '@delegate/shared';
import type { AppConfig } from '../config.js';
import { forbidden, HttpError, notFound } from '../lib/errors.js';
import type { Store } from '../store/types.js';
import type { Http } from './channels.js';
import type { MetricsService } from './metrics.js';
import type { WorkspaceService } from './workspace.js';

/**
 * The voice assistant ("Hey <name>"), on Gemini Live.
 *
 * The browser talks to Gemini directly over a WebSocket, using a short-lived pass this service
 * mints with the server's key. The pass is locked to Delegate's setup: the model, the assistant's
 * name and voice, its instructions and the actions it may take, so a browser can't change them.
 * When Gemini wants to act ("create a task for Jesse"), the browser forwards the call to
 * /api/assistant/tools/:name, which runs it as the signed-in person: the same rules as the buttons.
 */

type Ctx = { userId: string; orgId: string; role: MemberRole };

/**
 * A pass works for one conversation of up to 15 minutes (Gemini's limit for a voice session).
 * The browser closes it sooner after 2 minutes of quiet, or when the person says they're done.
 */
const SESSION_MINUTES = 15;
/** Soft guard against runaway costs: conversations a person can start per hour. */
const SESSIONS_PER_HOUR = 40;

export interface VoiceSession {
  url: string;
  token: string;
  model: string;
  assistantName: string;
  /** The setup message the browser sends first (the pass enforces the same one). */
  setup: Record<string, unknown>;
  maxSeconds: number;
  /** Sent as soon as the line opens, so the assistant speaks first and by name. */
  greeting: string;
}

/* ---------------------------------- Tools ---------------------------------- */

const str = (description: string) => ({ type: 'STRING', description });
const confirmed = { type: 'BOOLEAN', description: 'True only after the person clearly said yes to the details you read back.' };
const taskArg = str('The task: its reference like "DLG-12", or words from its title.');

/** What the assistant may do, as Gemini function declarations. Everything runs with the person's own permissions. */
export const VOICE_TOOLS = [
  {
    name: 'board_overview',
    description: "Today's board as this person sees it: what's open, in motion, executed and audited, plus overdue and blocked work. Use it before answering questions about the work.",
    parameters: { type: 'OBJECT', properties: { focus: { type: 'STRING', enum: ['everything', 'mine', 'overdue', 'blocked', 'to_audit'], description: 'What to list.' } } },
  },
  {
    name: 'find_tasks',
    description: 'Search tasks by words from the title, a person or a reference (today and earlier days).',
    parameters: { type: 'OBJECT', properties: { query: str('Words to search for.') }, required: ['query'] },
  },
  {
    name: 'create_task',
    description: 'Give out a new task. Read the details back and ask first; call with confirmed=true only after a yes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: str('Short task title, starting with a verb, e.g. "Edit the Sunday service video".'),
        assignee: str('Who it is for: their name as said, or "me".'),
        brief: str('What done looks like, if the person said more.'),
        size: { type: 'STRING', enum: [...TASK_SIZES], description: 'xs Quick (minutes: a call, a text), s Small (about an hour), m Medium (a few hours), l Large (about a day, e.g. editing a 1-hour video), xl Huge (several days).' },
        priority: { type: 'STRING', enum: [...TASK_PRIORITIES] },
        due: str('Deadline as ISO 8601 with the workspace time-zone offset, e.g. 2026-11-28T18:00:00+01:00.'),
        confirmed,
      },
      required: ['title', 'confirmed'],
    },
  },
  {
    name: 'change_task',
    description: 'Move a task along: start it, submit it (executed, with a note as proof), approve it (audit), send it back for changes, flag it blocked, or unblock it. Confirm first.',
    parameters: {
      type: 'OBJECT',
      properties: {
        task: taskArg,
        action: { type: 'STRING', enum: ['start', 'submit', 'approve', 'send_back', 'block', 'unblock'] },
        note: str('Proof note when submitting, what to change when sending back, or the reason when blocking.'),
        waiting_on: str('When blocking: the teammate it is waiting on, if any.'),
        confirmed,
      },
      required: ['task', 'action', 'confirmed'],
    },
  },
  {
    name: 'reassign_task',
    description: 'Hand an unfinished task to someone else. Confirm first.',
    parameters: { type: 'OBJECT', properties: { task: taskArg, to: str('The new person.'), note: str('Optional message for them.'), confirmed }, required: ['task', 'to', 'confirmed'] },
  },
  {
    name: 'recall_task',
    description: "Bring a task from an earlier day back onto today's board. Confirm first.",
    parameters: {
      type: 'OBJECT',
      properties: { task: taskArg, to: str('Give it to someone else (managers only).'), due: str('New deadline, ISO 8601 with offset.'), note: str('Optional message.'), confirmed },
      required: ['task', 'confirmed'],
    },
  },
  {
    name: 'message_task',
    description: 'Leave a message on a task (it notifies the people on it). Confirm first.',
    parameters: { type: 'OBJECT', properties: { task: taskArg, message: str('The message.'), confirmed }, required: ['task', 'message', 'confirmed'] },
  },
  {
    name: 'team_progress',
    description: "Owner only: how each person is doing for a day or the last week: points (finished tasks weighted by size), tasks finished of those they had, on time, approved first time, overdue now.",
    parameters: { type: 'OBJECT', properties: { day: str('"today", "yesterday", a date YYYY-MM-DD, or "week".') } },
  },
  {
    name: 'end_conversation',
    description: 'Close the conversation, only when the person clearly says they are done ("that\'s all", "goodbye", "stop listening"), after saying goodbye. Never because they went quiet.',
    parameters: { type: 'OBJECT', properties: {} },
  },
] as const;

type ToolName = (typeof VOICE_TOOLS)[number]['name'];
type Args = Record<string, unknown>;

/* ---------------------------------- Helpers ---------------------------------- */

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}
const fail = (error: string) => ({ ok: false, error });
/** How a name is said out loud: "FlagUpJesus" reads as "Flag Up Jesus", not one long word. */
export const spokenName = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2').trim();
/** The first name of whoever is talking, as it's said. */
const firstNameOf = (m: Member | undefined) => spokenName(m?.fullName.trim().split(/\s+/)[0] ?? '');
/** What the assistant is told the moment the line opens, so it answers first ("Hi Prince, what can I do?"). */
export function greetingFor(name: string, first: string) {
  return first
    ? `[${first} just said "Hey ${spokenName(name)}". Answer like a personal assistant who knows them: greet ${first} by name in a few words and ask what they need, for example "Hi ${first}, what can I do for you?"]`
    : `[Someone just said "Hey ${spokenName(name)}". Greet them in a few words and ask what they need.]`;
}
const ask = (question: string, options: string[]) => ({ ok: false, needsChoice: true, question, options });

export class VoiceService {
  private starts = new Map<string, number[]>();

  constructor(
    private deps: { config: AppConfig; store: Store; workspace: WorkspaceService; metrics: MetricsService; http: Http },
  ) {}

  get enabled() {
    return !!this.deps.config.gemini;
  }

  /* ------------------------------ Sessions ------------------------------ */

  async startSession(ctx: Ctx): Promise<VoiceSession> {
    const gemini = this.deps.config.gemini;
    if (!gemini) throw new HttpError(503, 'The voice assistant isn’t set up on this server yet (it needs GEMINI_API_KEY).', 'voice_not_configured');
    const org = await this.deps.store.getOrg(ctx.orgId);
    if (!org) throw notFound('Workspace not found');
    if (!org.settings.assistant?.enabled) throw forbidden('The voice assistant is turned off for this workspace. The owner can turn it on in Settings.');
    const recent = (this.starts.get(ctx.userId) ?? []).filter((t) => t > Date.now() - 3_600_000);
    if (recent.length >= SESSIONS_PER_HOUR) throw new HttpError(429, 'That’s a lot of conversations this hour. Try again a little later.', 'voice_rate_limited');
    this.starts.set(ctx.userId, [...recent, Date.now()]);

    const members = await this.deps.store.listMembers(ctx.orgId);
    const setup = this.setupFor(org, ctx, members, gemini.liveModel);
    const now = Date.now();
    const res = await this.deps.http(`${gemini.apiBase}/v1beta/auth_tokens`, {
      method: 'POST',
      headers: { 'x-goog-api-key': gemini.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + SESSION_MINUTES * 60_000).toISOString(),
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
        // Locks the whole setup into the pass: what the browser sends is ignored.
        bidiGenerateContentSetup: setup,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[voice] couldn't create a Live token (${res.status}): ${detail.slice(0, 500)}`);
      if (res.status === 402) throw new HttpError(402, 'The voice assistant’s Gemini credit has run out. The owner can top it up in Google AI Studio.', 'voice_out_of_credit');
      if (res.status === 429) throw new HttpError(429, 'The voice assistant is busy right now. Try again in a minute.', 'voice_busy');
      throw new HttpError(502, 'Couldn’t start a voice conversation just now. Try again in a moment.', 'voice_unavailable');
    }
    const token = ((await res.json()) as { name?: string }).name;
    if (!token) throw new HttpError(502, 'Couldn’t start a voice conversation just now. Try again in a moment.', 'voice_unavailable');
    const first = firstNameOf(members.find((m) => m.userId === ctx.userId));
    return {
      url: gemini.liveUrl,
      token,
      model: gemini.liveModel,
      assistantName: assistantNameOf(org),
      setup,
      maxSeconds: SESSION_MINUTES * 60 - 30,
      greeting: greetingFor(assistantNameOf(org), first),
    };
  }

  /** The Live setup: model, voice, the assistant's instructions (who it is, who it's talking to) and its tools. */
  setupFor(org: Organization, ctx: Ctx, members: Member[], model: string): Record<string, unknown> {
    const name = assistantNameOf(org);
    const me = members.find((m) => m.userId === ctx.userId);
    const tz = org.timezone || 'UTC';
    const now = new Date();
    const when = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(now);
    const offset = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value.replace('GMT', '') || '+00:00';
    const role = me?.role === 'owner' ? 'the owner' : me?.role === 'manager' ? 'a manager' : 'a team member';
    const team = members.map((m) => `${m.fullName} (${m.role === 'member' ? 'staff' : m.role})`).join('; ');
    const sizes = TASK_SIZES.map((z) => `${z} ${SIZE_META[z].label}: ${SIZE_META[z].hint}`).join('; ');
    const first = firstNameOf(me);
    const instructions = [
      `You are "${name}", the voice assistant inside Delegate, the task tracker of ${org.name}. People wake you by saying "Hey ${name}".`,
      spokenName(name) !== name ? `Say your own name as "${spokenName(name)}".` : '',
      `You're talking with ${me?.fullName ?? 'a teammate'}, ${role}. It is ${when} (${tz}, UTC${offset}).`,
      first
        ? `Be ${first}'s personal assistant, like Siri: warm, quick and personal. Call them "${first}" when you acknowledge a request or confirm something ("Okay ${first}, I heard you."), but not in every sentence.`
        : '',
      'Always answer out loud. Speak briefly: one or two short sentences at a time. Use first names. Never read out IDs other than task references like "DLG-12".',
      'A message in [square brackets] comes from Delegate, not from the person: do what it says and never read it out.',
      `You can look at the board, find tasks, give out tasks, move tasks along, reassign, recall earlier tasks to today and leave messages: only what ${me?.fullName.split(' ')[0] ?? 'they'} may do in Delegate. If a tool says no, explain simply.`,
      'Before changing anything, read the details back in one short sentence and ask "Shall I?". Call the tool with confirmed=true only after a clear yes. Never invent people, tasks or numbers: look them up with the tools.',
      `When giving out a task, judge its size: ${sizes}. If no deadline was given, suggest one from the size: Quick in 2 hours, Small in 4 hours, Medium today at 18:00 (tomorrow at 12:00 if that's under 3 hours away), Large tomorrow at 18:00, Huge in 3 days at 18:00. Pass deadlines as ISO 8601 with the offset ${offset}.`,
      me?.role === 'member' ? 'This person is staff: they can only give tasks to themselves.' : '',
      `People in this workspace: ${team}.`,
      'Stay in the conversation until the person clearly says they are done ("that\'s all", "goodbye", "you can go", "stop listening"): then say a short goodbye and call end_conversation. A pause, "okay" or "thank you" in the middle of work is not goodbye: just wait, or ask if there\'s anything else. Never end the conversation because it went quiet.',
    ]
      .filter(Boolean)
      .join('\n');
    return {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: org.settings.assistant?.voice ?? 'Kore' } } },
      },
      systemInstruction: { parts: [{ text: instructions }] },
      tools: [{ functionDeclarations: VOICE_TOOLS }],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    };
  }

  /* ------------------------------ Tools ------------------------------ */

  async runTool(ctx: Ctx, name: string, args: Args): Promise<Record<string, unknown>> {
    if (!VOICE_TOOLS.some((t) => t.name === name)) return fail(`Unknown action "${name}".`);
    try {
      return await this.tool(ctx, name as ToolName, args ?? {});
    } catch (error) {
      if (error instanceof HttpError) return fail(error.message);
      console.error('[voice] tool failed', name, error);
      return fail('That didn’t work, something went wrong on our side.');
    }
  }

  private async tool(ctx: Ctx, name: ToolName, a: Args): Promise<Record<string, unknown>> {
    const { workspace } = this.deps;
    const [members, org] = await Promise.all([this.deps.store.listMembers(ctx.orgId), this.deps.store.getOrg(ctx.orgId)]);
    const tz = org?.timezone || 'UTC';
    const s = (k: string) => (typeof a[k] === 'string' && (a[k] as string).trim() ? (a[k] as string).trim() : undefined);
    const yes = a.confirmed === true;
    const who = (id: string) => members.find((m) => m.userId === id)?.fullName ?? 'a former member';

    switch (name) {
      case 'board_overview': {
        const board = await workspace.listBoard(ctx);
        const focus = s('focus') ?? 'everything';
        const now = Date.now();
        const late = (t: Task) => !!t.dueAt && Date.parse(t.dueAt) < now && (t.status === 'open' || t.status === 'in_progress');
        let list = board.tasks;
        if (focus === 'mine') list = list.filter((t) => t.assigneeId === ctx.userId);
        if (focus === 'overdue') list = list.filter(late);
        if (focus === 'to_audit') list = list.filter((t) => t.status === 'done');
        if (focus === 'blocked') list = board.blocked;
        const count = (st: Task['status']) => board.tasks.filter((t) => t.status === st).length;
        return {
          ok: true,
          today: { open: count('open'), inMotion: count('in_progress'), executed: count('done'), audited: count('approved'), overdue: board.tasks.filter(late).length, blocked: board.blocked.length },
          unfinishedFromEarlierDays: board.earlier.unfinished,
          tasks: list.slice(0, 12).map((t) => this.brief(t, who, late(t))),
          more: Math.max(0, list.length - 12),
        };
      }
      case 'find_tasks': {
        const found = await this.search(ctx, s('query') ?? '');
        return { ok: true, tasks: found.slice(0, 8).map((t) => this.brief(t, who)) };
      }
      case 'create_task': {
        const title = s('title');
        if (!title || title.length < 3) return fail('I need a short title for the task.');
        const person = this.person(members, s('assignee') ?? 'me', ctx.userId);
        if ('choose' in person) return person.choose;
        const size = TASK_SIZES.includes(s('size') as TaskSize) ? (s('size') as TaskSize) : undefined;
        const priority = TASK_PRIORITIES.includes(s('priority') as TaskPriority) ? (s('priority') as TaskPriority) : undefined;
        const due = this.when(s('due'));
        if (due === false) return fail('Give the deadline as an ISO 8601 date and time with the time-zone offset.');
        const summary = `“${title}” for ${person.member.fullName}${size ? `, ${SIZE_META[size].label}` : ''}${due ? `, due ${this.say(due, tz)}` : ''}`;
        if (!yes) return { ok: false, needsConfirmation: true, readBack: `Give out ${summary}?` };
        const task = await workspace.createTask(ctx, { title, description: s('brief') ?? '', assigneeId: person.member.userId, size: size ?? null, ...(priority ? { priority } : {}), dueAt: due ?? null });
        return { ok: true, done: `Created ${taskRef(task.seq)} ${summary}.`, task: this.brief(task, who) };
      }
      case 'change_task': {
        const found = await this.task(ctx, s('task'));
        if ('choose' in found) return found.choose;
        const t = found.task;
        const verb = s('action');
        const actions: Record<string, TransitionAction> = { start: 'start', submit: 'submit', approve: 'approve', send_back: 'request_changes', block: 'block', unblock: 'unblock' };
        const action = verb ? actions[verb] : undefined;
        if (!action) return fail('Say whether to start, submit, approve, send back, block or unblock it.');
        const note = s('note');
        if ((action === 'submit' || action === 'request_changes' || action === 'block') && !note) {
          return fail(action === 'submit' ? 'I need a short note of what was done, as proof.' : action === 'block' ? 'What is it blocked on?' : 'What should be changed?');
        }
        let waitingOnId: string | null = null;
        if (action === 'block' && s('waiting_on')) {
          const p = this.person(members, s('waiting_on')!, ctx.userId);
          if ('choose' in p) return p.choose;
          waitingOnId = p.member.userId;
        }
        const label = { start: 'Start', submit: 'Submit', approve: 'Approve', request_changes: 'Send back', block: 'Flag as blocked', unblock: 'Unblock' }[action as string] ?? action;
        const summary = `${label} ${taskRef(t.seq)} “${t.title}”`;
        if (!yes) return { ok: false, needsConfirmation: true, readBack: `${summary}?` };
        await workspace.transition(ctx, t.id, action, {
          ...(action === 'submit' ? { proofs: [{ kind: 'note', note: note! }] } : {}),
          ...(action === 'request_changes' ? { comment: note } : {}),
          ...(action === 'block' ? { reason: note, waitingOnId } : {}),
        });
        return { ok: true, done: `${summary}: done.` };
      }
      case 'reassign_task': {
        const found = await this.task(ctx, s('task'));
        if ('choose' in found) return found.choose;
        const p = this.person(members, s('to') ?? '', ctx.userId);
        if ('choose' in p) return p.choose;
        const summary = `${taskRef(found.task.seq)} “${found.task.title}” to ${p.member.fullName}`;
        if (!yes) return { ok: false, needsConfirmation: true, readBack: `Reassign ${summary}?` };
        await workspace.reassign(ctx, found.task.id, { assigneeId: p.member.userId, ...(s('note') ? { note: s('note')! } : {}) });
        return { ok: true, done: `Reassigned ${summary}.` };
      }
      case 'recall_task': {
        const found = await this.task(ctx, s('task'));
        if ('choose' in found) return found.choose;
        let assigneeId: string | undefined;
        if (s('to')) {
          const p = this.person(members, s('to')!, ctx.userId);
          if ('choose' in p) return p.choose;
          assigneeId = p.member.userId;
        }
        const due = this.when(s('due'));
        if (due === false) return fail('Give the deadline as an ISO 8601 date and time with the time-zone offset.');
        const summary = `${taskRef(found.task.seq)} “${found.task.title}” to today${assigneeId ? ` for ${who(assigneeId)}` : ''}${due ? `, due ${this.say(due, tz)}` : ''}`;
        if (!yes) return { ok: false, needsConfirmation: true, readBack: `Recall ${summary}?` };
        const r = await workspace.recall(ctx, found.task.id, { ...(assigneeId ? { assigneeId } : {}), ...(due ? { dueAt: due } : {}), ...(s('note') ? { note: s('note')! } : {}) });
        return { ok: true, done: `Recalled ${summary} as ${taskRef(r.task.seq)}.` };
      }
      case 'message_task': {
        const found = await this.task(ctx, s('task'));
        if ('choose' in found) return found.choose;
        const message = s('message');
        if (!message) return fail('What should the message say?');
        if (!yes) return { ok: false, needsConfirmation: true, readBack: `Post on ${taskRef(found.task.seq)}: “${message}”?` };
        await workspace.comment(ctx, found.task.id, message);
        return { ok: true, done: `Posted on ${taskRef(found.task.seq)}.` };
      }
      case 'team_progress': {
        if (ctx.role !== 'owner') return fail('Only the workspace owner can hear how each person is doing.');
        const key = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
        const asked = s('day') ?? 'today';
        const day = asked === 'week' ? undefined : asked === 'today' ? key(new Date()) : asked === 'yesterday' ? key(new Date(Date.now() - 86_400_000)) : /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : key(new Date());
        const v = await this.deps.metrics.velocity(ctx.orgId, 7, ctx, { day, maxDays: 30 });
        return {
          ok: true,
          period: day ?? 'the last 7 days',
          team: { finished: v.team.completed, of: v.team.assigned, points: v.team.points, onTime: v.team.onTimeRate, overdueNow: v.team.overdueNow, blockedNow: v.team.blockedNow, awaitingAudit: v.team.awaitingAudit },
          people: v.rows
            .filter((r) => r.completed > 0 || r.assigned > 0)
            .map((r) => ({ name: r.fullName, points: r.points, finished: r.completed, of: r.assigned, onTime: r.onTimeRate, approvedFirstTime: r.firstTimeRate, openNow: r.openNow, overdueNow: r.overdueNow })),
          nothingFrom: v.rows.filter((r) => r.completed === 0 && r.userId !== ctx.userId).map((r) => r.fullName),
        };
      }
      case 'end_conversation':
        return { ok: true };
    }
  }

  /** A task as the assistant describes it. */
  private brief(t: Task, who: (id: string) => string, late = false) {
    return {
      ref: taskRef(t.seq),
      title: t.title,
      assignee: who(t.assigneeId),
      status: { open: 'open', in_progress: 'in motion', blocked: 'blocked', done: 'executed, waiting for audit', approved: 'audited' }[t.status],
      size: SIZE_META[t.size ?? 'm'].label,
      due: t.dueAt,
      ...(late ? { overdue: true } : {}),
      ...(t.status === 'blocked' ? { blockedReason: t.blockedReason } : {}),
    };
  }

  /** "me", a first name, a full name or a near miss of one. Asks when it's ambiguous. */
  private person(members: Member[], said: string, meId: string): { member: Member } | { choose: Record<string, unknown> } {
    const q = said.trim().toLowerCase();
    const me = members.find((m) => m.userId === meId);
    if (me && (!q || ['me', 'myself', 'i', 'mine'].includes(q))) return { member: me };
    const scored = members
      .map((m) => {
        const full = m.fullName.toLowerCase();
        const first = full.split(/\s+/)[0] ?? full;
        const score = full === q || first === q ? 1 : full.startsWith(q) || first.startsWith(q) ? 0.92 : Math.max(similarity(q, full), similarity(q, first), ...full.split(/\s+/).map((w) => similarity(q, w)));
        return { m, score };
      })
      .sort((x, y) => y.score - x.score);
    const best = scored[0];
    if (!best || best.score < 0.6) return { choose: fail(`I couldn’t find “${said}” in this workspace. People here: ${members.map((m) => m.fullName).join(', ')}.`) };
    const close = scored.filter((x) => x.score >= best.score - 0.05 && x.score >= 0.6);
    if (close.length > 1 && best.score < 1) return { choose: ask(`Which ${said}?`, close.map((x) => x.m.fullName)) };
    return { member: best.m };
  }

  /** A task by reference ("DLG-12") or by words from its title, among those this person can see. */
  private async task(ctx: Ctx, said: string | undefined): Promise<{ task: Task } | { choose: Record<string, unknown> }> {
    if (!said) return { choose: fail('Which task? Say its reference or a few words of its title.') };
    const ref = said.match(/(?:dlg|d\s*l\s*g)[\s-]*(\d+)/i) ?? said.match(/^\s*#?(\d+)\s*$/);
    if (ref) {
      const t = await this.deps.workspace.findByRef(ctx.orgId, Number(ref[1]));
      if (t) return { task: await this.deps.workspace.getTaskForCtx(ctx, t.id) };
      return { choose: fail(`I couldn’t find DLG-${ref[1]}.`) };
    }
    const found = await this.search(ctx, said);
    if (!found.length) return { choose: fail(`I couldn’t find a task matching “${said}”.`) };
    const top = found[0]!;
    if (found.length > 1 && found[1]!.title.toLowerCase() !== top.title.toLowerCase() && this.score(found[1]!, said) >= this.score(top, said) - 0.1) {
      return { choose: ask('Which task do you mean?', found.slice(0, 3).map((t) => `${taskRef(t.seq)} ${t.title} (${t.status === 'done' ? 'executed' : t.status.replace('_', ' ')})`)) };
    }
    return { task: top };
  }

  private score(t: Task, q: string) {
    const want = words(q);
    const have = new Set(words(t.title));
    if (!want.length) return 0;
    const hits = want.filter((w) => have.has(w) || [...have].some((h) => h.length > 3 && (h.startsWith(w) || similarity(w, h) >= 0.8))).length;
    return hits / want.length;
  }

  /** Today's and live tasks first, then earlier ones, best match first. */
  private async search(ctx: Ctx, q: string): Promise<Task[]> {
    const board = await this.deps.workspace.listBoard(ctx);
    const earlier = (await this.deps.workspace.history(ctx, {}, 1, 300)).rows.map((r) => r.task);
    const seen = new Set<string>();
    const all = [...board.tasks, ...board.blocked, ...earlier].filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
    return all
      .map((t, i) => ({ t, s: this.score(t, q) - i * 0.0001 }))
      .filter((x) => x.s >= 0.5)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.t);
  }

  /** An ISO date-time from the model: undefined when absent, false when unusable. */
  private when(v: string | undefined): string | undefined | false {
    if (!v) return undefined;
    const at = Date.parse(v);
    return Number.isFinite(at) ? new Date(at).toISOString() : false;
  }

  /** A deadline as people say it, in the workspace's time zone: "Sat 29 Nov, 18:00". */
  private say(iso: string, tz: string) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  }
}
