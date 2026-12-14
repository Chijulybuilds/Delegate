/**
 * @delegate/shared — the domain contract shared by the API and the web app.
 *
 * The task lifecycle is the heart of the product:
 *
 *   open (Red) ──start──▶ in_progress (Amber) ──submit + proof──▶ done (Green) ──audit──▶ approved (Blue ✓)
 *        │                     ▲   │                                   │
 *        └──flag──▶ blocked ───┘   └──flag──▶ blocked                  └──request changes──▶ in_progress
 */

export const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'done', 'approved'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/**
 * How big a task is. It keeps Insights fair: a quick call and a day of video editing aren't judged
 * by the same clock. `points` is what finishing it earns on the leaderboard (each size up is worth
 * double); `effortHours` is the work it typically takes; `fairHours` is a reasonable turnaround when
 * no deadline was set; `suggestHours` is the deadline the task form proposes for it.
 */
export const TASK_SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;
export type TaskSize = (typeof TASK_SIZES)[number];
export const SIZE_META: Record<TaskSize, { label: string; hint: string; points: number; effortHours: number; fairHours: number; suggestHours: number }> = {
  xs: { label: 'Quick', hint: 'Minutes: a call, a text, a quick reply', points: 1, effortHours: 0.25, fairHours: 4, suggestHours: 2 },
  s: { label: 'Small', hint: 'About an hour', points: 2, effortHours: 1, fairHours: 8, suggestHours: 4 },
  m: { label: 'Medium', hint: 'A few hours', points: 4, effortHours: 3, fairHours: 24, suggestHours: 8 },
  l: { label: 'Large', hint: 'About a day of work, like editing a 1-hour video', points: 8, effortHours: 6, fairHours: 48, suggestHours: 30 },
  xl: { label: 'Huge', hint: 'Several days of work', points: 16, effortHours: 16, fairHours: 120, suggestHours: 72 },
};

/*
 * Estimating a size from the words, for tasks nobody sized (older ones, or tasks from Slack,
 * WhatsApp or playbooks). The leading verb says most ("call…", "send…" are quick; "edit…",
 * "design…" take a day); some nouns raise it ("video", "website"). Unknown wording counts as
 * Medium. The task form uses this to pre-pick a size, and the AI estimate (when it's set up)
 * refines it for older tasks.
 */
const VERB_SIZE: Array<[TaskSize, RegExp]> = [
  ['xs', /^(call|phone|ring|text|sms|message|whatsapp|dm|reply( to)?|respond( to)?|ping|remind|notify|tell|ask|confirm|send|inform|greet|thank)\b/],
  ['s', /^(email|e-mail|mail|upload|share|post|forward|book|order|print|buy|purchase|pay|schedule|collate|list|copy|download|submit|sign|renew|register|fill( in| out)?|pick up|drop off|reserve|collect)\b/],
  ['xl', /^(build|develop|launch|migrate|implement|integrate|rebuild|redesign|overhaul|set up (a|the|our) (new )?(website|app|system|platform))\b/],
  ['l', /^(edit|record|shoot|film|produce|design|draft|analy[sz]e|research|reconcile|plan|train|storyboard|translate|transcribe|animate|compose|choreograph|rehearse|paint|write (a |the )?(report|proposal|article|script|plan|book|chapter|curriculum))\b/],
  ['m', /^(review|update|fix|set ?up|configure|clean( up)?|compile|negotiate|coordinate|organi[sz]e|check|count|follow( |-)?up|interview|visit|deliver|create|do|prepare|write|meet|arrange|test|qa|audit|resolve|finali[sz]e|clip|make|cook|decorate|install|repair|move|sort)\b/],
];
const HEAVY_NOUNS: Array<[TaskSize, RegExp]> = [
  ['xl', /\b(website|web ?site|mobile app|platform|documentary|curriculum|guidelines|campaign strategy|whole (?:system|building))\b/],
  ['l', /\b(video|film|footage|1[- ]?(?:hour|hr)|full[- ]day|report|proposal|presentation|deck|storyboard|album|brochure|magazine|research)\b/],
  ['m', /\b(flyer|poster|banner|graphic|artwork|slides|article|newsletter|meeting|tickets|inventory|spreadsheet)\b/],
];
const SIZE_RANK: Record<TaskSize, number> = { xs: 0, s: 1, m: 2, l: 3, xl: 4 };

export function estimateSize(title: string, description = ''): TaskSize {
  const head = title.trim().toLowerCase().replace(/^(please|pls|kindly|help me|go and|go to|quickly)\s+/, '');
  const text = `${head} ${description.toLowerCase()}`;
  const verb = VERB_SIZE.find(([, re]) => re.test(head))?.[0] ?? null;
  const noun = HEAVY_NOUNS.find(([, re]) => re.test(text))?.[0] ?? null;
  // Quick verbs keep quick tasks quick ("send the video link" is still a quick send) — at most Small.
  if (verb === 'xs' || verb === 's') return noun && SIZE_RANK[noun] >= SIZE_RANK.l && verb === 's' ? 's' : verb;
  if (verb && noun) return SIZE_RANK[noun] > SIZE_RANK[verb] ? noun : verb;
  return verb ?? noun ?? 'm';
}

