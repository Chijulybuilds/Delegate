import { expect, test } from '@playwright/test';
import { card, choose, lane, loginAs, resetDemo } from './helpers';

const sel = (title: string) => `[data-testid="task-card"][data-task-title="${title}"]`;

test.describe.serial('Accountability loop: Red → Amber → Green → Blue ✓', () => {
  const title = `Send Q4 vendor summary ${Date.now().toString(36)}`;

  test.beforeAll(async ({ request }) => {
    await resetDemo(request);
  });

  test('a manager assigns a task — it lands red', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.getByTestId('new-task').click();
    await page.getByTestId('task-title').fill(title);
    await page.getByLabel('Brief').fill('One-page summary of all Q4 vendor spend, sent to finance.');
    await choose(page, 'task-assignee', 'demo-tunde');
    await page.getByTestId('task-submit').click();
    await expect(lane(page, 'open').locator(sel(title))).toBeVisible();
    await expect(card(page, title)).toHaveAttribute('data-status', 'open');
  });

  test('the assignee starts it (amber) and submits proof (green)', async ({ page }) => {
    await loginAs(page, 'demo-tunde');
    const c = card(page, title);
    await expect(c.getByTestId('quick-approve')).toHaveCount(0);
    await c.getByTestId('quick-start').click();
    await expect(lane(page, 'active').locator(sel(title))).toBeVisible();

    await c.getByTestId('quick-submit').click();
    await expect(page.getByTestId('proof-form')).toBeVisible();
    // Proof is mandatory.
    await page.getByTestId('proof-submit').click();
    await expect(page.getByText('Add a link, a note or a file as proof')).toBeVisible();

    // An empty file (a screenshot still in OneDrive, say) is explained and left out, not a cryptic error.
    await page.getByTestId('proof-file').setInputFiles({ name: 'Screenshot 2026-12-01.png', mimeType: 'image/png', buffer: Buffer.alloc(0) });
    await expect(page.getByText(/is empty \(0 bytes\)/)).toBeVisible();
    await expect(page.getByTestId('proof-form')).not.toContainText('Screenshot 2026-12-01.png');

    await page.getByTestId('proof-url').fill('https://docs.example.com/q4-vendor-summary');
    await page.getByTestId('proof-note').fill('Summary sent to finance — 12 vendors, 3 flagged for renegotiation.');
    await page.getByTestId('proof-file').setInputFiles({ name: 'vendors.png', mimeType: 'image/png', buffer: Buffer.from('a real screenshot') });
    await page.getByTestId('proof-submit').click();
    await expect(page.getByTestId('proof-list')).toContainText('docs.example.com/q4-vendor-summary');
    await expect(page.getByTestId('proof-list')).toContainText('vendors.png');
    await page.keyboard.press('Escape');
    await expect(lane(page, 'done').locator(sel(title))).toBeVisible();
  });

  test('the manager audits it — blue, sealed in the ledger', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await card(page, title).getByTestId('quick-approve').click();
    await expect(lane(page, 'approved').locator(sel(title))).toBeVisible();
    // Once the lane-change animation settles there is exactly one card, and it is blue.
    await expect(card(page, title)).toHaveCount(1);
    await expect(card(page, title)).toHaveAttribute('data-status', 'approved');

    await page.getByRole('link', { name: 'Activity' }).click();
    await expect(page.getByTestId('heartbeat-list').first()).toContainText(`audited and closed “${title}”`);
    await expect(page.getByTestId('heartbeat-list').first()).toContainText(`Tunde Bakare submitted proof “${title}”`);
  });

  test('task history is recorded in order in the drawer', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await card(page, title).click();
    await expect(page.getByTestId('drawer-title')).toHaveText(title);
    const activity = page.getByRole('dialog', { name: 'Task details' });
    await expect(activity).toContainText('Ada Okafor audited and closed');
    await expect(activity).toContainText('Tunde Bakare started');
    await expect(activity).toContainText('Ada Okafor assigned');
  });
});

