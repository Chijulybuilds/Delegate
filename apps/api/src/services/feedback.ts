import type { AdminFeedbackRow, Feedback, FeedbackKind, MemberRole } from '@delegate/shared';
import type { AppConfig } from '../config.js';
import type { Store } from '../store/types.js';
import type { Mailer } from './mail.js';

const KIND_LABEL: Record<FeedbackKind, string> = { idea: 'Idea', problem: 'Problem', praise: 'Praise', other: 'Feedback' };

/**
 * Beta feedback: anyone in a workspace (owner or team member) can tell us how to make Delegate
 * better. It's kept for the product team (admin console → Feedback) and, when email is set up,
 * also emailed to the admin address so nothing waits to be noticed.
 */
export class FeedbackService {
  constructor(
    private store: Store,
    private config: AppConfig,
    private mailer: Mailer,
  ) {}

  async send(
    ctx: { userId: string; orgId: string; role: MemberRole },
    input: { kind: FeedbackKind; rating?: number | null; message: string; page?: string | null },
    userAgent: string | null,
  ): Promise<Feedback> {
    const saved = await this.store.insertFeedback({
      orgId: ctx.orgId,
      userId: ctx.userId,
      role: ctx.role,
      kind: input.kind,
      rating: input.rating ?? null,
      message: input.message,
      page: input.page ?? null,
      userAgent: userAgent ? userAgent.slice(0, 300) : null,
    });
    const to = this.config.admin?.email;
    if (to && this.mailer.enabled) {
      const [profile, org] = await Promise.all([this.store.getProfile(ctx.userId), this.store.getOrg(ctx.orgId)]);
      const who = `${profile?.fullName ?? 'Someone'} (${ctx.role}${org ? `, ${org.name}` : ''})`;
      void this.mailer
        .send({
          to: [to],
          subject: `Delegate feedback · ${KIND_LABEL[input.kind]} from ${profile?.fullName ?? 'a beta tester'}`,
          text: [
            `${KIND_LABEL[input.kind]} from ${who}${profile?.email ? ` <${profile.email}>` : ''}`,
            input.rating ? `Rating: ${'★'.repeat(input.rating)}${'☆'.repeat(5 - input.rating)} (${input.rating}/5)` : null,
            input.page ? `Page: ${input.page}` : null,
            '',
            input.message,
          ]
            .filter((l) => l !== null)
            .join('\n'),
        })
        .catch(() => undefined);
    }
    return saved;
  }

  async list(limit = 300): Promise<AdminFeedbackRow[]> {
    const [items, profiles, orgs] = await Promise.all([this.store.listFeedback(limit), this.store.listProfiles(), this.store.listOrgs()]);
    const person = new Map(profiles.map((p) => [p.id, p]));
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    return items.map((f) => ({
      ...f,
      fullName: f.userId ? (person.get(f.userId)?.fullName ?? null) : null,
      email: f.userId ? (person.get(f.userId)?.email ?? null) : null,
      orgName: f.orgId ? (orgName.get(f.orgId) ?? null) : null,
    }));
  }
}
