import { expect, test } from '@playwright/test';
import { card, choose, loginAs, resetDemo } from './helpers';

test.describe('Fair Insights', () => {
  // The sample workspace runs on Lagos time; deadlines are suggested in the workspace's time zone.
  test.use({ timezoneId: 'Africa/Lagos' });
  test.beforeEach(async ({ request }) => {
    await resetDemo(request);
  });

  test('weighted scheduling: a task is weighed from its words, and its deadline allows for the person’s workload', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.getByTestId('new-task').click();
    const title = page.getByTestId('task-title');
    await title.fill('Call the pastor about Sunday');
    await expect(page.getByTestId('task-size')).toHaveAttribute('data-value', 'xs');
    await title.fill('Edit the 1-hour conference video');
    await expect(page.getByTestId('task-size')).toHaveAttribute('data-value', 'l');
    await expect(page.getByText(/A fair time for a large task\. \w+ has/)).toBeVisible(); // and the assignee's workload
    await expect(page.getByTestId('task-due')).toContainText('18:00'); // an evening deadline
    await page.getByTestId('task-submit').click();
    await card(page, 'Edit the 1-hour conference video').click();
    await expect(page.getByTestId('drawer-size')).toHaveAttribute('data-value', 'l');
    await choose(page, 'drawer-size', 'xl');
    await expect(page.getByText('Task updated')).toBeVisible();
  });

  test('Insights: a points leaderboard in plain numbers, a size filter, and a day you can click into', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.getByRole('link', { name: 'Insights' }).click();
    await page.getByTestId('insights-tab-numbers').click();
    const rows = page.getByTestId('leaderboard-row');
    await expect(rows).toHaveCount(6);
    await expect(rows.first().getByTestId('row-finished')).toContainText(/\d+ of \d+/);
    await expect(rows.last()).toContainText(/No tasks|Nothing finished/); // the owner hands work out
    await page.getByTestId('how-scored').click();
    await expect(page.getByTestId('how-scored-text')).toContainText('Five video edits outweigh twenty-five phone calls');

    // One kind of work only.
    await choose(page, 'insights-size', 'l');
    await expect(page.getByTestId('leaderboard-scope')).toContainText('Large tasks only');
    await choose(page, 'insights-size', 'all');

    // One day: pick it from the calendar at the top, or click a bar.
    await page.getByTestId('insights-day').click();
    await page.getByTestId('insights-day-yesterday').click();
    await expect(page.getByTestId('insights-day')).toContainText(/\d+ \w{3}/);
    await expect(page.getByTestId('kpi-completed')).toContainText('Yesterday');
    await expect(page.getByTestId('leaderboard-scope')).toContainText('Yesterday');
    await expect(page.getByTestId('leaderboard-row').first()).not.toContainText(/No tasks|Nothing finished/); // someone finished work yesterday
    await page.getByTestId('insights-day').click();
    const marked = page.getByTestId('insights-day-panel').locator('button[data-day]:has(span)');
    await expect(marked.first()).toBeVisible(); // days with work carry a dot
    await marked.first().click();
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    await page.getByTestId('chart-day').nth(3).click();
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    await page.getByTestId('insights-day-clear').click();
    await expect(page.getByTestId('insights-day')).toContainText('All 14 days');
    await expect(page.getByTestId('leaderboard-scope')).toContainText('last 14 days');
  });

  test('the owner’s Insights, simply: an overview with who’s leading, then on time and what needs attention', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.getByRole('link', { name: 'Insights' }).click();
    // Overview: how the team is doing, and who's leading.
    await expect(page.getByTestId('insights-tab-overview')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('section-team')).toContainText('How is the team doing?');
    await expect(page.getByTestId('segmented-bar')).toBeVisible();
    await expect(page.getByTestId('section-team')).toContainText('Done and checked');
    await expect(page.getByTestId('podium-card')).toHaveCount(3);
    await expect(page.getByTestId('points-row')).toHaveCount(6);
    await expect(page.getByTestId('velocity-table')).toHaveCount(0); // the full table waits on "All numbers"

    // On time & attention.
    await page.getByTestId('insights-tab-ontime').click();
    await expect(page.getByTestId('section-on-time')).toContainText('Is work done on time?');
    await expect(page.getByTestId('on-time-row').first()).toBeVisible();
    const overdue = page.getByTestId('attention-overdue');
    await expect(overdue).toContainText('Patch dependency CVE in image service');
    await overdue.getByTestId('attention-task').first().click();
    await expect(page.getByTestId('drawer-title')).toHaveText('Patch dependency CVE in image service');
    await expect(page).toHaveURL(/tab=ontime/);
  });

  test('team members see "My insights": only their own work, never the team', async ({ page }) => {
    await loginAs(page, 'demo-tunde');
    await page.getByRole('link', { name: 'Insights' }).click();
    await expect(page.getByRole('heading', { name: 'My insights' })).toBeVisible();
    await expect(page.getByTestId('my-tiles')).toContainText('Tasks finished');
    await expect(page.getByTestId('my-work')).toContainText('What you finished');
    await expect(page.getByTestId('leaderboard-row')).toHaveCount(0); // no leaderboard
    await expect(page.getByText('Sara Idowu')).toHaveCount(0); // no teammates
    await expect(page.getByText('Standup', { exact: true })).toHaveCount(0); // the team standup is the owner's
    // Yesterday: how did I do?
    await page.getByTestId('insights-day').click();
    await page.getByTestId('insights-day-yesterday').click();
    await expect(page.getByTestId('kpi-completed')).toContainText('Yesterday');
    await page.getByTestId('how-scored').click();
    await expect(page.getByTestId('how-scored-text')).toContainText('Only you and your workspace owner');
  });
});
