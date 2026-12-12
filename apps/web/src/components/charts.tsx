import { motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { cx, EASE } from './ui';

/* Chart primitives following one spec: thin marks (≤24px), 4px rounded data-ends square at the
   baseline, 2px surface gaps, hairline recessive axes, text in ink tokens, hover tooltips,
   and an sr-only table so nothing is colour- or hover-gated. */

export function StatTile({ label, value, hint, testId }: { label: string; value: ReactNode; hint?: string; testId?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-paper px-5 py-4 shadow-[var(--shadow-card)]" data-testid={testId}>
      <p className="text-[0.8125rem] text-mute">{label}</p>
      <p className="mt-1.5 text-[2rem] font-medium leading-none tracking-display">{value}</p>
      {hint && <p className="mt-2 text-xs text-faint">{hint}</p>}
    </div>
  );
}

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

export function ColumnChart({
  data,
  unit,
  title,
  height = 180,
  color = 'var(--color-ink)',
  emptyText = 'No data in this period yet',
  selected = null,
  onSelect,
}: {
  data: Array<{ label: string; value: number; tooltipLabel?: string }>;
  unit: string;
  title: string;
  height?: number;
  color?: string;
  emptyText?: string;
  /** The highlighted column (others fade). */
  selected?: number | null;
  /** Makes columns clickable (click the picked one again to clear). */
  onSelect?: (index: number | null) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const empty = data.every((d) => d.value === 0);
  const max = niceMax(Math.max(1, ...data.map((d) => d.value)));
  const peak = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0);
  const ticks = [0, max / 2, max];

  return (
    <figure aria-label={title}>
      <div className="relative flex" style={{ height }}>
        {/* y-axis ticks */}
        <div className="relative w-7 shrink-0 text-right text-[0.6875rem] text-faint">
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 -translate-y-1/2" style={{ top: `${(1 - t / max) * 100}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 h-px bg-line" style={{ top: `${(1 - t / max) * 100}%` }} />
          ))}
          {empty && <p className="absolute inset-x-0 top-1/3 text-center text-sm text-faint">{emptyText}</p>}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d, i) => {
              const h = (d.value / max) * 100;
              const showLabel = (i === peak || i === data.length - 1) && d.value > 0;
              return (
                <div
                  key={d.label}
                  className={cx('relative flex h-full flex-1 items-end justify-center', onSelect && 'cursor-pointer')}
                  onClick={onSelect ? () => onSelect(selected === i ? null : i) : undefined}
                  onKeyDown={onSelect ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect(selected === i ? null : i)) : undefined}
                  role={onSelect ? 'button' : undefined}
                  aria-pressed={onSelect ? selected === i : undefined}
                  data-testid={onSelect ? 'chart-day' : undefined}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  tabIndex={0}
                  aria-label={`${d.tooltipLabel ?? d.label}: ${d.value} ${unit}`}
                >
                  {(hover === i || selected === i) && <div className={cx('absolute inset-y-0 left-0 right-0 rounded-md', selected === i ? 'bg-ink/[0.07]' : 'bg-ink/[0.04]')} />}
                  <motion.div
                    className="relative w-full max-w-6 rounded-t-[4px]"
                    style={{ background: color, opacity: hover !== null ? (hover === i ? 1 : 0.45) : selected !== null ? (selected === i ? 1 : 0.3) : 1 }}
                    initial={{ height: 0 }}
                    animate={{ height: `${h}%` }}
                    transition={{ duration: 0.7, ease: EASE, delay: i * 0.02 }}
                  >
                    {showLabel && <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[0.6875rem] font-medium text-ink-2">{d.value}</span>}
                  </motion.div>
                  {hover === i && (
                    <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-milk shadow-[var(--shadow-float)]">
                      <span className="text-milk/60">{d.tooltipLabel ?? d.label}</span> · {d.value} {unit}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="ml-7 mt-2 flex gap-[2px] text-[0.625rem] text-faint">
        {data.map((d, i) => (
          <span key={d.label} className={cx('flex-1 text-center', selected === i && 'font-semibold text-ink')}>
            {data.length <= 14 || i % 2 === 0 ? d.label : ''}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th scope="row">{d.tooltipLabel ?? d.label}</th>
              <td>
                {d.value} {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

const hatch = 'repeating-linear-gradient(45deg, rgba(255,255,255,0.55) 0 2px, transparent 2px 6px)';

/** Horizontal stacked bar for part-to-whole with a labelled legend (identity never colour-alone). */
export function StackedBar({ title, segments }: { title: string; segments: Array<{ label: string; value: number; color: string; textured?: boolean }> }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <figure aria-label={title}>
      <div className="flex h-6 w-full gap-[2px] overflow-visible">
        {segments
          .filter((s) => s.value > 0)
          .map((s, i, arr) => (
            <motion.div
              key={s.label}
              className={cx('relative h-full', i === 0 && 'rounded-l-[4px]', i === arr.length - 1 && 'rounded-r-[4px]')}
              style={{ background: s.textured ? `${hatch}, ${s.color}` : s.color, opacity: hover === null || hover === i ? 1 : 0.5 }}
              initial={{ width: 0 }}
              animate={{ width: `${(s.value / total) * 100}%` }}
              transition={{ duration: 0.8, ease: EASE }}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            >
              {hover === i && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-milk">
                  {s.label} · {s.value} ({Math.round((s.value / total) * 100)}%)
                </div>
              )}
            </motion.div>
          ))}
      </div>
      <figcaption className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
        {segments.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-2 text-sm text-ink-2">
            <span className="size-2.5 rounded-[3px]" style={{ background: s.textured ? `${hatch}, ${s.color}` : s.color }} />
            {s.label}
            <span className="font-medium text-ink">{s.value}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Inline magnitude bar for tables (single hue). */
export function InlineBar({ value, max, label }: { value: number | null; max: number; label: string }) {
  const pct = value === null || max <= 0 ? 0 : Math.max(4, (value / max) * 100);
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 flex-1 rounded-r-[4px] bg-transparent">
        <motion.div className="h-full rounded-r-[4px] bg-ink" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.8, ease: EASE }} />
      </div>
      <span className="w-14 shrink-0 text-right text-sm tabular-nums text-ink-2">{label}</span>
    </div>
  );
}

export type BarPart = { key: string; label: string; value: number; color: string; /** text printed on this colour: 'dark' on light fills (amber) */ ink?: 'light' | 'dark' };

/**
 * One whole split into a few parts, read at a glance: a tall bar, each part its own block with its
 * share printed inside (when it fits), and a legend naming the parts with their counts.
 */
export function SegmentedBar({ title, parts, unit = 'tasks', empty = 'Nothing yet.' }: { title: string; parts: BarPart[]; unit?: string; empty?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <p className="text-sm text-faint">{empty}</p>;
  const share = (v: number) => Math.round((v / total) * 100);
  return (
    <figure>
      <div className="flex h-7 w-full gap-[2px]" role="img" aria-label={`${title}: ${parts.map((p) => `${p.label} ${p.value}`).join(', ')}`} data-testid="segmented-bar">
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <motion.div
              key={p.key}
              className="relative flex h-full min-w-[6px] items-center rounded-[4px]"
              style={{ background: p.color, opacity: hover === null || hover === p.key ? 1 : 0.45 }}
              initial={{ width: 0 }}
              animate={{ width: `${(p.value / total) * 100}%` }}
              transition={{ duration: 0.8, ease: EASE }}
              onMouseEnter={() => setHover(p.key)}
              onMouseLeave={() => setHover(null)}
            >
              {p.value / total >= 0.12 && <span className={cx('truncate px-2 text-[0.75rem] font-semibold tabular-nums', p.ink === 'dark' ? 'text-[#1b1b1a]' : 'text-white')}>{share(p.value)}%</span>}
              {hover === p.key && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-milk shadow-[var(--shadow-float)]">
                  {p.label} · {p.value} {unit} ({share(p.value)}%)
                </div>
              )}
            </motion.div>
          ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 sm:mt-4 sm:gap-x-5 sm:gap-y-2">
        {parts.map((p) => (
          <span key={p.key} className="inline-flex items-center gap-1.5 text-xs text-ink-2 sm:gap-2 sm:text-sm" onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
            <span className="size-2.5 rounded-[3px]" style={{ background: p.color }} />
            {p.label}
            <span className="font-medium tabular-nums text-ink">{p.value}</span>
          </span>
        ))}
      </figcaption>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {parts.map((p) => (
            <tr key={p.key}>
              <th scope="row">{p.label}</th>
              <td>
                {p.value} {unit} ({share(p.value)}%)
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** The same split as a thin 8px bar with no text, for rows that print their figures beside it. */
export function SplitBar({ parts, unit = 'tasks', label }: { parts: BarPart[]; unit?: string; label: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div className="flex h-2 w-full gap-[2px]" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
      {total === 0 ? (
        <span className="h-full w-full rounded-full bg-milk-2" />
      ) : (
        parts
          .filter((p) => p.value > 0)
          .map((p, i, shown) => (
            <motion.span
              key={p.key}
              className={cx('relative h-full', i === 0 && 'rounded-l-full', i === shown.length - 1 && 'rounded-r-full')}
              style={{ background: p.color, opacity: hover === null || hover === p.key ? 1 : 0.45 }}
              initial={{ width: 0 }}
              animate={{ width: `${(p.value / total) * 100}%` }}
              transition={{ duration: 0.7, ease: EASE }}
              onMouseEnter={() => setHover(p.key)}
              onMouseLeave={() => setHover(null)}
            >
              {/* A taller hit area than the 8px mark. */}
              <span className="absolute -inset-y-2 inset-x-0" />
              {hover === p.key && (
                <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs text-milk shadow-[var(--shadow-float)]">
                  {p.label} · {p.value} {unit}
                </span>
              )}
            </motion.span>
          ))
      )}
    </div>
  );
}

/**
 * A ring (donut) for one whole split into a few parts: the total in the middle, a legend beside it
 * with every part's name and count. Hovering a part (or its legend row) shows its share in the middle.
 */
export function Donut({ title, parts, unit = 'tasks', empty = 'Nothing yet.' }: { title: string; parts: BarPart[]; unit?: string; empty?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <p className="text-sm text-faint">{empty}</p>;
  const r = 46;
  const c = 2 * Math.PI * r;
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 1.6 : 0; // a hairline of surface between parts
  let offset = 0;
  const arcs = parts
    .filter((p) => p.value > 0)
    .map((p) => {
      const len = (p.value / total) * c;
      const arc = { ...p, dash: Math.max(0.5, len - gap), offset };
      offset += len;
      return arc;
    });
  const shown = hover ? parts.find((p) => p.key === hover) : null;
  return (
    <figure className="flex flex-col items-center gap-5 sm:flex-row sm:gap-8" data-testid="donut">
      <div className="relative size-[168px] shrink-0">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" role="img" aria-label={`${title}: ${parts.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
          <circle cx="60" cy="60" r={r} fill="none" stroke="var(--color-milk-2)" strokeWidth="16" />
          {arcs.map((a) => (
            <motion.circle
              key={a.key}
              cx="60"
              cy="60"
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={hover === a.key ? 19 : 16}
              strokeDasharray={`${a.dash} ${c - a.dash}`}
              strokeDashoffset={-a.offset}
              initial={{ opacity: 0 }}
              animate={{ opacity: hover === null || hover === a.key ? 1 : 0.35 }}
              transition={{ duration: 0.4, ease: EASE }}
              onMouseEnter={() => setHover(a.key)}
              onMouseLeave={() => setHover(null)}
              className="cursor-default"
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="text-[2rem] font-medium leading-none tracking-display">{shown ? shown.value : total}</p>
            <p className="mt-1 max-w-[96px] text-[0.6875rem] leading-tight text-mute">{shown ? `${shown.label} · ${Math.round((shown.value / total) * 100)}%` : unit}</p>
          </div>
        </div>
      </div>
      <ul className="w-full min-w-0 space-y-2">
        {parts.map((p) => (
          <li key={p.key} className={cx('flex items-center gap-2.5 rounded-lg px-1.5 py-0.5 text-sm transition-colors', hover === p.key && 'bg-ink/[0.04]')} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: p.color }} />
            <span className="min-w-0 flex-1 truncate text-ink-2">{p.label}</span>
            <span className="font-medium tabular-nums">{p.value}</span>
          </li>
        ))}
      </ul>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {parts.map((p) => (
            <tr key={p.key}>
              <th scope="row">{p.label}</th>
              <td>
                {p.value} {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
