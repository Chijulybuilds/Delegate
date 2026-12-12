import { SIZE_META, TASK_SIZES, type VelocityResponse, type VelocityRow, type WorkStages } from '@delegate/shared';
import { Trophy } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { Donut, SegmentedBar, type BarPart } from '../components/charts';
import { Avatar, cx, EASE } from '../components/ui';
import { hours, pct } from '../lib/format';

/*
 * Insights, as agreed with the owner's sketch:
 *   three numbers (each compared with the period before) · where the tasks are now (a ring) ·
 *   on time, person by person · who's leading · progress over time.
 * Team members get the same kind of picture of their own work: four numbers, where their tasks
 * are, how well (on time, approved first time), what earned their points, and progress.
 */

const points = (p: number) => (Number.isInteger(p) ? String(p) : p.toFixed(1));

/** Where tasks are, in the board's own colours (the lanes people already know). */
export function stageParts(s: WorkStages): BarPart[] {
  return [
    { key: 'audited', label: 'Done (executed and audited)', value: s.audited, color: 'var(--chart-audited)' },
    { key: 'executed', label: 'Done, to check', value: s.executed, color: 'var(--chart-executed)' },
    { key: 'in-motion', label: 'In motion', value: s.inMotion, color: 'var(--chart-in-motion)' },
    { key: 'blocked', label: 'Blocked events', value: s.blocked, color: 'var(--chart-blocked)' },
    { key: 'not-started', label: 'Not started', value: s.notStarted, color: 'var(--chart-not-started)' },
  ];
}

