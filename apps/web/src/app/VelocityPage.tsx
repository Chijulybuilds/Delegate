import { SIZE_META, TASK_SIZES, type TaskSize, type VelocityResponse, type VelocityRow } from '@delegate/shared';
import { ChevronDown, Info, Layers, Sparkles, Sunrise, Table2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ColumnChart, InlineBar } from '../components/charts';
import { DayPicker } from '../components/DayPicker';
import { useToast } from '../components/Toast';
import { Avatar, Button, cx, EASE, Modal, Segmented, Select, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { pct } from '../lib/format';
import { useSizeTasks, useVelocity, useWorkspace } from './data';
import { HowWellTile, LeadersTile, MyNumbers, OnTimeTile, PointsTile, Tile, TopNumbers, WhereTile } from './InsightsTeam';
import { sizeOptions } from './options';
import StandupPage from './StandupPage';

/**
 * Insights, on one screen. The owner sees the team: how it's doing and where its tasks are, who's
 * leading, everyone's points, who's on time, and tasks finished per day. Team members see their
 * own work only: their numbers, where their tasks are, how well, what earned their points, progress.
 * The full table ("All numbers") and the morning brief open on top.
 * Pick a period, a day (calendar, or click a bar) or a size of task; everything follows.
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

/** The same numbers, explained to a team member about their own work. */
const MY_MEANINGS: Array<[string, string]> = [
  ['Points', 'Each task you finish earns points by its size: Quick 1, Small 2, Medium 4, Large 8, Huge 16. A task finished late, or sent back for changes at the audit, earns half.'],
  ['Tasks finished', 'Of the tasks you had in this period (given to you, due, or still overdue), how many you finished: submitted with proof. Tasks blocked on someone else don’t count against you.'],
  ['On time', 'Of your tasks whose deadline has come, how many you finished by it. A task still not finished after its deadline counts as late. Time blocked on someone else doesn’t count.'],
  ['Approved first time', 'Of your finished tasks that have been checked, how many were approved without being sent back.'],
  ['Who sees this', 'Only you and your workspace owner. Your teammates don’t see your numbers, and you don’t see theirs.'],
];

export default function VelocityPage({ openBrief = false }: { openBrief?: boolean }) {
  const ws = useWorkspace().data;
  const [params, setParams] = useSearchParams();
  const days = (WINDOWS as readonly string[]).includes(params.get('days') ?? '') ? (params.get('days') as (typeof WINDOWS)[number]) : '14';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : null;
  const size = (TASK_SIZES as readonly string[]).includes(params.get('size') ?? '') ? (params.get('size') as TaskSize) : null;
  const isOwner = ws?.me.role === 'owner';
  // The owner sees the whole team; everyone else sees only their own work.
  const personal = !!ws && !isOwner;
  const { data, isLoading, isPlaceholderData, error } = useVelocity(Number(days), { day, size, enabled: !!ws });
  const [numbers, setNumbers] = useState(false);
  const [brief, setBrief] = useState(openBrief);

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
  const scope = `${day ? dayLabel(day) : `last ${days} days`}${size ? ` · ${SIZE_META[size].label} tasks only` : ''}`;
  const before = day ? 'the day before' : `the ${days} days before`;

  const progress = data && (
    <Tile title="Progress over time" aside={<span className="hidden text-xs text-faint sm:inline">{personal ? 'Tasks you finished each day · click a day' : 'Tasks finished each day · click a day to see just that day'}</span>} testId="per-day">
      <ColumnChart
        title="Tasks finished per day"
        unit="finished"
        height={personal ? 250 : 170}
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
    </Tile>
  );

  return (
    <div className="px-4 pb-10 sm:px-8">
      {/* One row of controls: the period, a day, a size of task; and the extras that open on top. */}
      <div className="mb-3 flex flex-wrap items-center gap-2 sm:mb-4">
        <Segmented value={days} onChange={(v) => set({ days: v, day: null })} options={WINDOWS.map((w) => ({ value: w, label: `${w} days` }))} />
        <DayPicker value={day} onChange={(d) => set({ day: d })} minDay={data?.firstDay} maxDay={today} today={today} marked={marked} emptyLabel={`All ${days} days`} data-testid="insights-day" />
        <Select
          size="sm"
          value={size ?? 'all'}
          onChange={(v) => set({ size: v === 'all' ? null : v })}
          options={[{ value: 'all', label: 'Every size', icon: <Layers className="size-4 text-mute" /> }, ...sizeOptions.map((o) => ({ ...o, label: `${o.label} only` }))]}
          aria-label="Size of task"
          data-testid="insights-size"
        />
        {(isPlaceholderData || (isLoading && !!data)) && <Spinner className="size-4" />}
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setNumbers(true)} aria-label={personal ? 'What these mean' : 'All numbers'} data-testid="all-numbers">
            <Table2 className="size-3.5" /> <span className="hidden sm:inline">{personal ? 'What these mean' : 'All numbers'}</span>
          </Button>
          {isOwner && (
            <Button size="sm" variant="outline" onClick={() => setBrief(true)} aria-label="Morning brief" data-testid="morning-brief">
              <Sunrise className="size-3.5" /> <span className="hidden sm:inline">Morning brief</span>
            </Button>
          )}
        </span>
      </div>

      {error ? (
        <p className="text-sm text-mute">{error instanceof Error ? error.message : 'Insights could not be loaded.'}</p>
      ) : isLoading || !data || !ws ? (
        <Spinner />
      ) : personal ? (
        <div className={cx('space-y-4 transition-opacity', isPlaceholderData && 'opacity-60')}>
          <MyNumbers data={data} scope={scope} before={before} />
          <div className="grid gap-4 lg:grid-cols-2">
            <WhereTile data={data} scope={scope} personal />
            <HowWellTile data={data} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <PointsTile data={data} />
            {progress}
          </div>
        </div>
      ) : (
        <div className={cx('space-y-4 transition-opacity', isPlaceholderData && 'opacity-60')}>
          <TopNumbers data={data} scope={scope} before={before} />
          <div className="grid gap-4 lg:grid-cols-2">
            <WhereTile data={data} scope={scope} />
            <OnTimeTile data={data} />
          </div>
          <LeadersTile data={data} />
          {progress}
        </div>
      )}

      <Modal open={numbers} onClose={() => setNumbers(false)} title={personal ? 'What these numbers mean' : 'All numbers'} description={personal ? undefined : `Everyone, ${scope}`} width="max-w-5xl">
        {data && <AllNumbers data={data} personal={personal} day={day} />}
      </Modal>
      {isOwner && (
        <Modal open={brief} onClose={() => setBrief(false)} title="Morning brief" description="What happened yesterday and what needs you today" width="max-w-3xl">
          <div className="-mx-4 max-h-[70vh] overflow-y-auto sm:-mx-8">
            <StandupPage embedded />
          </div>
        </Modal>
      )}
    </div>
  );
}

