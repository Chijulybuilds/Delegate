import { SIZE_META, TASK_SIZES, type VelocityResponse, type VelocityRow, type WorkStages } from '@delegate/shared';
import { Trophy } from 'lucide-react';
import type { ReactNode } from 'react';
import { InlineBar, SegmentedBar, SplitBar, type BarPart } from '../components/charts';
import { Avatar, cx } from '../components/ui';
import { pct } from '../lib/format';

/*
 * Insights on one screen: a few cards, each answering one question at a glance.
 *   Owner:  How is the team doing? · Who's leading? · Points · On time · Tasks per day
 *   Member: Your tasks · Your score · Tasks per day · What you finished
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

/** A card of the insights grid: rounded, roomy, a small title and its content. */
export function Tile({ title, aside, children, className, dark, testId }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; dark?: boolean; testId?: string }) {
  return (
    <section
      className={cx('flex min-w-0 flex-col rounded-[1.5rem] p-4 sm:rounded-[1.75rem] sm:p-6', dark ? 'obsidian text-milk shadow-[var(--shadow-float)]' : 'border border-line bg-paper shadow-[var(--shadow-card)]', className)}
      data-testid={testId}
    >
      <div className="mb-2.5 flex items-center justify-between gap-3 sm:mb-3">
        <h2 className={cx('text-[0.9375rem] font-medium', dark && 'text-milk')}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Person({ row, size = 24, dark }: { row: Pick<VelocityRow, 'fullName' | 'avatarUrl'>; size?: number; dark?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={row.fullName} src={row.avatarUrl} size={size} />
      <span className={cx('truncate text-sm font-medium', dark && 'text-milk')}>{row.fullName}</span>
    </span>
  );
}

/** Small label + value pairs beside a hero number. */
function Stat({ label, value, tone, testId }: { label: string; value: ReactNode; tone?: 'bad'; testId?: string }) {
  return (
    <div data-testid={testId}>
      <p className="text-xs text-mute">{label}</p>
      <p className={cx('mt-0.5 text-lg font-medium leading-tight sm:text-[1.375rem]', tone === 'bad' && 'text-s-open-ink')}>{value}</p>
    </div>
  );
}

function Hero({ data, scope }: { data: VelocityResponse; scope: string }) {
  const { team } = data;
  return (
    <div data-testid="kpi-completed">
      <p className="text-xs text-mute">Tasks finished</p>
      <p className="text-[2.25rem] font-medium leading-none tracking-display sm:text-[2.75rem]">
        {team.completed}
        {team.assigned > 0 && <span className="ml-1.5 text-[1.25rem] tracking-normal text-faint sm:text-[1.5rem]">of {team.assigned}</span>}
      </p>
      <span className="sr-only">{scope}</span>
    </div>
  );
}

/* --------------------------------------------------------------------------- owner */

export function TeamTile({ data, scope, className }: { data: VelocityResponse; scope: string; className?: string }) {
  const { team } = data;
  return (
    <Tile title="How is the team doing?" aside={<span className="text-xs text-faint" data-testid="leaderboard-scope">{scope}</span>} className={className} testId="section-team">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-x-10">
        <Hero data={data} scope={scope} />
        <div className="grid grid-cols-3 gap-3 sm:contents">
          <Stat label="On time" value={pct(team.onTimeRate)} testId="kpi-on-time" />
          <Stat label="Overdue now" value={team.overdueNow} tone={team.overdueNow ? 'bad' : undefined} testId="kpi-overdue" />
          <Stat label="To check" value={team.awaitingAudit} />
        </div>
      </div>
      <div className="mt-auto pt-4 sm:pt-5">
        <SegmentedBar title="Where the tasks are now" parts={stageParts(team.stages)} empty="No tasks in this period." />
      </div>
    </Tile>
  );
}

export function LeadersTile({ data }: { data: VelocityResponse }) {
  const leaders = data.rows.filter((r) => r.points > 0).slice(0, 3);
  const [first, ...rest] = leaders;
  return (
    <Tile title="Who’s leading" aside={<Trophy className="size-4 text-milk/70" />} dark testId="section-leaders">
      {!first ? (
        <p className="text-sm text-milk/70">Nobody has finished a task yet.</p>
      ) : (
        <div className="flex flex-1 flex-col" data-testid="podium">
          <div className="flex items-center gap-3" data-testid="podium-card">
            <Avatar name={first.fullName} src={first.avatarUrl} size={44} />
            <div className="min-w-0">
              <p className="truncate font-medium text-milk">{first.fullName}</p>
              <p className="text-xs text-milk/60">
                {plural(first.completed, 'task')} finished{first.onTimeRate !== null ? ` · ${pct(first.onTimeRate)} on time` : ''}
              </p>
            </div>
          </div>
          <p className="mt-3 text-[2rem] font-medium leading-none tracking-display text-milk sm:text-[2.5rem]">
            {points(first.points)} <span className="text-base font-normal tracking-normal text-milk/60">points</span>
          </p>
          <ul className="mt-auto space-y-2 pt-3 sm:pt-4">
            {rest.map((r, i) => (
              <li key={r.userId} className="flex items-center gap-3 rounded-2xl bg-white/[0.08] px-3 py-2" data-testid="podium-card">
                <span className="w-4 text-sm font-semibold text-milk/60">{i + 2}</span>
                <span className="min-w-0 flex-1">
                  <Person row={r} size={22} dark />
                </span>
                <span className="text-sm tabular-nums text-milk">{points(r.points)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Tile>
  );
}

/** A short list that scrolls inside its card if the team is big, so the page itself stays on one screen. */
function List({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <ul className="-mr-2 max-h-[232px] space-y-3 overflow-y-auto pr-2" data-testid={testId}>
      {children}
    </ul>
  );
}

export function PointsTile({ data }: { data: VelocityResponse }) {
  const top = data.rows[0]?.points ?? 0;
  return (
    <Tile title="Points" aside={<span className="text-xs text-faint">bigger tasks earn more</span>} testId="points-tile">
      <List testId="points-bars">
        {data.rows.map((r) => (
          <li key={r.userId} className="grid grid-cols-[minmax(0,130px)_1fr] items-center gap-3" data-testid="points-row">
            <Person row={r} />
            {r.points > 0 ? <InlineBar value={r.points} max={top} label={points(r.points)} /> : <span className="text-xs text-faint">{r.assigned ? 'None finished yet' : 'No tasks'}</span>}
          </li>
        ))}
      </List>
    </Tile>
  );
}

export function OnTimeTile({ data }: { data: VelocityResponse }) {
  const timed = data.rows.filter((r) => r.onTimeOf > 0).sort((a, b) => (b.onTimeRate ?? 0) - (a.onTimeRate ?? 0) || b.onTimeOf - a.onTimeOf);
  const legend = timingParts({ onTime: 0, lateDone: 0, lateOpen: 0 });
  return (
    <Tile
      title="On time"
      aside={
        <span className="flex gap-2.5">
          {legend.map((p) => (
            <span key={p.key} className="inline-flex items-center gap-1 text-[0.6875rem] text-mute">
              <span className="size-2 rounded-[2px]" style={{ background: p.color }} />
              {p.key === 'on-time' ? 'On time' : p.key === 'late' ? 'Late' : 'Overdue'}
            </span>
          ))}
        </span>
      }
      testId="section-on-time"
    >
      {timed.length === 0 ? (
        <p className="text-sm text-mute">No deadlines have come yet.</p>
      ) : (
        <List testId="on-time-rows">
          {timed.map((r) => (
            <li key={r.userId} data-testid="on-time-row">
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <Person row={r} size={22} />
                <span className="shrink-0 text-sm tabular-nums">
                  <span className="font-medium">{pct(r.onTimeRate)}</span> <span className="text-xs text-faint">({r.onTime}/{r.onTimeOf})</span>
                </span>
              </div>
              <SplitBar parts={timingParts(r)} label={`${r.fullName}, on time`} />
            </li>
          ))}
        </List>
      )}
    </Tile>
  );
}

/* --------------------------------------------------------------------------- member */

export function MyTasksTile({ data, scope, className }: { data: VelocityResponse; scope: string; className?: string }) {
  const { team } = data;
  return (
    <Tile title="Your tasks" aside={<span className="text-xs text-faint" data-testid="leaderboard-scope">{scope}</span>} className={className} testId="my-tiles">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-x-10">
        <Hero data={data} scope={scope} />
        <div className="grid grid-cols-2 gap-3 sm:contents">
          <Stat label="Overdue now" value={team.overdueNow} tone={team.overdueNow ? 'bad' : undefined} testId="kpi-overdue" />
          <Stat label="Waiting for a check" value={team.awaitingAudit} />
        </div>
      </div>
      <div className="mt-auto pt-4 sm:pt-5">
        <SegmentedBar title="Where your tasks are now" parts={stageParts(team.stages)} empty="You had no tasks in this period." />
      </div>
    </Tile>
  );
}

export function MyScoreTile({ data }: { data: VelocityResponse }) {
  const { team } = data;
  return (
    <Tile title="Your score" dark testId="my-score">
      <p className="text-[2.25rem] font-medium leading-none tracking-display text-milk sm:text-[2.75rem]" data-testid="kpi-points">
        {points(team.points)} <span className="text-base font-normal tracking-normal text-milk/60">points</span>
      </p>
      <p className="mt-1 text-xs text-milk/60">Each task you finish earns points by its size.</p>
      <div className="mt-auto grid grid-cols-2 gap-2 pt-4">
        <div className="rounded-2xl bg-white/[0.08] px-3 py-2.5">
          <p className="text-xs text-milk/60">On time</p>
          <p className="text-lg font-medium text-milk">{pct(team.onTimeRate)}</p>
        </div>
        <div className="rounded-2xl bg-white/[0.08] px-3 py-2.5">
          <p className="text-xs text-milk/60">Approved first time</p>
          <p className="text-lg font-medium text-milk">{pct(team.firstTimeRate)}</p>
        </div>
      </div>
    </Tile>
  );
}

export function MySizesTile({ row }: { row: VelocityRow | undefined }) {
  const sizes = row ? [...TASK_SIZES].reverse().filter((z) => row.sizeMix[z] > 0) : [];
  const most = Math.max(1, ...sizes.map((z) => row!.sizeMix[z]));
  return (
    <Tile title="What you finished" testId="my-work">
      {!row || row.completed === 0 ? (
        <p className="text-sm text-mute">Nothing finished in this period yet.</p>
      ) : (
        <ul className="space-y-3">
          {sizes.map((z) => (
            <li key={z} className="grid grid-cols-[72px_1fr] items-center gap-3 text-sm" data-testid={`my-size-${z}`}>
              <span className="text-ink-2">{SIZE_META[z].label}</span>
              <InlineBar value={row.sizeMix[z]} max={most} label={`${row.sizeMix[z]} × ${SIZE_META[z].points}`} />
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}
