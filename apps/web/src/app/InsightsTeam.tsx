import type { AttentionTask, VelocityResponse, VelocityRow, WorkStages } from '@delegate/shared';
import { AlertTriangle, CheckCircle2, ChevronRight, Hourglass, PauseCircle, Trophy } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { InlineBar, SegmentedBar, SplitBar, StatTile, type BarPart } from '../components/charts';
import { Avatar, Card, cx } from '../components/ui';
import { pct, timeAgo } from '../lib/format';
import { memberName, type WorkspaceData } from './data';

/*
 * The owner's Insights, in plain language, split over two tabs:
 *   Overview            How is the team doing? · Who's leading?
 *   On time & attention Is work done on time? · What needs my attention?
 * (The full table lives on a third tab, "All numbers".)
 */

const points = (p: number) => (Number.isInteger(p) ? String(p) : p.toFixed(1));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Where tasks are, in the board's own colours (the lanes people already know). */
export function stageParts(s: WorkStages): BarPart[] {
  return [
    { key: 'not-started', label: 'Not started', value: s.notStarted, color: 'var(--chart-not-started)' },
    { key: 'in-motion', label: 'In motion', value: s.inMotion, color: 'var(--chart-in-motion)', ink: 'dark' },
    { key: 'blocked', label: 'Blocked', value: s.blocked, color: 'var(--chart-blocked)' },
    { key: 'executed', label: 'Done, to check', value: s.executed, color: 'var(--chart-executed)' },
    { key: 'audited', label: 'Done and checked', value: s.audited, color: 'var(--chart-audited)' },
  ];
}

/** On time, finished late, still overdue. */
function timingParts(r: Pick<VelocityRow, 'onTime' | 'lateDone' | 'lateOpen'>): BarPart[] {
  return [
    { key: 'on-time', label: 'On time', value: r.onTime, color: 'var(--chart-executed)' },
    { key: 'late', label: 'Finished late', value: r.lateDone, color: 'var(--chart-in-motion)', ink: 'dark' },
    { key: 'overdue', label: 'Still overdue', value: r.lateOpen, color: 'var(--chart-not-started)' },
  ];
}

/** "about 5 hours", "about 2 days". */
function duration(h: number | null) {
  if (h === null) return '—';
  if (h < 1) return 'under an hour';
  if (h < 24) return `about ${plural(Math.round(h), 'hour')}`;
  const d = Math.round((h / 24) * 10) / 10;
  return `about ${d} day${d === 1 ? '' : 's'}`;
}

