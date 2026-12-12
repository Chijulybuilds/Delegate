import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Clock3, KeyRound } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useToast } from '../components/Toast';
import { Button, Card, EASE, Field, FullPageSpinner, Input, Logo } from '../components/ui';
import { LeaveOrDeleteModal } from '../app/settings/LeaveOrDelete';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function Onboarding() {
  const { booting, token, me, refreshMe, signOut, config } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const requestQuery = useQuery({
    queryKey: ['workspace-request'],
    queryFn: () => api.get<{ request: { id: string; name: string; status: 'pending' | 'approved' | 'rejected'; createdAt: string; reviewerNote: string | null } | null }>('/onboarding/workspace-request'),
    enabled: !!token && !!me && !me.membership,
    refetchInterval: (query) => query.state.data?.request?.status === 'pending' ? 30_000 : false,
  });
  const [name, setName] = useState('');
  // The voice assistant's name ("Hey …"). Empty means the workspace's name.
  const [assistant, setAssistant] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    document.title = 'Set up your workspace · Delegate';
  }, []);

  useEffect(() => {
    if (requestQuery.data?.request?.status === 'approved') {
      void refreshMe().then(() => navigate('/app', { replace: true }));
    }
  }, [requestQuery.data?.request?.status, refreshMe, navigate]);

  if (booting) return <FullPageSpinner />;
  if (!token || !me) return <Navigate to="/login?intent=signup" replace />;
  if (me.membership) return <Navigate to="/app" replace />;

  const done = async (message: string) => {
    await qc.invalidateQueries();
    await refreshMe();
    toast.success(message);
    navigate('/app', { replace: true });
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('create');
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await api.post('/onboarding/workspace', { name, timezone, ...(assistant.trim() ? { assistantName: assistant.trim() } : {}) });
      await qc.invalidateQueries({ queryKey: ['workspace-request'] });
      toast.success('Workspace request submitted');
      setBusy(null);
    } catch (err) {
      toast.error(err);
      setBusy(null);
    }
  };

  const join = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('join');
    try {
      await api.post('/onboarding/join', { code });
      await done('You joined the workspace');
    } catch (err) {
      toast.error(err);
      setBusy(null);
    }
  };

  return (
    <div className="min-h-dvh px-5 py-6 sm:px-10">
      <div className="flex items-center justify-between">
        <Logo />
        <div className="flex items-center gap-4 text-sm">
          <button onClick={() => setDeleting(true)} className="text-mute hover:text-s-open-ink" data-testid="onboarding-delete-account">
            Delete account
          </button>
          <button onClick={() => signOut()} className="text-mute hover:text-ink">
            Sign out
          </button>
        </div>
      </div>
      <LeaveOrDeleteModal mode={deleting ? 'delete' : null} onClose={() => setDeleting(false)} members={[]} />
      <motion.div className="mx-auto max-w-3xl py-14" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: EASE }}>
        <h1 className="text-[clamp(2.2rem,5vw,3.4rem)] font-medium leading-[1] tracking-display">
          <span className="text-ink-soft">Hi {me.profile.fullName.split(' ')[0]},</span> let’s get you a board.
        </h1>
        <p className="mt-3 text-[15px] text-mute">Create a workspace for your company, or join your team with the invite code your manager shared.</p>

        <div className="mt-10 grid gap-4 md:grid-cols-2">
          <Card className="p-6">
            <span className="grid size-10 place-items-center rounded-full bg-ink text-milk">
              <Building2 className="size-[18px]" />
            </span>
            <h2 className="mt-5 text-lg font-medium tracking-[-0.02em]">Create a workspace</h2>
            <p className="mt-1 text-sm text-mute">Submit your company workspace for review. We’ll provision it after approval.</p>
            {requestQuery.data?.request?.status === 'pending' ? (
              <div className="mt-5 rounded-2xl border border-line bg-milk-2 p-4" role="status" data-testid="workspace-request-pending">
                <span className="flex items-center gap-2 text-sm font-medium text-ink"><Clock3 className="size-4" /> Request under review</span>
                <p className="mt-2 text-sm leading-relaxed text-mute">Your request to create <strong className="font-medium text-ink">{requestQuery.data.request.name}</strong> is being reviewed. This usually takes 24–48 hours. We’ll make your workspace available as soon as it’s approved.</p>
              </div>
            ) : (
            <form onSubmit={create} className="mt-5 space-y-3">
              {requestQuery.data?.request?.status === 'rejected' && (
                <p className="rounded-xl border border-s-open/20 bg-s-open-soft px-3 py-2 text-sm text-s-open-ink" role="status">
                  Your previous request was not approved.{requestQuery.data.request.reviewerNote ? ` ${requestQuery.data.request.reviewerNote}` : ' You can submit a new request.'}
                </p>
              )}
              <Field label="Company or team name">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Operations" required minLength={2} maxLength={60} />
              </Field>
              {config?.voiceAssistant && (
                <Field label="Name your voice assistant" hint={`Your team wakes it by saying “Hey ${assistant.trim() || name.trim() || '…'}”. Short names work best.`}>
                  <Input value={assistant} onChange={(e) => setAssistant(e.target.value)} placeholder={name.trim() || 'Flag of Jesus'} maxLength={40} data-testid="onboarding-assistant-name" />
                </Field>
              )}
              <Button type="submit" className="w-full" loading={busy === 'create'} disabled={!!busy}>
                Create workspace
              </Button>
            </form>
            )}
          </Card>
          <Card className="p-6">
            <span className="grid size-10 place-items-center rounded-full border border-line bg-milk">
              <KeyRound className="size-[18px]" />
            </span>
            <h2 className="mt-5 text-lg font-medium tracking-[-0.02em]">Join with an invite code</h2>
            <p className="mt-1 text-sm text-mute">
              Ask your workspace owner for the code.
              {config?.authMode === 'demo' && (
                <>
                  {' '}
                  Demo code: <code className="rounded bg-milk px-1.5 py-0.5 font-mono text-[12px] text-ink">LUMEN-2026</code>
                </>
              )}
            </p>
            <form onSubmit={join} className="mt-5 space-y-3">
              <Field label="Invite code">
                <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ACME-7Q4K" required minLength={4} className="font-mono uppercase tracking-wider" />
              </Field>
              <Button type="submit" variant="outline" className="w-full" loading={busy === 'join'} disabled={!!busy}>
                Join workspace
              </Button>
            </form>
          </Card>
        </div>
      </motion.div>
    </div>
  );
}