/** A card: rounded, roomy, a small title and its content. */
export function Tile({ title, aside, children, className, testId }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={cx('flex min-w-0 flex-col rounded-[1.375rem] border border-line bg-paper p-5 shadow-[var(--shadow-card)] sm:p-6', className)} data-testid={testId}>
      {title && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[0.9375rem] font-medium">{title}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

function Person({ row, size = 26, children }: { row: Pick<VelocityRow, 'fullName' | 'avatarUrl'>; size?: number; children?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={row.fullName} src={row.avatarUrl} size={size} />
      <span className="truncate text-sm font-medium">{row.fullName}</span>
      {children}
    </span>
  );
}

/** "▲ 3 more than the 14 days before", green when it's better, red when it's worse. */
function Change({ text, tone }: { text: string; tone: 'good' | 'bad' | 'same' }) {
  return <p className={cx('mt-2 text-[0.6875rem] leading-snug sm:text-xs', tone === 'good' ? 'text-s-done-ink' : tone === 'bad' ? 'text-s-open-ink' : 'text-faint')}>{text}</p>;
}

/** The comparison lines under the top numbers. */
export function changes(data: VelocityResponse, before: string) {
  const { team, previous } = data;
  const diff = team.completed - previous.completed;
  const nothingBefore = previous.completed === 0 && previous.assigned === 0;
  const finished = nothingBefore
    ? { text: 'Nothing to compare with yet', tone: 'same' as const }
    : diff > 0 ? { text: `▲ ${diff} more than ${before}`, tone: 'good' as const } : diff < 0 ? { text: `▼ ${-diff} fewer than ${before}`, tone: 'bad' as const } : { text: `Same as ${before}`, tone: 'same' as const };
  const pd = Math.round((team.points - (previous.points ?? 0)) * 10) / 10;
  const morePoints = nothingBefore
    ? { text: 'Nothing to compare with yet', tone: 'same' as const }
    : pd > 0 ? { text: `▲ ${points(pd)} more than ${before}`, tone: 'good' as const } : pd < 0 ? { text: `▼ ${points(-pd)} fewer than ${before}`, tone: 'bad' as const } : { text: `Same as ${before}`, tone: 'same' as const };
  let onTime: { text: string; tone: 'good' | 'bad' | 'same' };
  if (team.onTimeRate === null || previous.onTimeRate === null) onTime = { text: 'Nothing to compare with yet', tone: 'same' };
  else {
    const d = Math.round((team.onTimeRate - previous.onTimeRate) * 100);
    onTime = d > 0 ? { text: `▲ ${d}% vs ${before}`, tone: 'good' } : d < 0 ? { text: `▼ ${-d}% vs ${before}`, tone: 'bad' } : { text: `Same as ${before}`, tone: 'same' };
  }
  return { finished, onTime, points: morePoints };
}

/* --------------------------------------------------------------------------- owner */

const CARD = 'rounded-[1.125rem] border border-line bg-paper p-3 shadow-[var(--shadow-card)] sm:rounded-[1.375rem] sm:p-6';
const BIG = 'mt-1 text-[1.625rem] font-medium leading-none tracking-display sm:mt-1.5 sm:text-[2.5rem]';

/** One big number: its label, the number (with "of N" when there is one) and a line under it. */
function NumberCard({ label, value, of, under, alarm, testId, children }: { label: string; value: ReactNode; of?: number; under: ReactNode; alarm?: boolean; testId: string; children?: ReactNode }) {
  return (
    <section className={CARD} data-testid={testId}>
      <p className="text-xs text-mute sm:text-[0.8125rem]">{label}</p>
      <p className={cx(BIG, alarm && 'text-s-open-ink')}>
        {value}
        {!!of && <span className="ml-1 text-[0.9375rem] tracking-normal text-faint sm:ml-1.5 sm:text-[1.375rem]">of {of}</span>}
      </p>
      {children}
      {under}
    </section>
  );
}

const overdueLine = (n: number) => <p className="mt-2 text-[0.6875rem] leading-snug text-faint sm:text-xs">{n ? 'past the deadline, not finished' : 'nothing is late'}</p>;

/** Tasks finished · On time · Overdue right now. Three across, on phones too. */
export function TopNumbers({ data, scope, before }: { data: VelocityResponse; scope: string; before: string }) {
  const { team } = data;
  const c = changes(data, before);
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-4">
      <NumberCard label="Tasks finished" value={team.completed} of={team.assigned} under={<Change {...c.finished} />} testId="kpi-completed">
        <span className="sr-only">{scope}</span>
      </NumberCard>
      <NumberCard label="On time" value={pct(team.onTimeRate)} under={<Change {...c.onTime} />} testId="kpi-on-time" />
      <NumberCard label="Overdue now" value={team.overdueNow} alarm={team.overdueNow > 0} under={overdueLine(team.overdueNow)} testId="kpi-overdue" />
    </div>
  );
}

export function WhereTile({ data, scope, personal = false }: { data: VelocityResponse; scope: string; personal?: boolean }) {
  const title = personal ? 'Where my tasks are now' : 'Where the tasks are now';
  return (
    <Tile title={title} aside={<span className="text-xs text-faint" data-testid="leaderboard-scope">{scope}</span>} testId="section-team">
      <div className="flex flex-1 items-center [&>*]:w-full">
        <Donut title={title} parts={stageParts(data.team.stages)} empty="No tasks in this period." />
      </div>
      {data.team.stages.blocked > 0 && (
        <p className="mt-4 text-xs text-faint">
          {personal ? 'Each time one of your tasks became blocked during this period is counted here.' : 'Each time a task became blocked during this period is counted here; blocked work does not count against anyone in “Tasks finished”.'}
        </p>
      )}
    </Tile>
  );
}

/** Always a definite colour, by the percentage shown: 0–20 red, 21–50 amber, 51–80 blue, 81–100 green. */
const ON_TIME_BANDS = [
  { upTo: 20, label: '0–20%', color: 'var(--chart-not-started)' },
  { upTo: 50, label: '21–50%', color: 'var(--chart-in-motion)' },
  { upTo: 80, label: '51–80%', color: 'var(--chart-audited)' },
  { upTo: 100, label: '81–100%', color: 'var(--chart-executed)' },
];
function onTimeColour(r: VelocityRow) {
  const percent = Math.round((r.onTimeRate ?? 0) * 100);
  return ON_TIME_BANDS.find((b) => percent <= b.upTo)!.color;
}

export function OnTimeTile({ data }: { data: VelocityResponse }) {
  const timed = data.rows.filter((r) => r.onTimeOf > 0).sort((a, b) => (b.onTimeRate ?? 0) - (a.onTimeRate ?? 0) || b.onTimeOf - a.onTimeOf);
  return (
    <Tile
      title="On time"
      aside={
        <span className="flex flex-wrap justify-end gap-x-2.5 gap-y-1" data-testid="on-time-legend">
          {ON_TIME_BANDS.map((b) => (
            <span key={b.label} className="inline-flex items-center gap-1 text-[0.6875rem] text-mute">
              <span className="size-2 rounded-[2px]" style={{ background: b.color }} />
              {b.label}
            </span>
          ))}
        </span>
      }
      testId="section-on-time"
    >
      {timed.length === 0 ? (
        <p className="text-sm text-mute">No deadlines have come yet.</p>
      ) : (
        <ul className="-mr-2 max-h-[260px] space-y-3.5 overflow-y-auto pr-2" data-testid="on-time-rows">
          {timed.map((r) => (
            <li key={r.userId} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,150px)_1fr_auto]" data-testid="on-time-row">
              <Person row={r} />
              <span className="h-2 overflow-hidden rounded-full bg-milk-2" role="img" aria-label={`${r.fullName}: ${pct(r.onTimeRate)} on time, ${r.onTime} of ${r.onTimeOf}`}>
                <span
                  className="block h-full rounded-full transition-[width] duration-700"
                  style={{ width: `${Math.max(3, (r.onTimeRate ?? 0) * 100)}%`, background: onTimeColour(r) }}
                  data-testid="on-time-bar"
                  data-band={ON_TIME_BANDS.find((b) => Math.round((r.onTimeRate ?? 0) * 100) <= b.upTo)!.label}
                />
              </span>
              <span className="w-[88px] text-right text-sm tabular-nums">
                <span className="font-medium">{pct(r.onTimeRate)}</span> <span className="text-[0.6875rem] text-faint">({r.onTime} of {r.onTimeOf})</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

export function LeadersTile({ data }: { data: VelocityResponse }) {
  // Everyone who had work in this period, most points first; those who finished nothing stay on the list.
  const rows = data.rows.filter((r) => r.assigned > 0 || r.completed > 0);
  return (
    <Tile title="Who’s leading" aside={<span className="hidden text-xs text-faint sm:inline">Bigger tasks earn more points</span>} testId="section-leaders">
      {rows.length === 0 ? (
        <p className="text-sm text-mute">No tasks in this period yet.</p>
      ) : (
        <div className="-mx-5 overflow-x-auto sm:-mx-6">
          <table className="w-full min-w-[520px] text-sm" data-testid="leaders-table">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th className="py-2.5 pl-5 pr-2 font-normal sm:pl-6">#</th>
                <th className="py-2.5 font-normal">Name</th>
                <th className="py-2.5 text-right font-normal">Points</th>
                <th className="py-2.5 text-right font-normal">Tasks finished</th>
                <th className="py-2.5 pl-4 pr-5 text-right font-normal sm:pr-6">Approved first time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const lead = i === 0 && r.points > 0;
                return (
                  <tr key={r.userId} className={cx('border-b border-line last:border-0', lead && 'bg-[color-mix(in_srgb,var(--chart-in-motion)_8%,transparent)]')} data-testid="podium-card">
                    <td className={cx('py-3 pl-5 pr-2 tabular-nums sm:pl-6', r.points > 0 ? 'font-semibold' : 'text-faint')}>{r.points > 0 ? i + 1 : '—'}</td>
                    <td className="py-3">
                      <Person row={r}>{lead && <Trophy className="size-4 shrink-0 text-[var(--chart-in-motion)]" aria-label="Leading" />}</Person>
                    </td>
                    <td className="py-3 text-right font-semibold tabular-nums" data-testid="points-row">
                      {points(r.points)}
                    </td>
                    <td className="py-3 text-right tabular-nums" data-testid="row-finished">
                      {r.completed} <span className="text-faint">of {Math.max(r.assigned, r.completed)}</span>
                    </td>
                    <td className="py-3 pl-4 pr-5 text-right tabular-nums sm:pr-6">{pct(r.firstTimeRate)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Tile>
  );
}

/* --------------------------------------------------------------------------- member */

/** A team member's four numbers, each against the period before: finished, points, on time, overdue now. */
export function MyNumbers({ data, scope, before }: { data: VelocityResponse; scope: string; before: string }) {
  const { team } = data;
  const c = changes(data, before);
  return (
    <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4" data-testid="my-tiles">
      <NumberCard label="Tasks finished" value={team.completed} of={team.assigned} under={<Change {...c.finished} />} testId="kpi-completed">
        <span className="sr-only">{scope}</span>
      </NumberCard>
      <NumberCard label="Points" value={points(team.points)} under={<Change {...c.points} />} testId="kpi-points" />
      <NumberCard label="On time" value={pct(team.onTimeRate)} under={<Change {...c.onTime} />} testId="kpi-on-time" />
      <NumberCard label="Overdue now" value={team.overdueNow} alarm={team.overdueNow > 0} under={overdueLine(team.overdueNow)} testId="kpi-overdue" />
    </div>
  );
}

/** One measure as a headline percentage with its parts as a bar underneath (hover a part for its count). */
function Measure({ title, rate, detail, parts, empty, testId }: { title: string; rate: number | null; detail: string; parts: BarPart[]; empty: string; testId: string }) {
  return (
    <div data-testid={testId}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-sm text-ink-2">{title}</h3>
        <p className="tabular-nums">
          <span className="text-xl font-semibold">{pct(rate)}</span>
          {rate !== null && <span className="ml-1.5 text-xs text-faint">{detail}</span>}
        </p>
      </div>
      <SegmentedBar title={title} parts={parts} empty={empty} />
    </div>
  );
}

/** How well: on time (and what happened to the rest), approved first time, and how long a task takes. */
export function HowWellTile({ data }: { data: VelocityResponse }) {
  const r = data.rows[0];
  if (!r) return null;
  const sentBack = Math.max(0, r.checked - r.firstTime);
  const waiting = Math.max(0, r.completed - r.checked);
  return (
    <Tile title="How well" testId="my-quality">
      <div className="space-y-6">
        <Measure
          title="On time"
          rate={r.onTimeRate}
          detail={`${r.onTime} of ${r.onTimeOf} deadlines met`}
          parts={[
            { key: 'on-time', label: 'On time', value: r.onTime, color: 'var(--chart-executed)' },
            { key: 'late-done', label: 'Finished late', value: r.lateDone, color: 'var(--chart-in-motion)', ink: 'dark' },
            { key: 'late-open', label: 'Late, not finished', value: r.lateOpen, color: 'var(--chart-not-started)' },
          ]}
          empty="No deadlines have come yet."
          testId="my-on-time"
        />
        <Measure
          title="Approved first time"
          rate={r.firstTimeRate}
          detail={`${r.firstTime} of ${r.checked} checked`}
          parts={[
            { key: 'first-time', label: 'Approved first time', value: r.firstTime, color: 'var(--chart-audited)' },
            { key: 'sent-back', label: 'Sent back for changes', value: sentBack, color: 'var(--chart-in-motion)', ink: 'dark' },
          ]}
          empty={waiting ? 'None of your finished tasks has been checked yet.' : 'Nothing checked yet.'}
          testId="my-first-time"
        />
        <dl className="grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm">
          <div>
            <dt className="text-xs text-faint">Average time to finish a task</dt>
            <dd className="mt-0.5 font-semibold tabular-nums" data-testid="my-avg-time">
              {hours(r.avgHoursToGreen)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-faint">Waiting for a check</dt>
            <dd className="mt-0.5 font-semibold tabular-nums">{data.team.awaitingAudit}</dd>
          </div>
        </dl>
      </div>
    </Tile>
  );
}

/** What earned my points: one bar per task size (biggest first), as long as the points it earned. */
export function PointsTile({ data }: { data: VelocityResponse }) {
  const r = data.rows[0];
  const [hover, setHover] = useState<string | null>(null);
  if (!r) return null;
  const sizes = [...TASK_SIZES].reverse();
  const top = Math.max(0, ...sizes.map((z) => r.sizePoints?.[z] ?? 0));
  const total = data.team.points;
  return (
    <Tile title="What earned my points" aside={<span className="text-xs text-faint">{points(total)} from {r.completed} task{r.completed === 1 ? '' : 's'}</span>} testId="my-points">
      {r.completed === 0 ? (
        <p className="text-sm text-mute">Finish a task to earn points. Bigger tasks earn more.</p>
      ) : (
        <ul className="space-y-3" role="list" aria-label="Points by task size">
          {sizes.map((z) => {
            const n = r.sizeMix[z] ?? 0;
            const earned = r.sizePoints?.[z] ?? 0;
            const on = hover === z;
            return (
              <li
                key={z}
                className={cx('relative grid grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-1.5 py-1 transition-colors sm:grid-cols-[96px_minmax(0,1fr)_auto]', on && 'bg-ink/[0.04]', !n && 'opacity-60')}
                onMouseEnter={() => setHover(z)}
                onMouseLeave={() => setHover(null)}
                data-testid="points-size-row"
                data-size={z}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{SIZE_META[z].label}</span>
                  <span className="block text-[0.6875rem] text-faint">{SIZE_META[z].points} pt{SIZE_META[z].points === 1 ? '' : 's'} each</span>
                </span>
                <span className="h-2.5 rounded-full bg-milk-2" role="img" aria-label={`${SIZE_META[z].label}: ${n} finished, ${points(earned)} points`}>
                  <motion.span
                    className="block h-full rounded-full bg-ink"
                    initial={{ width: 0 }}
                    animate={{ width: earned && top ? `${Math.max(4, (earned / top) * 100)}%` : '0%' }}
                    transition={{ duration: 0.7, ease: EASE }}
                    style={{ opacity: hover === null || on ? 1 : 0.4 }}
                  />
                </span>
                <span className="w-[72px] text-right tabular-nums">
                  {n ? (
                    <>
                      <span className="block text-sm">
                        <span className="font-semibold">{points(earned)}</span> <span className="text-[0.6875rem] text-faint">{earned === 1 ? 'pt' : 'pts'}</span>
                      </span>
                      <span className="block text-[0.6875rem] text-faint">
                        {n} task{n === 1 ? '' : 's'}
                      </span>
                    </>
                  ) : (
                    <span className="text-sm text-faint">—</span>
                  )}
                </span>
                {on && n > 0 && (
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-milk shadow-[var(--shadow-float)]">
                    {n} {SIZE_META[z].label} task{n === 1 ? '' : 's'} · {points(earned)} points
                    {earned < n * SIZE_META[z].points && <span className="text-milk/60"> (some late or sent back: half)</span>}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-faint">A task finished late, or sent back for changes, earns half.</p>
    </Tile>
  );
}