/** A task's size: the one set on it, or else estimated from its words. */
export const sizeOf = (task: { size?: TaskSize | null; title?: string; description?: string }): TaskSize =>
  task.size ?? (task.title ? estimateSize(task.title, task.description) : 'm');

export const MEMBER_ROLES = ['owner', 'manager', 'member'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const PROOF_KINDS = ['link', 'note', 'file'] as const;
export type ProofKind = (typeof PROOF_KINDS)[number];

export type AiVerdict = 'pass' | 'review' | 'fail';

/** Board lanes. `blocked` shares the amber lane with `in_progress`. */
export const LANES = [
  { id: 'open', label: 'Open', statuses: ['open'] },
  // Blocked tasks sit outside the lanes, on History → Blocked, until they're unblocked or recalled.
  { id: 'active', label: 'In motion', statuses: ['in_progress'] },
  { id: 'done', label: 'Executed', statuses: ['done'] },
  { id: 'approved', label: 'Audited', statuses: ['approved'] },
] as const satisfies ReadonlyArray<{ id: string; label: string; statuses: readonly TaskStatus[] }>;

export const STATUS_META: Record<
  TaskStatus,
  { label: string; tone: 'red' | 'amber' | 'green' | 'blue'; hex: string; description: string }
> = {
  open: { label: 'Open', tone: 'red', hex: '#E5484D', description: 'Assigned and waiting to start' },
  in_progress: { label: 'In progress', tone: 'amber', hex: '#E8A317', description: 'Being executed right now' },
  blocked: { label: 'Blocked', tone: 'amber', hex: '#E8A317', description: 'Stalled on a dependency' },
  done: { label: 'Executed', tone: 'green', hex: '#2F9E6A', description: 'Proof submitted, awaiting audit' },
  approved: { label: 'Audited', tone: 'blue', hex: '#2B7FFF', description: 'Reviewed and closed by management' },
};

export type TransitionAction = 'start' | 'block' | 'unblock' | 'submit' | 'approve' | 'request_changes';

export interface TransitionRule {
  action: TransitionAction;
  from: readonly TaskStatus[];
  to: TaskStatus;
  /** Who may perform it. `assignee` = the person the task is assigned to. */
  actors: ReadonlyArray<'assignee' | 'manager'>;
  label: string;
}

export const TRANSITIONS: Record<TransitionAction, TransitionRule> = {
  start: { action: 'start', from: ['open'], to: 'in_progress', actors: ['assignee', 'manager'], label: 'Start' },
  block: {
    action: 'block',
    from: ['open', 'in_progress'],
    to: 'blocked',
    actors: ['assignee', 'manager'],
    label: 'Flag blocker',
  },
  unblock: { action: 'unblock', from: ['blocked'], to: 'in_progress', actors: ['assignee', 'manager'], label: 'Unblock' },
  submit: {
    action: 'submit',
    from: ['in_progress'],
    to: 'done',
    actors: ['assignee'],
    label: 'Submit proof',
  },
  approve: { action: 'approve', from: ['done'], to: 'approved', actors: ['manager'], label: 'Approve' },
  request_changes: {
    action: 'request_changes',
    from: ['done'],
    to: 'in_progress',
    actors: ['manager'],
    label: 'Request changes',
  },
};

export function isManagerRole(role: MemberRole | null | undefined): boolean {
  return role === 'owner' || role === 'manager';
}

/**
 * Recall: bring a task from an earlier day back onto today's board (as a new task, linked to the
 * original, which stays as it was). The owner can recall any earlier task, whatever happened to it;
 * managers the ones they can see (handed out by them); staff their own unfinished ones.
 */
export function canRecall(
  viewer: { userId: string; role: MemberRole },
  task: { assigneeId: string; createdById: string; waitingOnId: string | null; status: TaskStatus; createdAt: string; recalledToId?: string | null },
  todayStart: string,
): boolean {
  if (task.createdAt >= todayStart || task.recalledToId) return false;
  if (viewer.role === 'owner') return true;
  if (viewer.role === 'manager') return canSeeTask(viewer, task);
  return task.assigneeId === viewer.userId && (task.status === 'open' || task.status === 'in_progress' || task.status === 'blocked');
}

/**
 * Reassign: hand a task that isn't finished yet to someone else. It stays on its day (unlike Recall,
 * which brings a copy to today). Executed work waits for its audit and audited work is sealed, so
 * those don't change hands; a task already recalled lives on as its copy. The owner can reassign any
 * task; a manager the ones they handed out.
 */
export function canReassign(
  viewer: { userId: string; role: MemberRole },
  task: { assigneeId: string; createdById: string; waitingOnId: string | null; status: TaskStatus; recalledToId?: string | null },
): boolean {
  if (!isManagerRole(viewer.role) || task.recalledToId) return false;
  if (task.status !== 'open' && task.status !== 'in_progress' && task.status !== 'blocked') return false;
  return viewer.role === 'owner' || task.createdById === viewer.userId;
}

/** The workspace as a member sees it: only the owner gets the invite code (only they bring people in). */
export function orgForRole<T extends { inviteCode: string }>(org: T, role: MemberRole | null | undefined): T {
  return role === 'owner' ? org : { ...org, inviteCode: '' };
}

/**
 * Who can see a task. The owner sees everything. Everyone else sees only work that involves them:
 * tasks assigned to them, tasks they handed out, and a task that's blocked waiting on them.
 * Enforced by the API and, for direct database reads, by Supabase row-level security.
 */
export function canSeeTask(viewer: { userId: string; role: MemberRole }, task: { assigneeId: string; createdById: string; waitingOnId: string | null }): boolean {
  return viewer.role === 'owner' || task.assigneeId === viewer.userId || task.createdById === viewer.userId || task.waitingOnId === viewer.userId;
}

/**
 * A recalled task lives on as its copy on a later day. Unless it had already been audited (that
 * record stands), the original is settled: it leaves History, stops escalating and takes no actions.
 */
export function isSettledByRecall(task: { status: TaskStatus; recalledToId?: string | null }): boolean {
  return !!task.recalledToId && task.status !== 'approved';
}

/**
 * Is this task on Today's board? Today shows the tasks given out today, executed work still
 * waiting for its audit (whatever day it came from), and work audited today: it moves on to
 * History, on its own day, once today is over. Everything else from earlier days is on History.
 */
export function isOnToday(task: { createdAt: string; status: TaskStatus; approvedAt: string | null; recalledToId?: string | null }, todayStart: string): boolean {
  if (task.createdAt >= todayStart) return true;
  if (task.recalledToId) return false;
  return task.status === 'done' || (task.status === 'approved' && !!task.approvedAt && task.approvedAt >= todayStart);
}

/** Which actions can this viewer take on this task right now? Mirrors the API's enforcement. */
export function availableActions(
  task: Pick<Task, 'status' | 'assigneeId'> & { recalledToId?: string | null },
  viewer: { userId: string; role: MemberRole },
): TransitionAction[] {
  if (isSettledByRecall(task)) return [];
  const isAssignee = task.assigneeId === viewer.userId;
  const isManager = isManagerRole(viewer.role);
  return (Object.values(TRANSITIONS) as TransitionRule[])
    .filter((rule) => rule.from.includes(task.status))
    .filter(
      (rule) => (rule.actors.includes('assignee') && isAssignee) || (rule.actors.includes('manager') && isManager),
    )
    .filter((rule) => {
      // Four-eyes rule: a manager cannot audit their own work unless they own the workspace.
      if (rule.action === 'approve' && isAssignee && viewer.role !== 'owner') return false;
      return true;
    })
    .map((rule) => rule.action);
}

/* ------------------------------------------------------------------ */
/* Entities (API response shapes, camelCase)                            */
/* ------------------------------------------------------------------ */

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  /** E.164 phone, set once verified over WhatsApp. */
  phone: string | null;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  inviteCode: string;
  plan: 'starter' | 'team' | 'enterprise';
  status: 'active' | 'suspended';
  timezone: string;
  settings: OrgSettings;
  createdAt: string;
}

