import { SIZE_META, TASK_SIZES, type TaskSize, type VelocityRow } from '@delegate/shared';
import { ChevronDown, Info, Layers, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { ColumnChart, InlineBar, StatTile } from '../components/charts';
import { DayPicker } from '../components/DayPicker';
import { useToast } from '../components/Toast';
import { Avatar, Button, Card, cx, EASE, Segmented, Select, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { pct } from '../lib/format';
import { PageHeader } from './AppShell';
import { useSizeTasks, useVelocity, useWorkspace } from './data';
import { sizeOptions } from './options';

/**
 * Insights (owner only: they compare teammates). The leaderboard ranks by points: finished tasks,
 * weighted by size, half for late or sent back. Every other number is plain: how many of their
 * tasks they finished, how many on time, how many passed the audit first time. Pick a date from the
 * calendar (or click a bar) to see that day; pick a size to compare people on that kind of work only.
 */

const points = (p: number) => (Number.isInteger(p) ? String(p) : p.toFixed(1));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const WINDOWS = ['7', '14', '30'] as const;

/** What each number means, in plain words (the "What these numbers mean" panel). */
const MEANINGS: Array<[string, string]> = [
  ['Points', 'Each finished task earns points by its size: Quick 1, Small 2, Medium 4, Large 8, Huge 16. Five video edits outweigh twenty-five phone calls (40 points against 25). Work that was late, or sent back for changes at the audit, earns half. The leaderboard is ranked by points.'],
  ['Finished', 'Of the tasks they had in this period (given to them, due, or still overdue), how many they finished: submitted with proof. Tasks blocked on someone else don’t count against them.'],
  ['On time', 'Of their tasks whose deadline has come, how many were finished by it. A task still not finished after its deadline counts as late. With no deadline, a fair time for the task’s size is the deadline. Time blocked on someone else doesn’t count.'],
  ['Approved first time', 'Of their finished tasks you’ve audited, how many you approved without sending them back.'],
  ['Open now', 'Tasks they still have to finish right now, with how many are overdue or blocked.'],
  ['Why the leader changes between 7, 14 and 30 days', 'Points add up over the period you pick. Someone who finished a lot this week can lead the 7-day view, while someone steady all month leads the 30-day view. Both are right for their period.'],
];

export default function VelocityPage({ embedded = false }: { embedded?: boolean }) {
  const ws = useWorkspace().data;
  const { config } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const days = (WINDOWS as readonly string[]).includes(params.get('days') ?? '') ? (params.get('days') as (typeof WINDOWS)[number]) : '14';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : null;
  const size = (TASK_SIZES as readonly string[]).includes(params.get('size') ?? '') ? (params.get('size') as TaskSize) : null;
  const isOwner = ws?.me.role === 'owner';
  const { data, isLoading, isPlaceholderData, error } = useVelocity(Number(days), { day, size, enabled: isOwner });
  const sizeTasks = useSizeTasks();
  const [how, setHow] = useState(false);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  const dates = data?.daily.map((d) => d.date) ?? [];
  const today = dates[dates.length - 1];
  const marked = useMemo(() => new Set(data?.activeDays ?? []), [data?.activeDays]);
  const dayLabel = (key: string) => {
    const label = new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return key === today ? `Today · ${label}` : key === dates[dates.length - 2] ? `Yesterday · ${label}` : label;
  };

  if (ws && !isOwner) return <Navigate to="/app" replace />;

  const windowPicker = <Segmented value={days} onChange={(v) => set({ days: v, day: null })} options={WINDOWS.map((w) => ({ value: w, label: `${w} days` }))} />;
  const intro = 'Who gets the most done, on time and to standard. Only you see this.';

  return (
    <div>
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4 sm:px-8">
          <p className="text-sm text-mute">{intro}</p>
          {windowPicker}
        </div>
      ) : (
        <PageHeader title="Velocity Pulse" subtitle={intro} actions={windowPicker} />
      )}

      {/* Which day (a calendar, or click a bar below) and which kind of work */}
      <div className="flex flex-wrap items-center gap-2 px-4 pb-4 sm:px-8">
        <DayPicker value={day} onChange={(d) => set({ day: d })} minDay={data?.firstDay} maxDay={today} today={today} marked={marked} emptyLabel={`All ${days} days`} data-testid="insights-day" />
        <Select
          size="sm"
          value={size ?? 'all'}
          onChange={(v) => set({ size: v === 'all' ? null : v })}
          options={[{ value: 'all', label: 'Every size of task', icon: <Layers className="size-4 text-mute" /> }, ...sizeOptions.map((o) => ({ ...o, label: `${o.label} tasks only` }))]}
          aria-label="Complexity"
          data-testid="insights-size"
        />
        {(isPlaceholderData || (isLoading && !!data)) && <Spinner className="size-4" />}
      </div>

      {error ? (
        <p className="px-8 text-sm text-mute">{error instanceof Error ? error.message : 'Insights could not be loaded.'}</p>
      ) : isLoading || !data || !ws ? (
        <div className="px-8">
          <Spinner />
        </div>
      ) : (
        <div className={cx('space-y-4 px-4 pb-12 transition-opacity sm:px-8', isPlaceholderData && 'opacity-60')}>
          {ws.features?.taskSize === false && (
            <p className="rounded-2xl border border-s-active/40 bg-s-active-soft px-4 py-3 text-sm text-s-active-ink" data-testid="size-migration-note">
              Task sizes aren’t being saved yet, so sizes are estimated from each task’s words. In Supabase → SQL Editor, run <span className="font-mono text-xs">supabase/migrations/20261122000000_task_size.sql</span>.
            </p>
          )}
          {ws.features?.taskSize !== false && data.estimated > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper px-4 py-3 text-sm" data-testid="estimated-note">
              <Sparkles className="size-4 shrink-0 text-mute" />
              <span className="min-w-0 flex-1 text-ink-2">
                {data.estimated} of these task{data.estimated === 1 ? ' has' : 's have'} no size, so Delegate estimated {data.estimated === 1 ? 'it' : 'them'} from the title. Save sizes for every older task so you can check and change them.
              </span>
              <Button
                size="sm"
                variant="outline"
                loading={sizeTasks.isPending}
                onClick={async () => {
                  try {
                    const r = await sizeTasks.mutateAsync();
                    toast.success(`Sized ${r.sized} task${r.sized === 1 ? '' : 's'}${r.method === 'ai' ? ' with AI' : ''}. Change any of them in the task panel.`);
                  } catch (e) {
                    toast.error(e);
                  }
                }}
                data-testid="size-tasks"
              >
                <Sparkles className="size-3.5" /> {config?.aiVerification ? 'Size them with AI' : 'Size them now'}
              </Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <StatTile
              label="Finished"
              value={data.team.assigned ? `${data.team.completed}/${data.team.assigned}` : data.team.completed}
              hint={`tasks · ${day ? dayLabel(day) : `last ${data.windowDays} days`}`}
              testId="kpi-completed"
            />
            <StatTile label="On time" value={pct(data.team.onTimeRate)} hint="finished by the deadline" />
            <StatTile label="Approved first time" value={pct(data.team.firstTimeRate)} hint="not sent back" />
            <StatTile label="Overdue now" value={data.team.overdueNow} hint="past the deadline" testId="kpi-overdue" />
            <StatTile label="Blocked now" value={data.team.blockedNow} hint="waiting on someone" />
            <StatTile label="To audit" value={data.team.awaitingAudit} hint="finished, not yet checked" />
          </div>

          <Card className="p-5 sm:p-6">
            <h2 className="text-[0.9375rem] font-medium">Tasks finished per day</h2>
            <p className="text-xs text-faint">Click a day, or pick any date above, to see that day’s numbers and leaderboard</p>
            <div className="mt-6">
              <ColumnChart
                title="Tasks finished per day"
                unit="finished"
                selected={day && dates.includes(day) ? dates.indexOf(day) : null}
                onSelect={(i) => set({ day: i === null ? null : dates[i]! })}
                data={data.daily.map((d) => {
                  const date = new Date(`${d.date}T12:00:00Z`);
                  return {
                    label: date.toLocaleDateString('en-GB', { day: 'numeric', timeZone: 'UTC' }),
                    tooltipLabel: `${date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} · ${plural(d.points, 'point')}`,
                    value: d.completed,
                  };
                })}
              />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-3 pt-5 sm:px-6">
              <div>
                <h2 className="text-[0.9375rem] font-medium">Team leaderboard</h2>
                <p className="text-xs text-faint" data-testid="leaderboard-scope">
                  Ranked by points: finished work, bigger tasks worth more
                  {day ? ` · ${dayLabel(day)}` : ` · last ${days} days`}
                  {size ? ` · ${SIZE_META[size].label} tasks only` : ''}
                </p>
              </div>
              <button onClick={() => setHow((v) => !v)} aria-expanded={how} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-mute transition-colors hover:bg-ink/[0.05] hover:text-ink" data-testid="how-scored">
                <Info className="size-3.5" /> What these numbers mean <ChevronDown className={cx('size-3.5 transition-transform', how && 'rotate-180')} />
              </button>
            </div>
            <AnimatePresence initial={false}>
              {how && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: EASE }} className="overflow-hidden">
                  <dl className="mx-5 mb-4 grid gap-x-8 gap-y-3 rounded-2xl bg-milk-2/70 px-4 py-4 text-[0.8125rem] leading-relaxed text-ink-2 sm:mx-6 md:grid-cols-2" data-testid="how-scored-text">
                    {MEANINGS.map(([term, meaning]) => (
                      <div key={term}>
                        <dt className="font-medium text-ink">{term}</dt>
                        <dd>{meaning}</dd>
                      </div>
                    ))}
                  </dl>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm" data-testid="velocity-table">
                <thead>
                  <tr className="border-y border-line text-left text-xs text-faint">
                    <th className="px-5 py-2.5 font-normal sm:px-6">#</th>
                    <th className="py-2.5 font-normal">Person</th>
                    <th className="w-[24%] py-2.5 font-normal" title="Finished tasks by size: Quick 1, Small 2, Medium 4, Large 8, Huge 16; half when late or sent back">
                      Points
                    </th>
                    <th className="py-2.5 text-right font-normal" title="Of the tasks they had in this period">
                      Finished
                    </th>
                    <th className="py-2.5 pl-8 text-right font-normal" title="Finished by the deadline; unfinished after it counts as late">
                      On time
                    </th>
                    <th className="py-2.5 text-right font-normal" title="Approved at the audit without being sent back">
                      Approved first time
                    </th>
                    <th className="px-5 py-2.5 text-right font-normal sm:px-6">Open now</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => {
                    const top = data.rows[0]?.points ?? 0;
                    const ranked = r.points > 0;
                    return (
                      <tr key={r.userId} className="border-b border-line last:border-0" data-testid="leaderboard-row" data-user={r.userId}>
                        <td className={cx('px-5 py-3 tabular-nums sm:px-6', i < 3 && ranked ? 'font-semibold' : 'text-faint')}>{ranked ? i + 1 : '—'}</td>
                        <td className="py-3">
                          <span className="flex items-center gap-2.5">
                            <Avatar name={r.fullName} src={r.avatarUrl} size={26} />
                            <span className="font-medium">{r.fullName}</span>
                          </span>
                        </td>
                        <td className="py-3 pr-6" title={sizeBreakdown(r)}>
                          {ranked ? (
                            <InlineBar value={r.points} max={top} label={points(r.points)} />
                          ) : (
                            <span className="text-xs text-faint">{r.assigned ? 'Nothing finished yet' : day ? 'No tasks this day' : 'No tasks in this period'}</span>
                          )}
                        </td>
                        <td className="py-3 text-right tabular-nums" data-testid="row-finished">
                          {r.assigned || r.completed ? (
                            <>
                              <span className="block">
                                {r.completed} <span className="text-faint">of {Math.max(r.assigned, r.completed)}</span>
                              </span>
                              {r.assigned > r.completed && <span className="block text-[0.6875rem] text-faint">{r.assigned - r.completed} not finished</span>}
                            </>
                          ) : (
                            <span className="text-faint">—</span>
                          )}
                        </td>
                        <td className="py-3 pl-8 text-right tabular-nums" data-testid="row-on-time">
                          <span className="block">{pct(r.onTimeRate)}</span>
                          {r.onTimeOf > 0 && <span className="block text-[0.6875rem] text-faint">{r.onTime} of {r.onTimeOf}</span>}
                        </td>
                        <td className="py-3 text-right tabular-nums">{pct(r.firstTimeRate)}</td>
                        <td className="px-5 py-3 text-right tabular-nums sm:px-6">
                          {r.openNow}
                          {r.overdueNow > 0 && <span className="ml-1.5 rounded-full bg-s-open-soft px-1.5 py-0.5 text-[0.6875rem] text-s-open-ink">{r.overdueNow} overdue</span>}
                          {r.blockedNow > 0 && <span className="ml-1.5 rounded-full bg-s-active-soft px-1.5 py-0.5 text-[0.6875rem] text-s-active-ink">{r.blockedNow} blocked</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

        </div>
      )}
    </div>
  );
}

/** "2 Large · 1 Medium": what their points are made of. */
function sizeBreakdown(row: VelocityRow) {
  const parts = [...TASK_SIZES].reverse().filter((z) => row.sizeMix[z] > 0);
  return parts.length ? parts.map((z) => `${row.sizeMix[z]} ${SIZE_META[z].label}`).join(' · ') : undefined;
}
