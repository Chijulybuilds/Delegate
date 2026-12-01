import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod/v4';
import { estimateSize, SIZE_META, TASK_SIZES, type AiVerdict, type TaskSize } from '@delegate/shared';
import type { AppConfig } from '../config.js';

export interface ProofCheckInput {
  title: string;
  description: string;
  proofs: Array<{ kind: string; url: string | null; note: string | null; fileName: string | null }>;
}

export interface ProofCheckResult {
  verdict: AiVerdict;
  reason: string;
}

export interface ProofVerifier {
  readonly enabled: boolean;
  check(input: ProofCheckInput): Promise<ProofCheckResult | null>;
}

const VerdictSchema = z.object({
  verdict: z.enum(['pass', 'review', 'fail']),
  reason: z.string(),
});

const SYSTEM_PROMPT = `You review "proof of work" that a team member attached when marking a task as done.
Decide whether the proof plausibly shows the task was completed as described.

- "pass": the proof directly addresses the task and contains specific evidence (a relevant link, concrete numbers, a deliverable).
- "review": the proof is related but vague, partial, or impossible to judge from text alone — a human should look.
- "fail": the proof is unrelated to the task, empty of substance, or contradicts completion.

You cannot open links; judge a link only by its domain and path. Be fair: short proofs can still pass if they are specific.
The reason is shown to the manager next to the task. Write one sentence, at most 25 words, plain language, no preamble.`;

/** Advisory AI check of proof-of-work. Managers still make the final call. */
export class ClaudeProofVerifier implements ProofVerifier {
  readonly enabled = true;
  private client: Anthropic;

  constructor(
    apiKey: string,
    private model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: 15_000, maxRetries: 1 }); // worst case ~30 s, inside the 60 s function limit
  }

  async check(input: ProofCheckInput): Promise<ProofCheckResult | null> {
    const proofText = input.proofs
      .map((p, i) => {
        const parts = [`#${i + 1} (${p.kind})`];
        if (p.url) parts.push(`url: ${p.url}`);
        if (p.fileName) parts.push(`file: ${p.fileName}`);
        if (p.note) parts.push(`note: ${p.note}`);
        return parts.join(' | ');
      })
      .join('\n');

    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 1024,
        // Route policy declines to the model's default fallback instead of failing the check.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(VerdictSchema) },
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: `<task>\n<title>${input.title}</title>\n<description>${input.description || '(no description)'}</description>\n</task>\n<proof>\n${proofText}\n</proof>`,
          },
        ],
      });

      if (response.stop_reason === 'refusal' || !response.parsed_output) return null;
      return { verdict: response.parsed_output.verdict, reason: response.parsed_output.reason.slice(0, 300) };
    } catch (error) {
      // Verification is advisory: never block a submission because the AI call failed.
      if (error instanceof Anthropic.RateLimitError) console.warn('[ai] proof check rate limited');
      else if (error instanceof Anthropic.APIError) console.warn(`[ai] proof check failed (${error.status}): ${error.message}`);
      else console.warn('[ai] proof check failed', error);
      return null;
    }
  }
}

export const disabledVerifier: ProofVerifier = { enabled: false, check: async () => null };

export function createVerifier(config: AppConfig): ProofVerifier {
  return config.ai ? new ClaudeProofVerifier(config.ai.apiKey, config.ai.model) : disabledVerifier;
}

/* ------------------------------- Task size estimates ------------------------------- */

/** Sizes tasks nobody sized, from their title and brief, so Insights can weigh complex work fairly. */
export interface TaskSizer {
  /** "ai" when Claude estimates; "rules" when it's the built-in word rules. */
  readonly method: 'ai' | 'rules';
  estimate(tasks: Array<{ id: string; title: string; description: string }>): Promise<Map<string, TaskSize>>;
  /** One task, as it's being written: its size and a one-line reason a manager can read. */
  weigh(task: { title: string; description: string }): Promise<{ size: TaskSize; reason: string; method: 'ai' | 'rules' }>;
}

const WeighSchema = z.object({ size: z.enum(TASK_SIZES), reason: z.string() });

/** The word rules' answer, with a reason in the same plain words. */
function ruleWeigh(task: { title: string; description: string }) {
  const size = estimateSize(task.title, task.description);
  return { size, reason: `${SIZE_META[size].label}: ${SIZE_META[size].hint.charAt(0).toLowerCase()}${SIZE_META[size].hint.slice(1)}.`, method: 'rules' as const };
}

const SizesSchema = z.object({
  sizes: z.array(z.object({ id: z.string(), size: z.enum(TASK_SIZES) })),
});

