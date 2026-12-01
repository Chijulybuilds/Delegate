import { useSearchParams } from 'react-router';
import { Segmented } from '../components/ui';
import { PageHeader } from './AppShell';
import { useWorkspace } from './data';
import StandupPage from './StandupPage';
import VelocityPage from './VelocityPage';

/**
 * Insights. The owner sees the whole team (Velocity Pulse + Standup-in-a-Box); everyone else sees
 * "My insights": only their own work, to track how they're doing.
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
  const tab = params.get('tab') === 'standup' ? 'standup' : 'velocity';
  return (
    <div>
      <PageHeader
        title="Insights"
        actions={
          <Segmented
            value={tab}
            onChange={(v) => setParams({ tab: v }, { replace: true })}
            options={[
              { value: 'velocity', label: 'Velocity' },
              { value: 'standup', label: 'Standup' },
            ]}
          />
        }
      />
      {tab === 'velocity' ? <VelocityPage embedded /> : <StandupPage embedded />}
    </div>
  );
}
