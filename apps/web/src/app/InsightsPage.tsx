import { useSearchParams } from 'react-router';
import { PageHeader } from './AppShell';
import { useWorkspace } from './data';
import VelocityPage from './VelocityPage';

/**
 * Insights, on one screen. The owner sees the whole team; everyone else sees "My insights": only
 * their own work, to track how they're doing.
 */
export default function InsightsPage() {
  const [params] = useSearchParams();
  const ws = useWorkspace().data;
  const owner = ws?.me.role === 'owner';
  return (
    <div>
      <PageHeader title={ws && !owner ? 'My insights' : 'Insights'} subtitle={ws && !owner ? 'Your own work. Only you and your workspace owner see this.' : 'How your team is doing. Only you see this.'} />
      {/* Old links to the standup (?tab=standup) open the morning brief. */}
      <VelocityPage openBrief={owner && params.get('tab') === 'standup'} />
    </div>
  );
}
