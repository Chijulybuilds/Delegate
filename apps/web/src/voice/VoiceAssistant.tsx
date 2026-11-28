import { assistantNameOf } from '@delegate/shared';
import { Check, Ear, Mic, PhoneOff, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useInvalidateWork, useWorkspace } from '../app/data';
import { useToast } from '../components/Toast';
import { cx, EASE } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { chime, PcmPlayer } from './audio';
import { LiveConversation, type LivePhase, type LiveSessionInfo } from './live';
import { enableHandsFree, onTalkRequest, setHandsFree, useHandsFree } from './prefs';
import { WakeWordListener, wakeWordSupported, type WakeState } from './wake';

/**
 * The voice assistant: a round button in the corner. Tap it (or, with hands-free on, say
 * "Hey <name>") and talk; it answers out loud, shows live captions, and does the work: giving
 * out tasks, moving them along, reassigning, recalling, answering "what's overdue?". It reads
 * changes back and waits for a yes before making them.
 */

type Phase = 'idle' | LivePhase;
type Line = { who: 'you' | 'assistant'; text: string; final: boolean };

const STATUS: Record<Phase, string> = {
  idle: '',
  connecting: 'Connecting…',
  listening: 'Listening',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  ended: '',
};

export function VoiceAssistant() {
  const { config } = useAuth();
  const ws = useWorkspace().data;
  const toast = useToast();
  const invalidate = useInvalidateWork();
  const handsFree = useHandsFree();
  const [phase, setPhase] = useState<Phase>('idle');
  const [lines, setLines] = useState<Line[]>([]);
  const [actions, setActions] = useState<Array<{ text: string; ok: boolean }>>([]);
  const [open, setOpen] = useState(false);
  const [wake, setWake] = useState<WakeState>('off');
  const [needsTap, setNeedsTap] = useState(false);
  /** Why the answer can't be heard, if it can't: the browser holds sound back, or none came. */
  const [sound, setSound] = useState<'ok' | 'blocked' | 'no-audio'>('ok');
  const [level, setLevel] = useState(0);
  const conv = useRef<LiveConversation | null>(null);
  const player = useRef<PcmPlayer>(new PcmPlayer());
  const listener = useRef<WakeWordListener | null>(null);
  const closeTimer = useRef<number | null>(null);

  const available = !!config?.voiceAssistant && !!ws && ws.org.settings.assistant?.enabled !== false;
  const name = ws ? assistantNameOf(ws.org) : 'Delegate';

  const end = useCallback(() => conv.current?.stop(), []);

  const start = useCallback(async () => {
    if (conv.current) return;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setNeedsTap(false);
    setSound('ok');
    setOpen(true);
    setLines([]);
    setActions([]);
    setPhase('connecting');
    listener.current?.pause();
    chime(player.current);
    try {
      const info = await api.post<LiveSessionInfo>('/assistant/session');
      const c = new LiveConversation(
        info,
        {
          phase: (p) => setPhase(p),
          // Each speaker's line grows as they talk; the turn's end settles it (in place, not as a new line).
          caption: (who, text, final) =>
            setLines((prev) => {
              let open = -1;
              for (let i = prev.length - 1; i >= 0; i--) if (prev[i]!.who === who && !prev[i]!.final) open = i;
              if (open >= 0) return prev.map((l, i) => (i === open ? { who, text, final } : l));
              return [...prev, { who, text, final }].slice(-6);
            }),
          action: (text, ok) => {
            setActions((prev) => [...prev, { text, ok }].slice(-4));
            if (ok) invalidate();
          },
          problem: (kind) => setSound((s) => (s === 'blocked' ? s : kind)),
          ended: (reason, message) => {
            conv.current = null;
            setPhase('idle');
            if (reason === 'error' && message) toast.error(new Error(message));
            // Keep the last words on screen for a moment, then tuck the panel away.
            closeTimer.current = window.setTimeout(() => setOpen(false), reason === 'error' ? 1500 : 3500);
            listener.current?.resume();
          },
        },
        (toolName, args) => api.post<Record<string, unknown>>(`/assistant/tools/${encodeURIComponent(toolName)}`, { args }),
        player.current,
      );
      conv.current = c;
      await c.start();
    } catch (e) {
      conv.current = null;
      setPhase('idle');
      setOpen(false);
      toast.error(e);
      listener.current?.resume();
    }
  }, [invalidate, toast]);

  // "Hey <name>": listen while hands-free is on, this tab is visible, and no conversation is running.
  useEffect(() => {
    if (!available || !handsFree) return;
    const l = new WakeWordListener(
      name,
      () => {
        // Sound can only start after the person has touched the page once since it loaded.
        const touched = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive ?? true;
        if (touched) void start();
        else {
          setNeedsTap(true);
          setOpen(true);
        }
      },
      setWake,
    );
    listener.current = l;
    l.start();
    return () => {
      l.stop();
      listener.current = null;
    };
  }, [available, handsFree, name, start]);

  // The menu's "Talk to …" item.
  useEffect(() => onTalkRequest(() => void start()), [start]);

  // Escape hangs up.
  useEffect(() => {
    if (phase === 'idle') return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && end();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, end]);

  // The ring follows the voice while listening.
  useEffect(() => {
    if (phase !== 'listening' && phase !== 'thinking') return setLevel(0);
    let raf = 0;
    const tick = () => {
      setLevel(conv.current?.micLevel ?? 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // Hang up when leaving the app.
  useEffect(() => () => conv.current?.stop(), []);

  if (!available) return null;
  const active = phase !== 'idle' && phase !== 'ended';

  return (
    <div className="pointer-events-none fixed bottom-[92px] right-4 z-[60] flex flex-col items-end gap-3 lg:bottom-6 lg:right-6" data-testid="voice-assistant">
      <AnimatePresence>
        {open && (
          <motion.div
            className="surface pointer-events-auto w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-3xl shadow-[var(--shadow-float)]"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.3, ease: EASE }}
            role="dialog"
            aria-label={`Talking to ${name}`}
            data-testid="voice-panel"
          >
            <header className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <span className={cx('size-2.5 rounded-full', active ? 'animate-pulse bg-s-done' : 'bg-line-2')} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              <span className="text-xs text-mute" data-testid="voice-status">
                {needsTap ? 'Tap to talk' : STATUS[phase]}
              </span>
              {!active && (
                <button onClick={() => setOpen(false)} className="grid size-7 place-items-center rounded-full text-mute hover:bg-ink/[0.06] hover:text-ink" aria-label="Close">
                  <X className="size-4" />
                </button>
              )}
            </header>
            <div className="max-h-[42vh] space-y-2.5 overflow-y-auto px-4 py-3" aria-live="polite">
              {needsTap ? (
                <button onClick={() => void start()} className="w-full rounded-2xl bg-ink px-4 py-3 text-sm font-medium text-milk" data-testid="voice-tap-to-talk">
                  I heard you. Tap here so I can talk back.
                </button>
              ) : lines.length === 0 ? (
                <p className="text-sm text-mute">{phase === 'connecting' ? 'One moment…' : `Say what you need, like “Give Jesse the Sunday video edit, due tomorrow evening.”`}</p>
              ) : (
                lines.map((l, i) => (
                  <p key={i} className={cx('text-sm leading-snug', l.who === 'you' ? 'text-mute' : 'text-ink', !l.final && 'opacity-80')}>
                    <span className="mr-1.5 text-[0.6875rem] font-medium uppercase tracking-wide text-faint">{l.who === 'you' ? 'You' : name}</span>
                    {l.text}
                  </p>
                ))
              )}
              {sound === 'blocked' && (
                <button
                  onClick={() => {
                    player.current.unlock();
                    setSound('ok');
                  }}
                  className="w-full rounded-2xl bg-ink px-4 py-3 text-sm font-medium text-milk"
                  data-testid="voice-unmute"
                >
                  Your browser is holding my voice back. Tap here to hear me.
                </button>
              )}
              {sound === 'no-audio' && (
                <p className="rounded-xl bg-s-open-soft px-3 py-2 text-[0.8125rem] text-s-open-ink" data-testid="voice-no-audio">
                  No sound came back for that answer, only words. Try again; if it keeps happening, tell the workspace owner.
                </p>
              )}
              {actions.map((a, i) => (
                <p key={`a${i}`} className={cx('flex items-start gap-2 rounded-xl px-3 py-2 text-[0.8125rem]', a.ok ? 'bg-s-done-soft text-s-done-ink' : 'bg-s-open-soft text-s-open-ink')} data-testid="voice-action">
                  {a.ok ? <Check className="mt-0.5 size-3.5 shrink-0" /> : <X className="mt-0.5 size-3.5 shrink-0" />}
                  {a.text}
                </p>
              ))}
            </div>
            {!active && !needsTap && !handsFree && wakeWordSupported() && (
              <footer className="border-t border-line px-4 py-2.5">
                <button onClick={() => void enableHandsFree()} className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2 hover:text-ink" data-testid="voice-enable-wake">
                  <Ear className="size-3.5" /> Wake me by voice: turn on “Hey {name}”
                </button>
              </footer>
            )}
            {active && (
              <footer className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
                <span className="text-xs text-faint">Say “thank you” when you’re done</span>
                <button onClick={end} className="inline-flex items-center gap-1.5 rounded-full bg-s-open-soft px-3 py-1.5 text-xs font-medium text-s-open-ink hover:brightness-95" data-testid="voice-end">
                  <PhoneOff className="size-3.5" /> End
                </button>
              </footer>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="pointer-events-auto flex items-center gap-2">
        <AnimatePresence>
          {!active && wake === 'listening' && (
            <motion.span
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 8 }}
              className="surface hidden rounded-full px-3 py-1.5 text-xs text-mute shadow-[var(--shadow-card)] sm:inline-flex"
              data-testid="voice-wake-hint"
            >
              <Ear className="mr-1.5 size-3.5" /> Say “Hey {name}”
            </motion.span>
          )}
        </AnimatePresence>
        <motion.button
          onClick={() => (active ? end() : void start())}
          whileTap={{ scale: 0.92 }}
          className={cx('relative grid size-14 place-items-center rounded-full text-milk shadow-[var(--shadow-float)]', active ? 'bg-s-open' : 'obsidian')}
          aria-label={active ? `End the conversation with ${name}` : `Talk to ${name}`}
          title={active ? 'End' : `Talk to ${name}${handsFree ? ` (or say “Hey ${name}”)` : ''}`}
          data-testid="voice-orb"
        >
          {active && <motion.span className="absolute inset-0 rounded-full bg-s-open/40" animate={{ scale: 1 + Math.min(level * 2.2, 0.6) }} transition={{ duration: 0.12 }} aria-hidden />}
          {phase === 'speaking' ? (
            <span className="relative flex h-5 items-end gap-[3px]" aria-hidden>
              {[0, 1, 2, 3].map((i) => (
                <motion.span key={i} className="w-[3px] rounded-full bg-milk" animate={{ height: [6, 18, 9, 15, 6] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.12 }} />
              ))}
            </span>
          ) : (
            <Mic className="relative size-6" />
          )}
          {!active && handsFree && wake === 'listening' && <span className="absolute right-1 top-1 size-2.5 rounded-full bg-s-done ring-2 ring-paper" aria-hidden />}
        </motion.button>
      </div>
    </div>
  );
}

/** The menu row: turn "Hey <name>" listening on or off on this device. */
export function HandsFreeToggle({ name, className }: { name: string; className?: string }) {
  const on = useHandsFree();
  const supported = wakeWordSupported();
  return (
    <button
      role="menuitemcheckbox"
      aria-checked={on}
      disabled={!supported}
      onClick={() => (on ? setHandsFree(false) : void enableHandsFree())}
      className={cx('mx-1 mt-1.5 flex w-[calc(100%-8px)] items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm text-ink-2 outline-none transition-colors hover:bg-ink/[0.05] hover:text-ink focus-visible:bg-ink/[0.05] disabled:opacity-50', className)}
      title={supported ? undefined : 'Hands-free needs Chrome or Edge. You can still tap the round button to talk.'}
      data-testid="hands-free-toggle"
    >
      <Ear className={cx('size-4', !on && 'text-faint')} />
      <span className="min-w-0 flex-1 truncate">“Hey {name}”</span>
      <span className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors duration-300', on ? 'bg-ink' : 'bg-line-2')}>
        <motion.span className="absolute top-0.5 size-4 rounded-full bg-paper shadow" animate={{ left: on ? 18 : 2 }} transition={{ type: 'spring', stiffness: 600, damping: 32 }} />
      </span>
    </button>
  );
}
