import { SIZE_META, sizeOf, type TaskPlan, type TaskPriority, type TaskSize } from '@delegate/shared';
import type { Store } from '../store/types.js';
import type { TaskSizer } from './ai.js';
import { startOfDayInTz } from './metrics.js';

const HOUR = 3_600_000;
/** Focused hours a person gets through in a working day. */
const HOURS_PER_DAY = 6;
/** How much of the work already ahead of someone pushes a new task back, by priority. Urgent jumps the queue. */
const QUEUE_WEIGHT: Record<TaskPriority, number> = { urgent: 0, high: 0.5, medium: 1, low: 1 };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const roundHours = (h: number) => (h < 10 ? Math.round(h * 2) / 2 : Math.round(h));

/**
 * Weighted scheduling. A new task is weighed (how much work it is: AI when it's set up, else the
 * word rules), then given a fair deadline: the time its size needs, plus the work already waiting
 * on that person (their open and in-motion tasks, by size), so a busy teammate isn't handed an
 * impossible day. Urgent work jumps the queue; high priority counts half of it.
 */
export class PlannerService {
  constructor(
    private store: Store,
    private sizer: TaskSizer,
  ) {}

  async plan(orgId: string, input: { title: string; description: string; assigneeId: string | null; priority: TaskPriority; size?: TaskSize | null; now?: Date }): Promise<TaskPlan> {
    const now = input.now ?? new Date();
    const [org, tasks, members] = await Promise.all([this.store.getOrg(orgId), this.store.listTasks({ orgId, statuses: ['open', 'in_progress'] }), this.store.listMembers(orgId)]);
    const tz = org?.timezone || 'UTC';
    const weighed = input.size ? { size: input.size, reason: '', method: 'rules' as const } : await this.sizer.weigh({ title: input.title, description: input.description });
    const size = weighed.size;

    // The work already waiting on them, in typical hours.
    const ahead = input.assigneeId ? tasks.filter((t) => t.assigneeId === input.assigneeId) : [];
    const hoursAhead = ahead.reduce((h, t) => h + SIZE_META[sizeOf(t)].effortHours, 0);
    const queueDays = Math.floor((hoursAhead * QUEUE_WEIGHT[input.priority]) / HOURS_PER_DAY);

    const due = baseDue(size, now, tz);
    if (queueDays > 0) due.setTime(due.getTime() + queueDays * 24 * HOUR);

    const name = input.assigneeId ? (members.find((m) => m.userId === input.assigneeId)?.fullName.split(' ')[0] ?? 'They') : null;
    const load =
      !name || ahead.length === 0
        ? name
          ? `${name} has nothing else open, so it can start now.`
          : ''
        : `${name} has ${plural(ahead.length, 'task')} open (about ${plural(roundHours(hoursAhead), 'hour')} of work)${
            queueDays > 0 ? `, so it gets ${plural(queueDays, 'extra day')}.` : input.priority === 'urgent' ? ', but it’s urgent, so it goes first.' : ', which still leaves room.'
          }`;
    return {
      size,
      sizeReason: weighed.reason || `${SIZE_META[size].label}: ${SIZE_META[size].hint.toLowerCase()}.`,
      method: input.size ? 'rules' : weighed.method,
      dueAt: due.toISOString(),
      dueReason: [`A fair time for a ${SIZE_META[size].label.toLowerCase()} task.`, load].filter(Boolean).join(' '),
      openTasks: ahead.length,
      hoursAhead: roundHours(hoursAhead),
      extraDays: queueDays,
    };
  }
}

/**
 * The deadline a task's size alone suggests, in the workspace's time zone: quick and small work
 * within hours (next morning if it's late), medium by this evening (or tomorrow midday), large by
 * tomorrow evening, huge in three days.
 */
function baseDue(size: TaskSize, now: Date, tz: string): Date {
  const today = startOfDayInTz(now, tz).getTime();
  const at = (days: number, hour: number) => new Date(startOfDayInTz(new Date(today + days * 24 * HOUR + 12 * HOUR), tz).getTime() + hour * HOUR);
  const hourNow = (now.getTime() - today) / HOUR;
  if (size === 'xs' || size === 's') {
    const d = new Date(now.getTime() + SIZE_META[size].suggestHours * HOUR);
    d.setUTCMinutes(Math.ceil(d.getUTCMinutes() / 15) * 15, 0, 0);
    if (hourNow + SIZE_META[size].suggestHours >= 20) return at(1, size === 'xs' ? 10 : 12);
    return d;
  }
  if (size === 'm') return hourNow <= 15 ? at(0, 18) : at(1, 12);
  if (size === 'l') return at(1, 18);
  return at(3, 18);
}
