import { useQueryClient } from '@tanstack/react-query';
import { CHANNEL_EVENTS, isManagerRole, type ChannelEvent, type IntegrationProvider, type IntegrationSummary } from '@delegate/shared';
import { ChevronDown, Copy, Github, HardDrive, Hash, MessageCircle, Send, Users } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useToast } from '../../components/Toast';
import { Button, Card, cx, Field, Input, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { timeAgo } from '../../lib/format';
import { useIntegrations, type WorkspaceData } from '../data';

const EVENT_LABELS: Record<ChannelEvent, string> = {
  assigned: 'New assignments',
  blocked: 'Blockers',
  submitted: 'Proof submitted',
  approved: 'Audits',
  escalated: 'Escalations & overdue',
  digest: '8 AM brief',
};

export function IntegrationsTab({ ws }: { ws: WorkspaceData }) {
  const { data, isLoading } = useIntegrations();
  const { config } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [log, setLog] = useState(false);
  const canManage = isManagerRole(ws.me.role);

  useEffect(() => {
    const connected = params.get('connected');
    const error = params.get('error');
    if (!connected && !error) return;
    if (connected) toast.success(`${connected === 'slack' ? 'Slack' : connected} connected`);
    if (error) toast.error(error === 'slack_in_use' ? 'That Slack workspace is connected to another Delegate workspace' : `Could not connect (${error})`);
    setParams({ tab: 'integrations' }, { replace: true });
  }, [params, setParams, toast]);

  if (isLoading || !data) return <Spinner />;
  const get = (p: IntegrationProvider) => data.integrations.find((i) => i.provider === p)!;
  const refresh = () => qc.invalidateQueries({ queryKey: ['integrations'] });
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      const out = await fn();
      await refresh();
      if (ok) toast.success(ok);
      return out;
    } catch (e) {
      toast.error(e);
      return null;
    }
  };

  return (
    <div className="max-w-3xl space-y-4" data-testid="integrations">
      {!canManage && <p className="text-sm text-mute">Only managers can connect tools.</p>}
      <Card className="divide-y divide-line overflow-hidden">
        <SlackRow s={get('slack')} canManage={canManage} run={run} />
        <TeamsRow s={get('teams')} canManage={canManage} run={run} />
        <WhatsAppRow s={get('whatsapp')} canManage={canManage} run={run} teamPlan={ws.entitlements.features.whatsapp} simulator={!!config?.integrations.whatsapp.simulator} />
        <GitHubRow s={get('github')} canManage={canManage} run={run} />
        <Row icon={<HardDrive className="size-5" />} title="Google Drive" line="Attach Drive files as proof" s={get('gdrive')} testId="gdrive" />
      </Card>

      {canManage && (
        <div>
          <button onClick={() => setLog((v) => !v)} className="inline-flex items-center gap-1 text-xs font-medium text-mute hover:text-ink" aria-expanded={log} data-testid="deliveries-toggle">
            Recent messages <ChevronDown className={cx('size-3.5 transition-transform', log && 'rotate-180')} />
          </button>
          {log && (
            <Card className="mt-2 overflow-hidden">
              {data.deliveries.length === 0 ? (
                <p className="px-5 py-5 text-sm text-faint">Nothing sent yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm" data-testid="deliveries">
                    <tbody>
                      {data.deliveries.map((d) => (
                        <tr key={d.id} className="border-t border-line first:border-0">
                          <td className="px-5 py-2.5 capitalize text-ink-2">{d.channel}</td>
                          <td className="max-w-[280px] truncate py-2.5">{d.summary}</td>
                          <td className="py-2.5">
                            <span className={cx('rounded-full px-2 py-0.5 text-xs', d.status === 'sent' ? 'bg-s-done-soft text-s-done-ink' : d.status === 'failed' ? 'bg-s-open-soft text-s-open-ink' : 'bg-milk text-mute')} title={d.error ?? undefined}>
                              {d.status}
                            </span>
                          </td>
                          <td className="px-5 py-2.5 text-right text-xs text-faint">{timeAgo(d.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<unknown>;

/**
 * One tool, one line: icon, name, a few words, its status and one button. Anything more (which
 * updates to send, setup fields, test, disconnect) opens underneath only when asked for.
 */
function Row({ icon, title, line, s, action, open, children, testId }: { icon: ReactNode; title: string; line: string; s: IntegrationSummary; action?: ReactNode; open?: boolean; children?: ReactNode; testId: string }) {
  return (
    <div data-testid={testId}>
      <div className="flex items-center gap-3 px-5 py-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-milk">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[0.9375rem] font-medium">{title}</h3>
            <span className={cx('rounded-full px-2 py-0.5 text-[0.6875rem] font-medium', s.connected ? 'bg-s-done-soft text-s-done-ink' : 'bg-milk text-mute')} data-testid={`${testId}-status`}>
              {s.connected ? 'Connected' : 'Not connected'}
            </span>
          </div>
          <p className="truncate text-sm text-mute">{line}</p>
        </div>
        {action}
      </div>
      {s.lastError && s.connected && <p className="mx-5 mb-3 rounded-xl bg-s-open-soft px-3 py-2 text-xs text-s-open-ink">Last error: {s.lastError}</p>}
      {open && children && <div className="space-y-3 border-t border-line bg-milk-2/40 px-5 py-4 text-sm">{children}</div>}
    </div>
  );
}

function Manage({ open, onClick, testId }: { open: boolean; onClick: () => void; testId: string }) {
  return (
    <Button size="sm" variant="ghost" onClick={onClick} aria-expanded={open} data-testid={testId}>
      {open ? 'Close' : 'Manage'}
    </Button>
  );
}

const Unavailable = () => (
  <Button size="sm" variant="ghost" disabled>
    Coming soon
  </Button>
);

function Events({ s, canManage, run }: { s: IntegrationSummary; canManage: boolean; run: Run }) {
  const toggle = (e: ChannelEvent) => {
    const next = s.events.includes(e) ? s.events.filter((x) => x !== e) : [...s.events, e];
    return run(() => api.patch(`/integrations/${s.provider}/events`, { events: next }));
  };
  return (
    <div>
      <p className="mb-1.5 text-xs text-mute">Send updates for</p>
      <div className="flex flex-wrap gap-1.5">
        {CHANNEL_EVENTS.map((e) => (
          <button
            key={e}
            disabled={!canManage}
            onClick={() => toggle(e)}
            className={cx('rounded-full border px-2.5 py-1 text-xs transition-colors', s.events.includes(e) ? 'border-ink bg-ink text-milk' : 'border-line bg-paper text-mute hover:border-line-2')}
          >
            {EVENT_LABELS[e]}
          </button>
        ))}
      </div>
    </div>
  );
}

function Footer({ s, canManage, run, test = true }: { s: IntegrationSummary; canManage: boolean; run: Run; test?: boolean }) {
  if (!s.connected || !canManage) return null;
  return (
    <div className="flex gap-2">
      {test && (
        <Button size="sm" variant="outline" onClick={() => run(() => api.post(`/integrations/${s.provider}/test`), 'Test message sent')} data-testid={`${s.provider}-test`}>
          <Send className="size-3.5" /> Send test
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => confirm('Disconnect? Messages stop immediately.') && run(() => api.del(`/integrations/${s.provider}`), 'Disconnected')}>
        Disconnect
      </Button>
    </div>
  );
}

function SlackRow({ s, canManage, run }: { s: IntegrationSummary; canManage: boolean; run: Run }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const install = async () => {
    setBusy(true);
    const res = (await run(() => api.post<{ url: string }>('/integrations/slack/install'))) as { url: string } | null;
    if (res?.url) {
      if (res.url.startsWith('/')) navigate(res.url, { replace: true });
      else window.location.assign(res.url);
    }
    setBusy(false);
  };
  const action = !canManage ? null : s.connected ? (
    <Manage open={open} onClick={() => setOpen((v) => !v)} testId="slack-manage" />
  ) : s.details.platformReady ? (
    <Button size="sm" onClick={install} loading={busy} data-testid="slack-connect">
      Connect
    </Button>
  ) : (
    <Unavailable />
  );
  const line = s.connected ? `${String(s.details.teamName ?? 'Slack')} · ${String(s.details.channel ?? 'no channel')}` : 'Updates and new tasks in Slack';
  return (
    <Row icon={<Hash className="size-5" />} title="Slack" line={line} s={s} action={action} open={open} testId="slack">
      <Events s={s} canManage={canManage} run={run} />
      <p className="text-xs text-mute">
        New task from Slack: <span className="font-mono text-ink-2">/delegate new Renew SSL cert @tunde tomorrow</span>
      </p>
      <Footer s={s} canManage={canManage} run={run} />
    </Row>
  );
}

function TeamsRow({ s, canManage, run }: { s: IntegrationSummary; canManage: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [token, setToken] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault();
    await run(() => api.post('/integrations/teams', { ...(webhookUrl ? { webhookUrl } : {}), ...(token ? { outgoingToken: token } : {}) }), 'Microsoft Teams saved');
    setWebhookUrl('');
    setToken('');
  };
  const action = !canManage ? null : s.connected ? (
    <Manage open={open} onClick={() => setOpen((v) => !v)} testId="teams-manage" />
  ) : (
    <Button size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="teams-setup">
      {open ? 'Close' : 'Set up'}
    </Button>
  );
  return (
    <Row icon={<Users className="size-5" />} title="Microsoft Teams" line="Updates and new tasks in Teams" s={s} action={action} open={open} testId="teams">
      {s.connected && <Events s={s} canManage={canManage} run={run} />}
      {s.connected && s.details.outgoingUrl && <CopyRow label="Callback URL" value={String(s.details.outgoingUrl)} />}
      <form onSubmit={save} className="space-y-3">
        <Field label="Channel webhook URL" hint="In Teams: channel → ⋯ → Workflows → “Post to a channel when a webhook request is received”.">
          <Input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://…" className="h-10" data-testid="teams-webhook" />
        </Field>
        <Field label="Security token (optional, for @Delegate commands)">
          <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="From Teams" className="h-10" />
        </Field>
        <Button size="sm" type="submit" disabled={!webhookUrl && !token} data-testid="teams-save">
          Save
        </Button>
      </form>
      <Footer s={s} canManage={canManage} run={run} />
    </Row>
  );
}

function WhatsAppRow({ s, canManage, run, teamPlan, simulator }: { s: IntegrationSummary; canManage: boolean; run: Run; teamPlan: boolean; simulator: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('list');
  const [chat, setChat] = useState<Array<{ from: 'me' | 'bot'; text: string }>>([]);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const out = (await run(() => api.post<{ reply: string }>('/integrations/whatsapp/simulate', { text }))) as { reply: string } | null;
    if (out) setChat((c) => [...c, { from: 'me' as const, text }, { from: 'bot' as const, text: out.reply }].slice(-8));
  };
  const turnOn = async () => {
    const ok = await run(() => api.post('/integrations/whatsapp', { enabled: true }), 'WhatsApp is on. Teammates link their phones under Account.');
    if (ok !== null) setOpen(true);
  };
  const action = !canManage ? null : s.connected ? (
    <Manage open={open} onClick={() => setOpen((v) => !v)} testId="whatsapp-manage" />
  ) : teamPlan && s.details.platformReady ? (
    <Button size="sm" onClick={turnOn} data-testid="whatsapp-toggle">
      Turn on
    </Button>
  ) : (
    <Unavailable />
  );
  return (
    <Row icon={<MessageCircle className="size-5" />} title="WhatsApp" line="Create and update tasks from a chat" s={s} action={action} open={open && s.connected} testId="whatsapp">
      {simulator && (
        <div className="rounded-xl border border-line bg-paper p-3" data-testid="whatsapp-simulator">
          <p className="mb-2 text-xs text-mute">Try it (demo)</p>
          <div className="mb-2 max-h-52 space-y-1.5 overflow-y-auto">
            {chat.map((m, i) => (
              <p key={i} className={cx('w-fit max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-1.5 text-xs', m.from === 'me' ? 'ml-auto bg-bubble' : 'bg-milk')} data-testid={m.from === 'bot' ? 'wa-reply' : undefined}>
                {m.text}
              </p>
            ))}
          </div>
          <form onSubmit={send} className="flex gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} className="h-9" aria-label="WhatsApp message" data-testid="wa-input" />
            <Button size="sm" type="submit" className="h-9" data-testid="wa-send">
              Send
            </Button>
          </form>
        </div>
      )}
      {canManage && (
        <Button size="sm" variant="ghost" onClick={() => run(() => api.post('/integrations/whatsapp', { enabled: false }), 'WhatsApp turned off')}>
          Turn off
        </Button>
      )}
    </Row>
  );
}

function GitHubRow({ s, canManage, run }: { s: IntegrationSummary; canManage: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<{ webhookUrl: string; secret: string } | null>(null);
  const connect = async () => {
    const out = (await run(() => api.post<{ webhookUrl: string; secret: string }>('/integrations/github'), 'GitHub webhook ready')) as { webhookUrl: string; secret: string } | null;
    if (out) {
      setSecret(out);
      setOpen(true);
    }
  };
  const action = !canManage ? null : s.connected ? (
    <Manage open={open} onClick={() => setOpen((v) => !v)} testId="github-manage" />
  ) : (
    <Button size="sm" onClick={connect} data-testid="github-connect">
      Set up
    </Button>
  );
  const line = s.connected && s.details.repos ? `Repos: ${String(s.details.repos)}` : 'Merged pull requests finish tasks';
  return (
    <Row icon={<Github className="size-5" />} title="GitHub" line={line} s={s} action={action} open={open} testId="github">
      {secret && (
        <div className="space-y-2" data-testid="github-secret">
          <p className="text-xs text-mute">Add these in your repo: Settings → Webhooks. Copy the secret now; it’s shown once.</p>
          <CopyRow label="Payload URL" value={secret.webhookUrl} />
          <CopyRow label="Secret" value={secret.secret} />
        </div>
      )}
      <p className="text-xs text-mute">Write “DLG-12” in a pull request title to finish that task when it merges.</p>
      {canManage && (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={connect} data-testid="github-rotate">
            New secret
          </Button>
          <Footer s={s} canManage={canManage} run={run} test={false} />
        </div>
      )}
    </Row>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div>
      <p className="text-[0.6875rem] uppercase tracking-[0.12em] text-faint">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-milk px-2 py-1.5 font-mono text-xs">{value}</code>
        <button onClick={() => navigator.clipboard?.writeText(value).then(() => toast.success(`${label} copied`))} className="grid size-8 place-items-center rounded-full text-mute hover:bg-ink/5 hover:text-ink" aria-label={`Copy ${label}`}>
          <Copy className="size-4" />
        </button>
      </div>
    </div>
  );
}