test.describe('Collaboration', () => {
  test.beforeEach(async ({ request }) => {
    await resetDemo(request);
  });

  test('Blocker Ping reaches the teammate being waited on', async ({ page }) => {
    await loginAs(page, 'demo-maya');
    await card(page, 'Write job post for ops associate').click();
    await page.getByTestId('action-block').click();
    await page.getByTestId('block-reason').fill('Need the approved salary band before posting.');
    await choose(page, 'block-waiting-on', 'demo-kemi');
    await page.getByTestId('block-submit').click();
    await expect(page.getByText('It’s in History → Blocked until it’s unblocked.')).toBeVisible();
    await expect(page.getByTestId('action-unblock')).toBeVisible();
    await page.keyboard.press('Escape');
    // Blocked work leaves the lanes: it waits on History → Blocked.
    await expect(card(page, 'Write job post for ops associate')).toHaveCount(0);
    await page.goto('/app/waiting?view=blocked');
    await expect(page.getByTestId('lane-blocked').locator(card(page, 'Write job post for ops associate'))).toHaveAttribute('data-status', 'blocked');

    await loginAs(page, 'demo-kemi');
    const banner = page.getByTestId('blocker-banner');
    await expect(banner).toContainText('waiting on you');
    await expect(banner).toContainText('Write job post for ops associate');
  });

  test('micro-chat stays attached to the task', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await card(page, 'Finalize Q4 board deck').click();
    await page.getByTestId('chat-input').fill('Looks sharp — send it to the board by five.');
    await page.getByTestId('chat-input').press('Enter');
    await expect(page.getByTestId('chat-list')).toContainText('Looks sharp — send it to the board by five.');
  });

  test('the chat shows each person’s profile picture, not just their initials', async ({ page }) => {
    // Give everyone a photo, as signing up with Google does.
    const photo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#2b7fff"/></svg>')}`;
    await page.route('**/api/workspace', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.members = body.members.map((m: { avatarUrl: string | null }) => ({ ...m, avatarUrl: photo }));
      await route.fulfill({ response: res, json: body });
    });
    await loginAs(page, 'demo-ada');
    await card(page, 'Finalize Q4 board deck').click();
    await page.getByTestId('chat-input').fill('Photo check');
    await page.getByTestId('chat-input').press('Enter');
    await expect(page.getByTestId('chat-list')).toContainText('Photo check');
    await expect(page.getByTestId('chat-list').locator(`img[src="${photo}"]`).first()).toBeVisible();
  });

  test('only the owner sees the invite code', async ({ page }) => {
    await loginAs(page, 'demo-kemi'); // a manager
    await page.getByRole('link', { name: 'Team', exact: true }).click();
    await expect(page.getByTestId('invite-owner-only')).toContainText('Ada Okafor');
    await expect(page.getByTestId('invite-code')).toHaveCount(0);
    await expect(page.getByText('LUMEN-2026')).toHaveCount(0);
    await page.goto('/app/settings?tab=workspace');
    await expect(page.getByTestId('settings-invite-code')).toHaveCount(0);

    await loginAs(page, 'demo-ada');
    await page.getByRole('link', { name: 'Team', exact: true }).click();
    await expect(page.getByTestId('invite-code')).toHaveText('LUMEN-2026');
    await expect(page.getByTestId('regenerate-invite')).toBeVisible();
  });

  test('staff see only their own work; the owner sees everyone and can filter by person', async ({ page }) => {
    await loginAs(page, 'demo-tunde');
    await expect(page.getByTestId('task-card').first()).toBeVisible();
    await expect(page.getByTestId('task-card').filter({ hasNotText: 'Tunde' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Everyone' })).toHaveCount(0); // no team filters for staff
    await expect(page.getByTestId('nav-audits')).toHaveCount(0);

    await loginAs(page, 'demo-ada');
    await expect(page.getByTestId('task-card').filter({ hasText: 'Maya' }).first()).toBeVisible();
    await expect(page.getByTestId('task-card').filter({ hasText: 'Tunde' }).first()).toBeVisible();
    await choose(page, 'filter-person', 'demo-maya');
    await expect(page.getByTestId('task-card').filter({ hasNotText: 'Maya' })).toHaveCount(0);
  });

  test('Velocity Pulse and Standup-in-a-Box render from the ledger', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.getByRole('link', { name: 'Insights' }).click();
    await expect(page.getByTestId('kpi-completed')).toBeVisible();
    await page.getByTestId('all-numbers').click();
    await expect(page.getByTestId('velocity-table').locator('tbody tr')).toHaveCount(6);
    await page.keyboard.press('Escape');
    await page.getByTestId('morning-brief').click();
    const brief = page.getByTestId('standup-brief');
    await expect(brief).toContainText('Blockers');
    await expect(brief).toContainText('Negotiate courier contract renewal');
  });
});

test.describe('Sign-up and onboarding', () => {
  test.beforeEach(async ({ request }) => {
    await resetDemo(request);
  });

  test('protected routes send visitors to sign in', async ({ page }) => {
    await page.goto('/app/velocity');
    await expect(page).toHaveURL(/\/login/);
  });

  test('a new company creates a workspace and assigns its first task', async ({ page }) => {
    await page.goto('/login?intent=signup');
    await page.getByLabel('Full name').fill('Chidi Nwosu');
    await page.getByLabel('Work email').fill(`chidi.${Date.now()}@northstar.example`);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.waitForURL('**/onboarding');
    await page.getByLabel('Company or team name').fill('Northstar Logistics');
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL('**/app');
    await expect(page.getByTestId('workspace-name')).toHaveText('Northstar Logistics');
    await expect(page.getByText('Your board is empty')).toBeVisible();

    await page.getByTestId('new-task').click();
    await page.getByTestId('task-title').fill('Map the delivery routes for December');
    await page.getByTestId('task-submit').click();
    await expect(card(page, 'Map the delivery routes for December')).toBeVisible();

    await page.getByRole('link', { name: 'Team', exact: true }).click();
    await expect(page.getByTestId('invite-code')).toHaveText(/^NORTHS-[A-Z0-9]{4}$/);
  });

  test('a teammate joins with the invite code', async ({ page }) => {
    await page.goto('/login?intent=signup');
    await page.getByLabel('Full name').fill('Bisi Ade');
    await page.getByLabel('Work email').fill(`bisi.${Date.now()}@lumen.example`);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.waitForURL('**/onboarding');
    await page.getByLabel('Invite code').fill('LUMEN-2026');
    await page.getByRole('button', { name: 'Join workspace' }).click();
    await page.waitForURL('**/app');
    await expect(page.getByTestId('workspace-name')).toHaveText('Lumen & Co.');
    // A new teammate sees only their own work: nothing yet, and none of the others' tasks.
    await expect(page.getByText('Your board is empty')).toBeVisible();
    await expect(card(page, 'Finalize Q4 board deck')).toHaveCount(0);
    // Staff cannot assign work to other people.
    await page.getByTestId('new-task').click();
    await expect(page.getByTestId('task-assignee')).toBeDisabled();
  });
});