function Section({ title, sub, children, testId }: { title: string; sub?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-3" data-testid={testId}>
      <div>
        <h2 className="text-[1.0625rem] font-medium tracking-[-0.01em]">{title}</h2>
        {sub && <p className="text-xs text-faint">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * One person's row: name, bar, figure. Side by side on wide screens; on a phone the bar drops onto
 * its own line under the name so it never gets squeezed.
 */
function BarRow({ row, bar, figure, testId }: { row: Pick<VelocityRow, 'fullName' | 'avatarUrl'>; bar: ReactNode; figure?: ReactNode; testId?: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" data-testid={testId}>
      <span className="min-w-0 flex-1 sm:w-[180px] sm:flex-none">
        <Person row={row} size={24} />
      </span>
      {figure !== undefined && <span className="order-2 shrink-0 text-right tabular-nums sm:order-3 sm:w-32">{figure}</span>}
      <span className="order-3 w-full sm:order-2 sm:w-auto sm:flex-1">{bar}</span>
    </li>
  );
}

function Person({ row, size = 26 }: { row: Pick<VelocityRow, 'fullName' | 'avatarUrl'>; size?: number }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={row.fullName} src={row.avatarUrl} size={size} />
      <span className="truncate font-medium">{row.fullName}</span>
    </span>
  );
}

/* --------------------------------------------------------------------------- Overview */

export function TeamOverview({ data, period }: { data: VelocityResponse; period: string }) {
  const { team, rows } = data;
  const leaders = rows.filter((r) => r.points > 0).slice(0, 3);
  const top = rows[0]?.points ?? 0;
  return (
    <div className="space-y-8">
      <Section title="How is the team doing?" sub={period} testId="section-team">
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile
            label="Tasks finished"
            value={team.assigned ? `${team.completed} of ${team.assigned}` : team.completed}
            hint={team.assigned > team.completed ? `${plural(team.assigned - team.completed, 'task')} not finished yet` : 'everything finished'}
            testId="kpi-completed"
          />
          <StatTile label="On time" value={pct(team.onTimeRate)} hint="finished by the deadline" testId="kpi-on-time" />
          <StatTile label="Overdue right now" value={team.overdueNow} hint={team.overdueNow ? 'past the deadline, not finished' : 'nothing is late'} testId="kpi-overdue" />
        </div>
        <Card className="p-5 sm:p-6">
          <h3 className="text-[0.9375rem] font-medium">Where the tasks are now</h3>
          <p className="mb-5 text-xs text-faint">Every task from this period, by where it is on the board today</p>
          <SegmentedBar title="Where the tasks are now" parts={stageParts(team.stages)} empty="No tasks in this period." />
        </Card>
      </Section>

      <Section title="Who’s leading?" sub="Ranked by points: each finished task earns points by its size (Quick 1, Small 2, Medium 4, Large 8, Huge 16), half when late or sent back" testId="section-leaders">
        {leaders.length === 0 ? (
          <Card className="p-6 text-sm text-mute">Nobody has finished a task in this period yet.</Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3" data-testid="podium">
            {leaders.map((r, i) => (
              <Card key={r.userId} className={cx('relative p-5', i === 0 && 'ring-1 ring-ink/80')} data-testid="podium-card">
                <span className={cx('absolute right-4 top-4 grid size-8 place-items-center rounded-full text-sm font-semibold', i === 0 ? 'obsidian text-milk' : 'bg-milk-2 text-ink-2')}>
                  {i === 0 ? <Trophy className="size-4" /> : i + 1}
                </span>
                <Avatar name={r.fullName} src={r.avatarUrl} size={44} />
                <p className="mt-3 truncate pr-10 font-medium">{r.fullName}</p>
                <p className="mt-1 text-[1.75rem] font-medium leading-none tracking-display">
                  {points(r.points)} <span className="text-sm font-normal text-mute">points</span>
                </p>
                <p className="mt-2 text-xs text-mute">
                  {plural(r.completed, 'task')} finished{r.onTimeRate !== null ? ` · ${pct(r.onTimeRate)} on time` : ''}
                </p>
              </Card>
            ))}
          </div>
        )}
        <Card className="p-5 sm:p-6">
          <h3 className="text-[0.9375rem] font-medium">Points for everyone</h3>
          <p className="mb-4 text-xs text-faint">Longest bar = the most work finished</p>
          <ul className="space-y-3" data-testid="points-bars">
            {rows.map((r) => (
              <BarRow
                key={r.userId}
                row={r}
                testId="points-row"
                bar={r.points > 0 ? <InlineBar value={r.points} max={top} label={points(r.points)} /> : <span className="text-xs text-faint">{r.assigned ? 'No tasks finished yet' : 'No tasks in this period'}</span>}
              />
            ))}
          </ul>
        </Card>
      </Section>
    </div>
  );
}

/* ------------------------------------------------------------------ On time & attention */

export function TeamOnTime({ data, ws, period, onOpen }: { data: VelocityResponse; ws: WorkspaceData; period: string; onOpen: (taskId: string) => void }) {
  const timed = data.rows.filter((r) => r.onTimeOf > 0).sort((a, b) => (b.onTimeRate ?? 0) - (a.onTimeRate ?? 0) || b.onTimeOf - a.onTimeOf);
  const untimed = data.rows.filter((r) => r.onTimeOf === 0);
  const speed = data.rows.filter((r) => r.avgHoursToGreen !== null).sort((a, b) => a.avgHoursToGreen! - b.avgHoursToGreen!);
  const slowest = Math.max(1, ...speed.map((r) => r.avgHoursToGreen!));
  const legend = timingParts({ onTime: 0, lateDone: 0, lateOpen: 0 });
  return (
    <div className="space-y-8">
      <Section title="Is work done on time?" sub={period} testId="section-on-time">
        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-[0.9375rem] font-medium">On time, person by person</h3>
              <p className="text-xs text-faint">Their tasks whose deadline has come: done on time, done late, or still not done</p>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {legend.map((p) => (
                <span key={p.key} className="inline-flex items-center gap-1.5 text-xs text-ink-2">
                  <span className="size-2.5 rounded-[3px]" style={{ background: p.color }} />
                  {p.label}
                </span>
              ))}
            </div>
          </div>
          <ul className="mt-5 space-y-4" data-testid="on-time-rows">
            {timed.map((r) => (
              <BarRow
                key={r.userId}
                row={r}
                testId="on-time-row"
                bar={<SplitBar parts={timingParts(r)} label={`${r.fullName}, on time`} />}
                figure={
                  <>
                    <span className="font-medium">{pct(r.onTimeRate)}</span> <span className="text-xs text-faint">({r.onTime} of {r.onTimeOf})</span>
                  </>
                }
              />
            ))}
            {timed.length === 0 && <li className="text-sm text-mute">No deadlines have come yet in this period.</li>}
          </ul>
          {untimed.length > 0 && timed.length > 0 && <p className="mt-4 text-xs text-faint">No deadlines yet: {untimed.map((r) => r.fullName).join(', ')}</p>}
        </Card>

        <Card className="p-5 sm:p-6">
          <h3 className="text-[0.9375rem] font-medium">How long tasks take</h3>
          <p className="mb-4 text-xs text-faint">From getting a task to finishing it, not counting time blocked. Shorter is faster; bigger tasks take longer.</p>
          {speed.length === 0 ? (
            <p className="text-sm text-mute">No tasks finished in this period yet.</p>
          ) : (
            <ul className="space-y-3" data-testid="speed-rows">
              {speed.map((r) => (
                <BarRow key={r.userId} row={r} bar={<SpeedBar hours={r.avgHoursToGreen!} max={slowest} />} figure={<span className="text-ink-2">{duration(r.avgHoursToGreen)}</span>} />
              ))}
            </ul>
          )}
        </Card>
      </Section>

      <Attention data={data} ws={ws} onOpen={onOpen} />
    </div>
  );
}

function SpeedBar({ hours, max }: { hours: number; max: number }) {
  return (
    <div className="h-2 w-full">
      <div className="h-full rounded-r-[4px] bg-ink/55" style={{ width: `${Math.max(3, (hours / max) * 100)}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ What needs my attention? */

function Attention({ data, ws, onOpen }: { data: VelocityResponse; ws: WorkspaceData; onOpen: (taskId: string) => void }) {
  const { overdue, blocked, toAudit } = data.attention;
  const name = (id: string | null) => (id ? memberName(ws.members, id) : '');
  const now = Date.now();
  const late = (t: AttentionTask) => {
    const h = (now - Date.parse(t.dueAt!)) / 3_600_000;
    return h < 24 ? `${plural(Math.max(1, Math.round(h)), 'hour')} late` : `${plural(Math.round(h / 24), 'day')} late`;
  };
  const groups = [
    { key: 'overdue', title: 'Overdue', icon: AlertTriangle, tone: 'text-s-open-ink bg-s-open-soft', items: overdue, detail: (t: AttentionTask) => `${name(t.assigneeId)} · ${late(t)}`, empty: 'Nothing is late.' },
    { key: 'blocked', title: 'Blocked', icon: PauseCircle, tone: 'text-[var(--chart-blocked)] bg-[color-mix(in_srgb,var(--chart-blocked)_14%,transparent)]', items: blocked, detail: (t: AttentionTask) => `${name(t.assigneeId)}${t.waitingOnId ? ` · waiting on ${name(t.waitingOnId)}` : ''}`, empty: 'Nothing is stuck.' },
    { key: 'audit', title: 'Waiting for your check', icon: CheckCircle2, tone: 'text-s-done-ink bg-s-done-soft', items: toAudit, detail: (t: AttentionTask) => `${name(t.assigneeId)}${t.submittedAt ? ` · finished ${timeAgo(t.submittedAt)}` : ''}`, empty: 'Nothing to check.' },
  ];
  const clear = overdue.length + blocked.length + toAudit.length === 0;
  return (
    <Section title="What needs my attention?" sub="Right now, whatever the period above. Click a task to open it." testId="section-attention">
      {clear ? (
        <Card className="flex items-center gap-3 p-6 text-sm text-ink-2">
          <CheckCircle2 className="size-5 text-s-done" /> All clear: nothing overdue, blocked or waiting for you.
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          {groups.map(({ key, ...g }) => (
            <AttentionCard key={key} {...g} onOpen={onOpen} />
          ))}
        </div>
      )}
    </Section>
  );
}

function AttentionCard({ title, icon: Icon, tone, items, detail, empty, onOpen }: { title: string; icon: typeof Hourglass; tone: string; items: AttentionTask[]; detail: (t: AttentionTask) => string; empty: string; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  return (
    <Card className="flex flex-col p-5" data-testid={`attention-${title.split(' ')[0]!.toLowerCase()}`}>
      <div className="flex items-center gap-2.5">
        <span className={cx('grid size-8 place-items-center rounded-full', tone)}>
          <Icon className="size-4" />
        </span>
        <h3 className="text-[0.9375rem] font-medium">{title}</h3>
        <span className="ml-auto rounded-full bg-milk-2 px-2 py-0.5 text-xs font-medium tabular-nums text-ink-2">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="mt-4 text-sm text-faint">{empty}</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {shown.map((t) => (
            <li key={t.id}>
              <button onClick={() => onOpen(t.id)} className="group flex w-full items-center gap-2 py-2.5 text-left" data-testid="attention-task">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium group-hover:underline">{t.title}</span>
                  <span className="block truncate text-xs text-mute">{detail(t)}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-faint" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.length > 5 && (
        <button onClick={() => setAll((v) => !v)} className="mt-2 self-start text-xs font-medium text-mute hover:text-ink">
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </Card>
  );
}