export interface WorkspaceRequest {
  id: string;
  userId: string;
  name: string;
  timezone: string;
  assistantName: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt: string | null;
  reviewerNote: string | null;
}

export interface AdminWorkspaceRequest extends WorkspaceRequest {
  fullName: string;
  email: string;
}

export interface Department {
  id: string;
  orgId: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface Member {
  userId: string;
  orgId: string;
  role: MemberRole;
  departmentId: string | null;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  joinedAt: string;
}

export const TASK_SOURCES = ['app', 'slack', 'teams', 'whatsapp', 'playbook', 'github'] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];

/** Human reference used everywhere outside the app: PR titles, WhatsApp, Slack. */
export const TASK_REF_PREFIX = 'DLG';
export const taskRef = (seq: number) => `${TASK_REF_PREFIX}-${seq}`;
/** Matches DLG-123 (case-insensitive) and captures the number. */
export const TASK_REF_PATTERN = /\bDLG-(\d{1,7})\b/gi;

export interface Task {
  id: string;
  orgId: string;
  /** Per-workspace sequence number → DLG-<seq>. */
  seq: number;
  source: TaskSource;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** How big it is (null = not set, counts as Medium). */
  size?: TaskSize | null;
  assigneeId: string;
  createdById: string;
  departmentId: string | null;
  dueAt: string | null;
  blockedReason: string | null;
  /** The teammate this task is waiting on (Blocker Ping target). */
  waitingOnId: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedById: string | null;
  /** Recall: this task was brought back to its day from an earlier task… */
  recalledFromId?: string | null;
  /** …or this earlier task was brought back to a later day as another task. */
  recalledToId?: string | null;
  /** When the current blocker was flagged (drives the escalation ladder). */
  blockedAt: string | null;
  /** 0 = none, 1 = managers alerted, 2 = owner alerted. Resets when the task moves. */
  escalationLevel: number;
  overdueAlertedAt: string | null;
  playbookId: string | null;
  createdAt: string;
  updatedAt: string;
}

