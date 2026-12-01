import { BarChart3, ClipboardList, Clock, Sunrise, type LucideIcon } from 'lucide-react';
import { motion } from 'motion/react';
import { useSearchParams } from 'react-router';
import { cx } from '../components/ui';
import { PageHeader } from './AppShell';
import { useWorkspace } from './data';
import StandupPage from './StandupPage';
import VelocityPage, { type InsightsView } from './VelocityPage';

type Tab = InsightsView | 'standup';
const TABS: Array<{ value: Tab; label: string; icon: LucideIcon }> = [
  { value: 'overview', label: 'Overview', icon: BarChart3 },
  { value: 'ontime', label: 'On time & attention', icon: Clock },
  { value: 'numbers', label: 'All numbers', icon: ClipboardList },
  { value: 'standup', label: 'Standup', icon: Sunrise },
];

/**
 * Insights. The owner sees the whole team, one calm page at a time: Overview (how the team is
 * doing, who's leading), On time & attention, All numbers (the full table), and the morning
 * Standup. Everyone else sees "My insights": only their own work, to track how they're doing.
 */
export default function InsightsPage() {
  const [params, setParams] = useSearchParams();
  const ws = useWorkspace().data;
  if (ws && ws.me.role !== 'owner') {
    return (
      <div>
        <PageHeader title="My insights" />
        <VelocityPage embedded />
      </div>
    );
  }
  const asked = params.get('tab');
  // Old links (?tab=velocity) land on the overview.
  const tab: Tab = TABS.some((t) => t.value === asked) ? (asked as Tab) : 'overview';
  const go = (v: Tab) => {
    const next = new URLSearchParams(window.location.search);
    next.set('tab', v);
    next.delete('task');
    setParams(next, { replace: true });
  };
  return (
    <div>
      <PageHeader title="Insights" />
      <div className="scrollbar-none -mt-1 overflow-x-auto px-4 pb-5 sm:px-8">
        <div className="well inline-flex gap-1 rounded-2xl bg-milk-2/60 p-1" role="tablist" aria-label="Insights" data-testid="insights-tabs">
          {TABS.map((t) => (
            <button
              key={t.value}
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => go(t.value)}
              className={cx('relative z-10 flex h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm font-medium transition-colors', tab === t.value ? 'text-milk' : 'text-mute hover:text-ink')}
              data-testid={`insights-tab-${t.value}`}
            >
              {tab === t.value && <motion.span layoutId="insights-tab" className="obsidian absolute inset-0 -z-10 rounded-xl" transition={{ type: 'spring', stiffness: 460, damping: 36 }} />}
              <t.icon className="relative size-4" strokeWidth={1.9} />
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>
      </div>
      {tab === 'standup' ? <StandupPage embedded /> : <VelocityPage embedded view={tab} />}
    </div>
  );
}