/** The full table (owner), and what every number means. Sizes nobody set can be saved from here. */
function AllNumbers({ data, personal, day }: { data: VelocityResponse; personal: boolean; day: string | null }) {
  const ws = useWorkspace().data;
  const { config } = useAuth();
  const toast = useToast();
  const sizeTasks = useSizeTasks();
  const [how, setHow] = useState(personal);
  const meanings = personal ? MY_MEANINGS : MEANINGS;
  return (
    <div className="-mx-6 max-h-[70vh] space-y-4 overflow-y-auto px-6 sm:-mx-7 sm:px-7">
      {!personal && ws?.features?.taskSize === false && (
        <p className="rounded-2xl border border-s-active/40 bg-s-active-soft px-4 py-3 text-sm text-s-active-ink" data-testid="size-migration-note">
          Task sizes aren’t being saved yet. In Supabase → SQL Editor, run <span className="font-mono text-xs">supabase/migrations/20261122000000_task_size.sql</span>.
        </p>
      )}
      {!personal && ws?.features?.taskSize !== false && data.estimated > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line px-4 py-3 text-sm" data-testid="estimated-note">
          <Sparkles className="size-4 shrink-0 text-mute" />
          <span className="min-w-0 flex-1 text-ink-2">
            {data.estimated} task{data.estimated === 1 ? ' has' : 's have'} no size yet, so Delegate estimated {data.estimated === 1 ? 'it' : 'them'}.
          </span>
          <Button
            size="sm"
            variant="outline"
            loading={sizeTasks.isPending}
            onClick={async () => {
              try {
                const r = await sizeTasks.mutateAsync();
                toast.success(`Sized ${r.sized} task${r.sized === 1 ? '' : 's'}${r.method === 'ai' ? ' with AI' : ''}.`);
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
      {!personal && (
        <button onClick={() => setHow((v) => !v)} aria-expanded={how} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-mute transition-colors hover:bg-ink/[0.05] hover:text-ink" data-testid="how-scored">
          <Info className="size-3.5" /> What these numbers mean <ChevronDown className={cx('size-3.5 transition-transform', how && 'rotate-180')} />
        </button>
      )}
      <AnimatePresence initial={false}>
        {how && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: EASE }} className="overflow-hidden">
            <dl className="grid gap-x-8 gap-y-3 rounded-2xl bg-milk-2/70 px-4 py-4 text-[0.8125rem] leading-relaxed text-ink-2 md:grid-cols-2" data-testid="how-scored-text">
              {meanings.map(([term, meaning]) => (
                <div key={term}>
                  <dt className="font-medium text-ink">{term}</dt>
                  <dd>{meaning}</dd>
                </div>
              ))}
            </dl>
          </motion.div>
        )}
      </AnimatePresence>
      {!personal && (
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
      )}
    </div>
  );
}

/** "2 Large · 1 Medium": what their points are made of. */
function sizeBreakdown(row: VelocityRow) {
  const parts = [...TASK_SIZES].reverse().filter((z) => row.sizeMix[z] > 0);
  return parts.length ? parts.map((z) => `${row.sizeMix[z]} ${SIZE_META[z].label}`).join(' · ') : undefined;
}