const SIZE_PROMPT = `You estimate how much work each task is, for a team task tracker. Sizes:
- xs (Quick): minutes. A phone call, a text or WhatsApp message, sending a link, a quick reply.
- s (Small): about an hour. An email with an attachment, booking or ordering something, a short list, collating names.
- m (Medium): a few hours. Reviewing, coordinating, a flyer or poster, a short article, fixing something routine.
- l (Large): about a day of focused work. Editing a 1-hour video, designing a brochure, a report or proposal, a full presentation.
- xl (Huge): several days. Building a website or app, a campaign, a migration, writing guidelines or a curriculum.
Judge the work itself, not how urgent or important it sounds. If the wording is vague, pick m.
Return one entry for every task id you were given.`;

const WEIGH_PROMPT = `${SIZE_PROMPT}
This time there is one task, being written in a form right now. Also give the reason: one short sentence (at most 14 words) that a manager reads under the size. Name the work and how long it takes, for example "Editing a 1-hour video is about a day of focused work."`;

const BATCH = 50;

export class ClaudeTaskSizer implements TaskSizer {
  readonly method = 'ai' as const;
  private client: Anthropic;
  /** The same words get the same answer (and cost nothing) while someone edits the form. */
  private weighed = new Map<string, { size: TaskSize; reason: string }>();

  constructor(
    apiKey: string,
    private model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 });
  }

  async estimate(tasks: Array<{ id: string; title: string; description: string }>): Promise<Map<string, TaskSize>> {
    const out = new Map<string, TaskSize>();
    for (let i = 0; i < tasks.length; i += BATCH) {
      const batch = tasks.slice(i, i + BATCH);
      const list = batch.map((t) => `<task id="${t.id}">\n<title>${t.title}</title>\n<brief>${(t.description || '').slice(0, 400)}</brief>\n</task>`).join('\n');
      try {
        const response = await this.client.beta.messages.parse({
          model: this.model,
          max_tokens: 4096,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'low', format: betaZodOutputFormat(SizesSchema) },
          system: SIZE_PROMPT,
          messages: [{ role: 'user', content: list }],
        });
        if (response.stop_reason !== 'refusal' && response.parsed_output) {
          const ids = new Set(batch.map((t) => t.id));
          for (const r of response.parsed_output.sizes) if (ids.has(r.id)) out.set(r.id, r.size);
        }
      } catch (error) {
        // Estimates are a convenience: whatever the AI couldn't size falls back to the word rules below.
        if (error instanceof Anthropic.RateLimitError) console.warn('[ai] size estimate rate limited');
        else if (error instanceof Anthropic.APIError) console.warn(`[ai] size estimate failed (${error.status}): ${error.message}`);
        else console.warn('[ai] size estimate failed', error);
      }
      for (const t of batch) if (!out.has(t.id)) out.set(t.id, estimateSize(t.title, t.description));
    }
    return out;
  }

  async weigh(task: { title: string; description: string }) {
    const key = `${task.title.trim().toLowerCase()}\n${task.description.trim().toLowerCase().slice(0, 400)}`;
    const known = this.weighed.get(key);
    if (known) return { ...known, method: 'ai' as const };
    try {
      // Someone is waiting in a form: answer quickly or fall back to the word rules.
      const response = await this.client.beta.messages.parse(
        {
          model: this.model,
          max_tokens: 2048,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'low', format: betaZodOutputFormat(WeighSchema) },
          system: WEIGH_PROMPT,
          messages: [{ role: 'user', content: `<task>\n<title>${task.title}</title>\n<brief>${task.description.slice(0, 400)}</brief>\n</task>` }],
        },
        { timeout: 12_000, maxRetries: 0 },
      );
      if (response.stop_reason !== 'refusal' && response.parsed_output) {
        const out = { size: response.parsed_output.size, reason: response.parsed_output.reason.trim().slice(0, 160) };
        if (this.weighed.size > 500) this.weighed.delete(this.weighed.keys().next().value!);
        this.weighed.set(key, out);
        return { ...out, method: 'ai' as const };
      }
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) console.warn('[ai] weigh rate limited');
      else if (error instanceof Anthropic.APIError) console.warn(`[ai] weigh failed (${error.status}): ${error.message}`);
      else console.warn('[ai] weigh failed', error);
    }
    return ruleWeigh(task);
  }
}

export const ruleSizer: TaskSizer = {
  method: 'rules',
  estimate: async (tasks) => new Map(tasks.map((t) => [t.id, estimateSize(t.title, t.description)])),
  weigh: async (task) => ruleWeigh(task),
};

export function createSizer(config: AppConfig): TaskSizer {
  return config.ai ? new ClaudeTaskSizer(config.ai.apiKey, config.ai.model) : ruleSizer;
}
