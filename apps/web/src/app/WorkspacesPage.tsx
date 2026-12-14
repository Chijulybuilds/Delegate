import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, KeyRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useToast } from '../components/Toast';
import { Button, Card, Field, Input } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

const ACTIVE_KEY = 'delegate.activeWorkspace';

export default function WorkspacesPage() {
  const { me, refreshMe } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | string | null>(null);
  const requests = useQuery({
    queryKey: ['workspace-request'],
    queryFn: () => api.get<{ request: { name: string; status: string; reviewerNote: string | null } | null }>('/onboarding/workspace-request'),
    refetchInterval: (q) => q.state.data?.request?.status === 'pending' ? 30_000 : false,
  });
  const currentId = me?.membership?.org.id;
  const memberships = me?.memberships ?? (me?.membership ? [me.membership] : []);

  const activate = async (id: string) => {
    setBusy(id);
    try {
      localStorage.setItem(ACTIVE_KEY, id);
      await qc.invalidateQueries();
      await refreshMe();
      navigate('/app', { replace: true });
    } catch (e) { toast.error(e); }
    finally { setBusy(null); }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault(); setBusy('create');
    try {
      await api.post('/onboarding/workspace', { name, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      await qc.invalidateQueries({ queryKey: ['workspace-request'] });
      toast.success('Workspace request submitted for review');
      setName('');
    } catch (err) { toast.error(err); }
    finally { setBusy(null); }
  };
  const join = async (e: FormEvent) => {
    e.preventDefault(); setBusy('join');
    try {
      const result = await api.post<{ org: { id: string } }>('/onboarding/join', { code });
      localStorage.setItem(ACTIVE_KEY, result.org.id);
      await qc.invalidateQueries();
      await refreshMe();
      toast.success('Joined workspace');
      navigate('/app', { replace: true });
    } catch (err) { toast.error(err); }
    finally { setBusy(null); }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-8">
      <div><h1 className="text-2xl font-medium tracking-[-0.03em]">Your workspaces</h1><p className="mt-1 text-sm text-mute">Switch between teams, join with an invite code, or request a new workspace.</p></div>
      <Card className="divide-y divide-line" data-testid="workspace-list">
        {memberships.map((m) => <div key={m.org.id} className="flex items-center gap-3 p-4">
          <span className="grid size-10 place-items-center rounded-full bg-milk"><Building2 className="size-4" /></span>
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{m.org.name}</span><span className="block text-xs capitalize text-mute">{m.role}</span></span>
          {m.org.id === currentId ? <span className="inline-flex items-center gap-1 rounded-full bg-s-done-soft px-2.5 py-1 text-xs text-s-done-ink"><Check className="size-3.5" /> Current</span> : <Button size="sm" variant="outline" loading={busy === m.org.id} disabled={!!busy} onClick={() => void activate(m.org.id)}>Switch</Button>}
        </div>)}
      </Card>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5"><h2 className="font-medium">Create another workspace</h2>
          {requests.data?.request?.status === 'pending' ? <p className="mt-3 rounded-xl bg-milk px-3 py-3 text-sm text-ink-2" role="status" data-testid="workspace-request-pending">“{requests.data.request.name}” is under review. Workspace requests usually take 24–48 hours.</p> : <form onSubmit={create} className="mt-4 space-y-3">
            {requests.data?.request?.status === 'rejected' && <p className="text-sm text-s-open-ink">Your previous request was declined. {requests.data.request.reviewerNote}</p>}
            <Field label="Company or team name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Operations" required minLength={2} maxLength={60} /></Field>
            <Button type="submit" className="w-full" loading={busy === 'create'} disabled={!!busy}>Request workspace</Button>
          </form>}
        </Card>
        <Card className="p-5"><h2 className="font-medium">Join another workspace</h2><p className="mt-1 text-sm text-mute">Enter the invite code from its owner.</p>
          <form onSubmit={join} className="mt-4 space-y-3"><Field label="Invite code"><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ACME-7Q4K" required minLength={4} maxLength={32} className="font-mono uppercase tracking-wider" /></Field><Button type="submit" variant="outline" className="w-full" loading={busy === 'join'} disabled={!!busy}><KeyRound className="size-4" /> Join workspace</Button></form>
        </Card>
      </div>
    </div>
  );
}
