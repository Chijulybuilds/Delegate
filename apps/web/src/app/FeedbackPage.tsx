import { FEEDBACK_KINDS, type FeedbackKind } from '@delegate/shared';
import { useMutation } from '@tanstack/react-query';
import { Bug, Check, Heart, Lightbulb, MessageCircle, Star } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState, type FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { Button, Card, cx, EASE, Field, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { PageHeader } from './AppShell';

const KINDS: Record<FeedbackKind, { label: string; icon: typeof Lightbulb; prompt: string }> = {
  idea: { label: 'An idea', icon: Lightbulb, prompt: 'What would make Delegate better for your team?' },
  problem: { label: 'Something’s wrong', icon: Bug, prompt: 'What happened, and what did you expect? The page and steps help us fix it fast.' },
  praise: { label: 'Something I like', icon: Heart, prompt: 'What’s working well for you?' },
  other: { label: 'Something else', icon: MessageCircle, prompt: 'Tell us anything.' },
};

/** The page they were on before opening Feedback (AppShell notes it), to help us find a problem. */
function lastPage(): string | null {
  try {
    return sessionStorage.getItem('delegate.lastPage');
  } catch {
    return null;
  }
}

/**
 * Feedback (everyone, owner and team members): Delegate is in beta, and this is how people tell us
 * what to improve. What they send goes straight to the Delegate team.
 */
export default function FeedbackPage() {
  const toast = useToast();
  const [kind, setKind] = useState<FeedbackKind>('idea');
  const [rating, setRating] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  const send = useMutation({
    mutationFn: () => api.post('/feedback', { kind, rating, message: message.trim(), page: lastPage() }),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await send.mutateAsync();
      setSent(true);
      setMessage('');
      setRating(null);
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <div>
      <PageHeader title="Feedback" subtitle="Delegate is in beta, and you’re shaping it. Tell us what to improve, what’s broken, or what you love." />
      <div className="px-4 pb-16 sm:px-8">
        <Card className="max-w-2xl p-5 sm:p-7">
          <AnimatePresence mode="wait" initial={false}>
            {sent ? (
              <motion.div key="thanks" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: EASE }} className="py-6 text-center" data-testid="feedback-thanks">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-s-done-soft text-s-done-ink">
                  <Check className="size-6" />
                </span>
                <h2 className="mt-4 text-xl font-medium tracking-[-0.02em]">Thank you!</h2>
                <p className="mx-auto mt-1.5 max-w-sm text-sm text-mute">Your feedback went straight to the Delegate team. We read every message.</p>
                <Button className="mt-6" variant="outline" onClick={() => setSent(false)} data-testid="feedback-again">
                  Send more feedback
                </Button>
              </motion.div>
            ) : (
              <motion.form key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onSubmit={submit} className="space-y-6" data-testid="feedback-form">
                <div>
                  <p className="text-[0.8125rem] font-medium text-ink-2">What’s it about?</p>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="What’s it about?">
                    {FEEDBACK_KINDS.map((k) => {
                      const { label, icon: Icon } = KINDS[k];
                      const on = kind === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setKind(k)}
                          className={cx(
                            'flex flex-col items-center gap-1.5 rounded-2xl border px-3 py-3.5 text-[0.8125rem] transition-colors',
                            on ? 'border-ink bg-ink text-milk' : 'border-line text-ink-2 hover:border-line-2 hover:bg-ink/[0.03]',
                          )}
                          data-testid={`feedback-kind-${k}`}
                        >
                          <Icon className="size-[18px]" strokeWidth={1.8} />
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Field label="Your message">
                  <Textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder={KINDS[kind].prompt} rows={6} maxLength={4000} required minLength={3} data-testid="feedback-message" />
                </Field>

                <div>
                  <p className="text-[0.8125rem] font-medium text-ink-2">
                    How would you rate Delegate so far? <span className="font-normal text-faint">(optional)</span>
                  </p>
                  <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Rating">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={rating === n}
                        aria-label={`${n} out of 5`}
                        onClick={() => setRating(rating === n ? null : n)}
                        className="grid size-10 place-items-center rounded-full transition-transform hover:scale-110"
                        data-testid={`feedback-star-${n}`}
                      >
                        <Star className={cx('size-6', rating !== null && n <= rating ? 'fill-[#f5b301] text-[#f5b301]' : 'text-line-2')} strokeWidth={1.6} />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
                  <p className="text-xs text-faint">Sent with your name and workspace, so we can follow up.</p>
                  <Button type="submit" loading={send.isPending} disabled={message.trim().length < 3} data-testid="feedback-send">
                    Send feedback
                  </Button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </Card>
      </div>
    </div>
  );
}
