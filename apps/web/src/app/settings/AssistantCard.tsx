import { ASSISTANT_VOICES, assistantNameOf, type AssistantVoice } from '@delegate/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Ear, Mic } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useToast } from '../../components/Toast';
import { Button, Card, Field, Input, Select } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { enableHandsFree, requestTalk, setHandsFree, useHandsFree } from '../../voice/prefs';
import { wakeWordSupported } from '../../voice/wake';
import type { WorkspaceData } from '../data';

/** The voice assistant: what the team calls it ("Hey …"), its voice, and whether it's on. The owner sets it up. */
export function AssistantCard({ ws }: { ws: WorkspaceData }) {
  const { config } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const current = ws.org.settings.assistant;
  const [name, setName] = useState(current?.name ?? '');
  const [voice, setVoice] = useState<AssistantVoice>(current?.voice ?? 'Kore');
  const [enabled, setEnabled] = useState(current?.enabled !== false);
  const [busy, setBusy] = useState(false);
  const handsFree = useHandsFree();
  const canWake = wakeWordSupported();
  const isOwner = ws.me.role === 'owner';
  const said = name.trim() || ws.org.name;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch('/workspace', { settings: { assistant: { name: name.trim(), voice, enabled } } });
      await qc.invalidateQueries({ queryKey: ['workspace'] });
      toast.success(enabled ? `Saved. Say “Hey ${said}”.` : 'Voice assistant turned off');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="max-w-xl p-6" data-testid="assistant-card">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-full bg-ink text-milk">
          <Mic className="size-4" />
        </span>
        <h2 className="text-[0.9375rem] font-medium">Voice assistant</h2>
      </div>
      <p className="mt-2 text-sm text-mute">
        Talk to Delegate: give out tasks, move them along, ask what’s overdue. Tap the round button, or just say “Hey {assistantNameOf(ws.org)}” once you’ve turned on wake by voice below.
      </p>
      {!config?.voiceAssistant ? (
        <p className="mt-4 rounded-2xl border border-s-active/40 bg-s-active-soft px-4 py-3 text-sm text-s-active-ink" data-testid="assistant-not-configured">
          Not switched on for this server yet: add a Gemini API key as <span className="font-mono text-xs">GEMINI_API_KEY</span> in Vercel, then redeploy.
        </p>
      ) : (
        <form onSubmit={save} className="mt-5 space-y-4">
          <Field label="Its name" hint={`Your team says “Hey ${said}”. Short and easy to say works best.`}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={ws.org.name} maxLength={40} disabled={!isOwner} data-testid="assistant-name" />
          </Field>
          <Field label="Voice">
            <Select
              value={voice}
              onChange={setVoice}
              options={ASSISTANT_VOICES.map(([v, character]) => ({ value: v, label: v, description: character }))}
              disabled={!isOwner}
              aria-label="Voice"
              data-testid="assistant-voice"
            />
          </Field>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={!isOwner} className="size-4 accent-[var(--color-ink)]" data-testid="assistant-enabled" />
            On for everyone in this workspace
          </label>
          {current?.enabled !== false && (
            <div className="rounded-2xl border border-line px-4 py-3">
              <label className="flex items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={handsFree}
                  disabled={!canWake}
                  onChange={(e) => (e.target.checked ? void enableHandsFree() : setHandsFree(false))}
                  className="size-4 accent-[var(--color-ink)]"
                  data-testid="assistant-wake"
                />
                <Ear className="size-4 text-mute" />
                Wake by voice on this device: “Hey {assistantNameOf(ws.org)}”
              </label>
              <p className="mt-1.5 pl-7 text-xs text-faint">
                {canWake
                  ? 'Like Siri: say it and it answers. Works while Delegate is open on screen in Chrome or Edge. Everyone turns this on for their own device.'
                  : 'This browser can’t listen for a wake word. Use Chrome or Edge, or tap the round button.'}
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && (
              <Button type="submit" loading={busy} data-testid="assistant-save">
                Save
              </Button>
            )}
            {current?.enabled !== false && (
              <Button type="button" variant="outline" onClick={() => requestTalk()}>
                <Mic className="size-4" /> Try it
              </Button>
            )}
          </div>
          {!isOwner && <p className="text-xs text-faint">Only the owner can change these.</p>}
        </form>
      )}
    </Card>
  );
}
