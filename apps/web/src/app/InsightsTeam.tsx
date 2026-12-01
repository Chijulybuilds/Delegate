import type { VelocityResponse, VelocityRow, WorkStages } from '@delegate/shared';
import { Trophy } from 'lucide-react';
import type { ReactNode } from 'react';
import { Donut, type BarPart } from '../components/charts';
import { Avatar, cx } from '../components/ui';
import { pct } from '../lib/format';

/*
 * Insights, as agreed with the owner's sketch:
 *   three numbers (each compared with the period before) · where the tasks are now (a ring) ·
 *   on time, person by person · who's leading · progress over time.
 * Team members get a plain list of their own numbers.
 */

const points = (p: number) => (Number.isInteger(p) ? String(p) : p.toFixed(1));

/** Where tasks are, in the board's own colours (the lanes people already know). */
export function stageParts(s: WorkStages): BarPart[] {
  return [
    { key: 'audited', label: 'Done (executed and audited)', value: s.audited, color: 'var(--chart-audited)' },
    { key: 'executed', label: 'Done, to check', value: s.executed, color: 'var(--chart-executed)' },
    { key: 'in-motion', label: 'In motion', value: s.inMotion, color: 'var(--chart-in-motion)' },
    { key: 'blocked', label: 'Blocked', value: s.blocked, color: 'var(--chart-blocked)' },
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
  let onTime: { text: string; tone: 'good' | 'bad' | 'same' };
  if (team.onTimeRate === null || previous.onTimeRate === null) onTime = { text: 'Nothing to compare with yet', tone: 'same' };
  else {
    const d = Math.round((team.onTimeRate - previous.onTimeRate) * 100);
    onTime = d > 0 ? { text: `▲ ${d}% vs ${before}`, tone: 'good' } : d < 0 ? { text: `▼ ${-d}% vs ${before}`, tone: 'bad' } : { text: `Same as ${before}`, tone: 'same' };
  }
  return { finished, onTime };
}

/* --------------------------------------------------------------------------- owner */

/** Tasks finished · On time · Overdue right now. Three across, on phones too. */
export function TopNumbers({ data, scope, before }: { data: VelocityResponse; scope: string; before: string }) {
  const { team } = data;
  const c = changes(data, before);
  const card = 'rounded-[1.125rem] border border-line bg-paper p-3 shadow-[var(--shadow-card)] sm:rounded-[1.375rem] sm:p-6';
  const big = 'mt-1 text-[1.625rem] font-medium leading-none tracking-display sm:mt-1.5 sm:text-[2.5rem]';
  const label = 'text-xs text-mute sm:text-[0.8125rem]';
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-4">
      <section className={card} data-testid="kpi-completed">
        <p className={label}>Tasks finished</p>
        <p className={big}>
          {team.completed}
          {team.assigned > 0 && <span className="ml-1 text-[0.9375rem] tracking-normal text-faint sm:ml-1.5 sm:text-[1.375rem]">of {team.assigned}</span>}
        </p>
        <span className="sr-only">{scope}</span>
        <Change {...c.finished} />
      </section>
      <section className={card} data-testid="kpi-on-time">
        <p className={label}>On time</p>
        <p className={big}>{pct(team.onTimeRate)}</p>
        <Change {...c.onTime} />
      </section>
      <section className={card} data-testid="kpi-overdue">
        <p className={label}>Overdue now</p>
        <p className={cx(big, team.overdueNow > 0 && 'text-s-open-ink')}>{team.overdueNow}</p>
        <p className="mt-2 text-[0.6875rem] leading-snug text-faint sm:text-xs">{team.overdueNow ? 'past the deadline, not finished' : 'nothing is late'}</p>
      </section>
    </div>
  );
}

export function WhereTile({ data, scope }: { data: VelocityResponse; scope: string }) {
  return (
    <Tile title="Where the tasks are now" aside={<span className="text-xs text-faint" data-testid="leaderboard-scope">{scope}</span>} testId="section-team">
      <Donut title="Where the tasks are now" parts={stageParts(data.team.stages)} empty="No tasks in this period." />
      {data.team.stages.blocked > 0 && <p className="mt-4 text-xs text-faint">Blocked tasks are waiting on someone else, so they aren’t counted against anyone in “Tasks finished”.</p>}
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

/** A team member's own numbers, as a plain list. */
export function MyList({ data, scope, before }: { data: VelocityResponse; scope: string; before: string }) {
  const { team } = data;
  const c = changes(data, before);
  const items: Array<[string, ReactNode, ReactNode?]> = [
    ['Tasks finished', team.assigned ? `${team.completed} of ${team.assigned}` : team.completed, <span className={c.finished.tone === 'good' ? 'text-s-done-ink' : c.finished.tone === 'bad' ? 'text-s-open-ink' : 'text-faint'}>{c.finished.text}</span>],
    ['Points', points(team.points), <span className="text-faint">bigger tasks earn more</span>],
    ['On time', pct(team.onTimeRate)],
    ['Approved first time', pct(team.firstTimeRate)],
    ['Overdue right now', <span className={team.overdueNow ? 'text-s-open-ink' : undefined}>{team.overdueNow}</span>],
    ['Waiting for a check', team.awaitingAudit],
  ];
  return (
    <div className="max-w-xl overflow-hidden rounded-[1.375rem] border border-line bg-paper shadow-[var(--shadow-card)]" data-testid="my-tiles">
      <p className="border-b border-line px-5 py-3 text-xs text-faint" data-testid="leaderboard-scope">
        {scope}
      </p>
      <ul className="divide-y divide-line">
        {items.map(([label, value, note], i) => (
          <li key={label} className="flex items-center justify-between gap-4 px-5 py-3.5" data-testid={i === 0 ? 'kpi-completed' : undefined}>
            <span className="min-w-0">
              <span className="block text-[0.9375rem] text-ink-2">{label}</span>
              {note && <span className="block text-xs">{note}</span>}
              {i === 0 && <span className="sr-only">{scope}</span>}
            </span>
            <span className="text-lg font-semibold tabular-nums">{value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