export const PROOF_SOURCES = ['manual', 'github', 'gdrive', 'whatsapp'] as const;
export type ProofSource = (typeof PROOF_SOURCES)[number];

export interface TaskProof {
  id: string;
  taskId: string;
  orgId: string;
  authorId: string;
  kind: ProofKind;
  url: string | null;
  note: string | null;
  fileName: string | null;
  /** Storage path for `file` proofs. Download through the API, never directly. */
  filePath: string | null;
  aiVerdict: AiVerdict | null;
  aiReason: string | null;
  /** Where the proof came from; `verified` = checked against the source system, not just pasted. */
  source: ProofSource;
  verified: boolean;
  createdAt: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  orgId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export type EventType =
  | 'task.created'
  | 'task.updated'
  | 'task.started'
  | 'task.blocked'
  | 'task.unblocked'
  | 'task.submitted'
  | 'task.approved'
  | 'task.changes_requested'
  | 'task.commented'
  | 'task.escalated'
  | 'task.proof_attached'
  | 'task.recalled'
  | 'task.deleted'
  | 'member.joined'
  | 'member.role_changed'
  | 'member.left'
  | 'org.created'
  | 'billing.updated'
  | 'integration.connected'
  | 'integration.disconnected'
  | 'playbook.ran';

export interface LedgerEvent {
  id: string;
  orgId: string;
  taskId: string | null;
  actorId: string | null;
  type: EventType;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* API payloads                                                          */
/* ------------------------------------------------------------------ */

export interface AppConfig {
  authMode: 'supabase' | 'demo';
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  aiVerification: boolean;
  version: string;
  /** `enabled` false = the beta: no plans, no payments, everything included. */
  billing: { enabled: boolean; stripe: boolean; paystack: boolean; demoCheckout: boolean };
  integrations: {
    slack: boolean;
    whatsapp: { enabled: boolean; businessNumber: string | null; simulator: boolean };
    googleDrive: { clientId: string; apiKey: string; appId: string } | null;
  };
  storage: 'api' | 'supabase';
  /** Digits in the email sign-up code (Supabase "Email OTP Length"). */
  emailOtpLength: number;
  /** The voice assistant is set up on the server (a Gemini API key is configured). */
  voiceAssistant: boolean;
  /** Set when the server is running but its database isn't ready (e.g. a migration hasn't been run). */
  setupIssue: string | null;
}

export interface MeResponse {
  profile: Profile;
  membership: { org: Organization; role: MemberRole; departmentId: string | null } | null;
  memberships?: Array<{ org: Organization; role: MemberRole; departmentId: string | null }>;
}

export interface TaskDetail {
  task: Task;
  proofs: TaskProof[];
  comments: TaskComment[];
  events: LedgerEvent[];
}

/** Weighted scheduling: how big a new task is and a fair deadline for whoever gets it. */
export interface TaskPlan {
  size: TaskSize;
  /** One line a manager reads under the size ("Editing a 1-hour video is about a day of work."). */
  sizeReason: string;
  /** 'ai' when Claude weighed it; 'rules' for the built-in word rules. */
  method: 'ai' | 'rules';
  dueAt: string;
  /** Why that deadline: the size, and the work already waiting on the person. */
  dueReason: string;
  openTasks: number;
  hoursAhead: number;
  extraDays: number;
}

/** Where a period's tasks are now, by the board's lanes (blocked ones wait off the board). */
export interface WorkStages {
  notStarted: number;
  inMotion: number;
  blocked: number;
  executed: number;
  audited: number;
}

/** A task that needs the owner's attention (Insights → On time & attention). */
export interface AttentionTask {
  id: string;
  seq: number;
  title: string;
  assigneeId: string;
  dueAt: string | null;
  submittedAt: string | null;
  waitingOnId: string | null;
  blockedReason: string | null;
}

/**
 * One person on the Insights leaderboard, for the period in view. Every number is their own (none
 * is relative to anyone else), so it reads the same whoever else is on the team.
 */
export interface VelocityRow {
  userId: string;
  fullName: string;
  avatarUrl: string | null;
  /** Tasks they had to do in this period: given to them, due, or still overdue (not counting blocked ones). */
  assigned: number;
  /** Of those, how many they finished (submitted with proof) in this period. */
  completed: number;
  approved: number;
  /** Points earned: each finished task by its size (Quick 1, Small 2, Medium 4, Large 8, Huge 16), half when late or sent back. Ranks the board. */
  points: number;
  /** Average hours from being given the task to executing it, not counting time blocked on someone else. */
  avgHoursToGreen: number | null;
  /** Of their tasks whose deadline came in this period (or were finished in it), how many were done by the deadline. Unfinished and overdue counts as late. */
  onTime: number;
  /** Finished, but after the deadline. */
  lateDone: number;
  /** Not finished, and past the deadline. */
  lateOpen: number;
  onTimeOf: number;
  onTimeRate: number | null;
  /** Share approved at the first audit, without changes requested (of the audited ones). */
  firstTimeRate: number | null;
  /** Finished tasks that have been checked (audited)… */
  checked: number;
  /** …and of those, how many were approved without being sent back. */
  firstTime: number;
  /** How many tasks of each size they finished. */
  sizeMix: Record<TaskSize, number>;
  /** The points those tasks earned, by size. */
  sizePoints: Record<TaskSize, number>;
  /** Where their tasks from this period are now. */
  stages: WorkStages;
  /** Not finished yet, right now: open or in motion. */
  openNow: number;
  /** Of those, past their deadline. */
  overdueNow: number;
  blockedNow: number;
}

export interface VelocityResponse {
  /** 'team': the owner's view of everyone. 'me': a team member's view of their own work only. */
  scope: 'team' | 'me';
  windowDays: number;
  /** The one day in view (YYYY-MM-DD, workspace time), or null for the whole window. */
  day: string | null;
  /** Only tasks of this size, or null for every size. */
  size: TaskSize | null;
  timezone: string;
  /** Finished tasks in view whose size was estimated from their words (nobody set one). */
  estimated: number;
  /** The earliest day that can be picked (the plan keeps this much history). */
  firstDay: string;
  /** Days (since `firstDay`) with work finished, for marking the calendar. */
  activeDays: string[];
  team: {
    assigned: number;
    completed: number;
    points: number;
    avgHoursToGreen: number | null;
    onTimeRate: number | null;
    firstTimeRate: number | null;
    openNow: number;
    overdueNow: number;
    blockedNow: number;
    awaitingAudit: number;
    stages: WorkStages;
  };
  rows: VelocityRow[];
  /** The period just before this one, as long as it, to compare with. */
  previous: { completed: number; assigned: number; points: number; onTimeRate: number | null };
  /** Right now, whatever the period: overdue, blocked, and waiting for the audit (oldest first). */
  attention: { overdue: AttentionTask[]; blocked: AttentionTask[]; toAudit: AttentionTask[] };
  /** Finished per day (workspace time), oldest first, with the points earned. */
  daily: Array<{ date: string; completed: number; points: number }>;
}

/** Beta feedback someone sent from the app (Feedback in the sidebar). */
export const FEEDBACK_KINDS = ['idea', 'problem', 'praise', 'other'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export interface Feedback {
  id: string;
  orgId: string | null;
  userId: string | null;
  role: string | null;
  kind: FeedbackKind;
  /** 1–5: how they'd rate Delegate so far (optional). */
  rating: number | null;
  message: string;
  /** Where in the app they were when they sent it. */
  page: string | null;
  userAgent: string | null;
  createdAt: string;
}

/** The admin console's view of a piece of feedback: who sent it, and from which workspace. */
export interface AdminFeedbackRow extends Feedback {
  fullName: string | null;
  email: string | null;
  orgName: string | null;
}

export interface StandupBrief {
  orgName: string;
  date: string;
  generatedAt: string;
  completedYesterday: Array<{ task: Task; assignee: string }>;
  newToday: Array<{ task: Task; assignee: string }>;
  blockers: Array<{ task: Task; assignee: string; waitingOn: string | null }>;
  overdue: Array<{ task: Task; assignee: string }>;
  awaitingAudit: Array<{ task: Task; assignee: string }>;
}

export interface AdminOverview {
  totals: {
    organizations: number;
    users: number;
    tasks: number;
    events24h: number;
    suspendedOrgs: number;
  };
  byStatus: Record<TaskStatus, number>;
  signupsDaily: Array<{ date: string; count: number }>;
}

export interface AdminOrgRow extends Organization {
  members: number;
  tasks: number;
  lastActivityAt: string | null;
  billingStatus: SubscriptionStatus;
  billingProvider: BillingProvider | null;
  seats: number;
}

export interface AdminUserRow extends Profile {
  orgName: string | null;
  role: MemberRole | null;
}

/** Hours between two ISO timestamps, or null. */
export function hoursBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return ms >= 0 ? ms / 3_600_000 : null;
}

/* ------------------------------------------------------------------ */
/* Workspace settings                                                   */
/* ------------------------------------------------------------------ */

export interface OrgSettings {
  escalation: {
    enabled: boolean;
    /** Blocked longer than this → managers are alerted. */
    blockedManagerHours: number;
    /** Blocked longer than this → the owner is alerted. */
    blockedOwnerHours: number;
    /** Overdue longer than this → assignee + managers are alerted. */
    overdueHours: number;
  };
  digest: {
    enabled: boolean;
    /** Local hour (workspace time zone) for the morning brief. */
    hour: number;
  };
  /** Local date (YYYY-MM-DD) the last morning brief went out — keeps the digest once-a-day. */
  lastDigestOn: string | null;
  /** The voice assistant: what people call it ("Hey …") and how it sounds. */
  assistant: {
    enabled: boolean;
    /** Empty = the workspace's name. */
    name: string;
    voice: AssistantVoice;
  };
}

/** Gemini Live's prebuilt voices offered for the assistant (name and character). */
export const ASSISTANT_VOICES = [
  ['Kore', 'Firm'],
  ['Puck', 'Upbeat'],
  ['Charon', 'Informative'],
  ['Aoede', 'Breezy'],
  ['Zephyr', 'Bright'],
  ['Orus', 'Firm, deeper'],
  ['Leda', 'Youthful'],
  ['Fenrir', 'Excitable'],
] as const;
export type AssistantVoice = (typeof ASSISTANT_VOICES)[number][0];

export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  escalation: { enabled: true, blockedManagerHours: 4, blockedOwnerHours: 24, overdueHours: 2 },
  digest: { enabled: true, hour: 8 },
  lastDigestOn: null,
  assistant: { enabled: true, name: '', voice: 'Kore' },
};

export function withDefaultSettings(settings: Partial<OrgSettings> | null | undefined): OrgSettings {
  return {
    escalation: { ...DEFAULT_ORG_SETTINGS.escalation, ...(settings?.escalation ?? {}) },
    digest: { ...DEFAULT_ORG_SETTINGS.digest, ...(settings?.digest ?? {}) },
    lastDigestOn: settings?.lastDigestOn ?? null,
    assistant: { ...DEFAULT_ORG_SETTINGS.assistant, ...(settings?.assistant ?? {}) },
  };
}

/** What people call the workspace's assistant: its own name, or else the workspace's. */
export const assistantNameOf = (org: { name: string; settings: Pick<OrgSettings, 'assistant'> }) => org.settings.assistant?.name.trim() || org.name;

const normalizeWords = (s: string) =>
  s
    .replace(/&/g, ' and ')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
function similarity(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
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
const WAKE_WORDS = new Set(['hey', 'hi', 'hello', 'ok', 'okay', 'hay', 'a']);

/**
 * Did someone say "Hey <name>"? Speech recognition spells names loosely ("Flag up Jesus",
 * "flag of jesus"), so the words after a greeting are compared with the name, letters only,
 * allowing a few slips. A greeting is required: the name alone comes up in normal conversation.
 */
export function wakePhraseMatches(transcript: string, name: string): boolean {
  const target = normalizeWords(name).join('');
  if (target.length < 2) return false;
  const words = normalizeWords(transcript);
  const n = Math.max(1, normalizeWords(name).length);
  for (let i = 0; i < words.length; i++) {
    if (!WAKE_WORDS.has(words[i]!) || (words[i] === 'a' && i > 0)) continue;
    for (const len of [n - 1, n, n + 1, n + 2]) {
      if (len < 1) continue;
      const heard = words.slice(i + 1, i + 1 + len).join('');
      if (heard && similarity(heard, target) >= (target.length <= 4 ? 0.85 : 0.72)) return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Plans, subscriptions, entitlements                                   */
/* ------------------------------------------------------------------ */

export const PLAN_IDS = ['starter', 'team', 'enterprise'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type BillingProvider = 'stripe' | 'paystack' | 'manual';
export type SubscriptionStatus = 'none' | 'trialing' | 'active' | 'past_due' | 'canceled' | 'incomplete';

export interface Subscription {
  orgId: string;
  plan: PlanId;
  status: SubscriptionStatus;
  provider: BillingProvider | null;
  seats: number;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  providerCustomerId: string | null;
  providerSubscriptionId: string | null;
  updatedAt: string;
}

export type Feature = 'aiVerification' | 'whatsapp' | 'escalations' | 'playbooks' | 'autoProof' | 'standupEmail';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  /** null = unlimited (billed per seat). */
  maxMembers: number | null;
  maxPlaybooks: number | null;
  velocityDays: number;
  features: Record<Feature, boolean>;
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    maxMembers: 5,
    maxPlaybooks: 1,
    velocityDays: 7,
    features: { aiVerification: false, whatsapp: false, escalations: false, playbooks: true, autoProof: false, standupEmail: false },
  },
  team: {
    id: 'team',
    name: 'Team',
    maxMembers: null,
    maxPlaybooks: null,
    velocityDays: 30,
    features: { aiVerification: true, whatsapp: true, escalations: true, playbooks: true, autoProof: true, standupEmail: true },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    maxMembers: null,
    maxPlaybooks: null,
    velocityDays: 30,
    features: { aiVerification: true, whatsapp: true, escalations: true, playbooks: true, autoProof: true, standupEmail: true },
  },
};

export const TRIAL_DAYS = 14;

export interface Entitlements {
  /** The plan the workspace is paying for (or trialing). */
  plan: PlanId;
  /** The plan whose limits apply right now (falls back to Starter when unpaid). */
  effectivePlan: PlanId;
  status: SubscriptionStatus;
  trialDaysLeft: number | null;
  maxMembers: number | null;
  maxPlaybooks: number | null;
  velocityDays: number;
  features: Record<Feature, boolean>;
  /** Billing is switched off (the beta): everything is included and nobody is asked to pay. */
  freeBeta: boolean;
}

/** While billing is off: the full Team plan for every workspace, with no trial clock. */
export function betaEntitlements(sub: Subscription | null): Entitlements {
  const team = PLANS.team;
  return {
    plan: 'team',
    effectivePlan: 'team',
    status: sub?.status ?? 'none',
    trialDaysLeft: null,
    maxMembers: team.maxMembers,
    maxPlaybooks: team.maxPlaybooks,
    velocityDays: team.velocityDays,
    features: team.features,
    freeBeta: true,
  };
}

export function entitlementsFor(sub: Subscription | null, now = new Date()): Entitlements {
  const status: SubscriptionStatus = sub?.status ?? 'none';
  const plan: PlanId = sub?.plan ?? 'starter';
  let paying = status === 'active' || status === 'past_due';
  let trialDaysLeft: number | null = null;
  if (status === 'trialing' && sub?.trialEndsAt) {
    const ms = new Date(sub.trialEndsAt).getTime() - now.getTime();
    trialDaysLeft = Math.max(0, Math.ceil(ms / 86_400_000));
    paying = ms > 0;
  }
  const effectivePlan: PlanId = paying ? plan : 'starter';
  const def = PLANS[effectivePlan];
  return {
    plan,
    effectivePlan,
    status,
    trialDaysLeft,
    maxMembers: def.maxMembers,
    maxPlaybooks: def.maxPlaybooks,
    velocityDays: def.velocityDays,
    features: def.features,
    freeBeta: false,
  };
}

export interface BillingOverview {
  subscription: Subscription;
  entitlements: Entitlements;
  members: number;
  prices: { team: { usd: number; ngn: number | null } };
  providers: { stripe: boolean; paystack: boolean; demoCheckout: boolean };
}

/* ------------------------------------------------------------------ */
/* Integrations                                                         */
/* ------------------------------------------------------------------ */

export const INTEGRATION_PROVIDERS = ['slack', 'teams', 'whatsapp', 'github', 'gdrive'] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

/** Workspace events that can be posted to a Slack/Teams channel. */
export const CHANNEL_EVENTS = ['assigned', 'blocked', 'submitted', 'approved', 'escalated', 'digest'] as const;
export type ChannelEvent = (typeof CHANNEL_EVENTS)[number];

export interface IntegrationSummary {
  provider: IntegrationProvider;
  connected: boolean;
  connectedAt: string | null;
  connectedBy: string | null;
  /** Non-secret details for display (channel, team, masked URLs, webhook URL to paste…). */
  details: Record<string, string | number | boolean | null>;
  events: ChannelEvent[];
  lastError: string | null;
}

export interface OutboundMessage {
  id: string;
  orgId: string;
  channel: 'slack' | 'teams' | 'whatsapp' | 'email';
  target: string;
  summary: string;
  status: 'sent' | 'failed' | 'skipped' | 'simulated';
  error: string | null;
  createdAt: string;
}

export interface IntegrationsOverview {
  integrations: IntegrationSummary[];
  deliveries: OutboundMessage[];
  me: { phone: string | null; whatsappLinkCode: string | null; whatsappLink: string | null };
}

/* ------------------------------------------------------------------ */
/* In-app notifications                                                 */
/* ------------------------------------------------------------------ */

export type NotificationType = 'assigned' | 'reassigned_away' | 'blocked_on_you' | 'awaiting_audit' | 'approved' | 'changes_requested' | 'commented' | 'escalated' | 'overdue' | 'auto_proof' | 'billing';

/** GET /api/notifications */
export interface NotificationsResponse {
  /** The bell: notifications that aren't about one task (billing…). */
  notifications: AppNotification[];
  /** Unread in the bell. */
  unread: number;
  /** Unread news per task, shown as a red badge on that task's card. */
  tasks: Record<string, { count: number; latest: Pick<AppNotification, 'type' | 'title' | 'body' | 'createdAt'> }>;
  /** Newest unread notification of any kind (plays the sound when it changes). */
  latest: Pick<AppNotification, 'id' | 'createdAt'> | null;
}

export interface AppNotification {
  id: string;
  orgId: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  taskId: string | null;
  readAt: string | null;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* Recurring playbooks                                                  */
/* ------------------------------------------------------------------ */

export const PLAYBOOK_CADENCES = ['daily', 'weekdays', 'weekly', 'monthly'] as const;
export type PlaybookCadence = (typeof PLAYBOOK_CADENCES)[number];

export interface PlaybookItem {
  id: string;
  title: string;
  description: string;
  assigneeId: string;
  priority: TaskPriority;
  /** Hours after the run time the task is due. */
  dueInHours: number;
}

export interface Playbook {
  id: string;
  orgId: string;
  name: string;
  active: boolean;
  cadence: PlaybookCadence;
  /** 0 = Sunday … 6 = Saturday (weekly). */
  weekday: number | null;
  /** 1–28 (monthly). */
  monthDay: number | null;
  /** HH:MM in the workspace time zone. */
  timeOfDay: string;
  items: PlaybookItem[];
  createdById: string;
  lastRunOn: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Does this playbook run on the given local date (YYYY-MM-DD, weekday 0-6)? */
export function playbookRunsOn(p: Pick<Playbook, 'cadence' | 'weekday' | 'monthDay'>, localDate: string, weekday: number): boolean {
  switch (p.cadence) {
    case 'daily':
      return true;
    case 'weekdays':
      return weekday >= 1 && weekday <= 5;
    case 'weekly':
      return weekday === (p.weekday ?? 1);
    case 'monthly':
      return Number(localDate.slice(8, 10)) === (p.monthDay ?? 1);
  }
}

export function describeCadence(p: Pick<Playbook, 'cadence' | 'weekday' | 'monthDay' | 'timeOfDay'>): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const at = `at ${p.timeOfDay}`;
  switch (p.cadence) {
    case 'daily':
      return `Every day ${at}`;
    case 'weekdays':
      return `Weekdays ${at}`;
    case 'weekly':
      return `Every ${days[p.weekday ?? 1]} ${at}`;
    case 'monthly':
      return `Monthly on day ${p.monthDay ?? 1} ${at}`;
  }
}

/** What leaving the workspace / deleting the account would do (GET /api/account/plan). */
export interface LeavePlan {
  role: MemberRole;
  orgName: string;
  /** Other people in the workspace (an owner must hand over to one of them). */
  others: number;
  /** Unfinished tasks that will be handed over. */
  openTasks: number;
  /** Deleting would also delete the whole workspace (sole member). */
  deletesWorkspace: boolean;
  /** A paid subscription blocks deleting the workspace until it's cancelled. */
  paidPlanActive: boolean;
}

/* ------------------------------------------------------------------ Board, History, Audits */

/** GET /api/tasks — today's board. */
export interface BoardResponse {
  tasks: Task[];
  aiVerdicts: Record<string, AiVerdict | null>;
  verified: Record<string, ProofSource>;
  /** Today in the workspace's time zone: the board shows tasks given out since `start`. */
  day: { start: string; timezone: string };
  /**
   * Earlier days, among the tasks the viewer can see: `unfinished` is waiting on History;
   * `awaitingAudit` is executed work from earlier days, which stays on Today until it's audited.
   */
  earlier: { unfinished: number; awaitingAudit: number };
  /** Every blocked task the viewer can see, from any day: they sit on History → Blocked, not in the lanes. */
  blocked: Task[];
}

/** A task with the names around it (History and Audits). */
export interface AuditRow {
  task: Task;
  assigneeName: string;
  creatorName: string;
  auditorName: string | null;
  departmentName: string | null;
  /** Assigned → proof submitted, in hours. */
  hoursToGreen: number | null;
}

export interface TaskFilters {
  /** Free text: title, brief, DLG number, or a person's name. */
  q?: string;
  assigneeId?: string;
  priority?: TaskPriority;
  /** A board lane: open, active (in motion), done (executed), approved (audited). */
  /** A lane, everything not finished, or Blocked (from any day, today included). */
  status?: (typeof LANES)[number]['id'] | 'unfinished' | 'blocked';
  /** Only tasks the viewer may recall to today (the Recall page). */
  recallable?: boolean;
  /** On or after (ISO). */
  from?: string;
  /** Before (ISO). */
  to?: string;
  /** Time of day the task was given out, "HH:MM" in the workspace's time zone: from (inclusive)… */
  fromTime?: string;
  /** …to (exclusive). */
  toTime?: string;
}
/** Audits filter by when the task was audited. */
export type AuditFilters = Omit<TaskFilters, 'status' | 'fromTime' | 'toTime' | 'recallable'>;

export interface AuditsResponse {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** GET /api/history — earlier tasks the viewer can see (filtered by the day and time they were given out). */
export interface HistoryResponse extends AuditsResponse {
  timezone: string;
}
