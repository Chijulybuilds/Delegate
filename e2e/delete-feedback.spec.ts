import { expect, test } from '@playwright/test';
import { card, loginAs, resetDemo } from './helpers';

test.describe('Delete a task, and send feedback', () => {
  test.beforeEach(async ({ request }) => {
    await resetDemo(request);
  });

  test('the owner deletes a task after confirming; team members have no delete button', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    const first = page.getByTestId('task-card').first();
    const title = (await first.getAttribute('data-task-title'))!;
    await first.getByText(title, { exact: true }).click();
    await expect(page.getByTestId('drawer-title')).toHaveText(title);
    await page.getByTestId('drawer-delete').click();
    const dialog = page.getByTestId('delete-dialog');
    await expect(dialog).toContainText('can’t be undone');
    await page.getByRole('button', { name: 'Cancel' }).click(); // changed my mind: nothing happens
    await expect(card(page, title)).toBeVisible();
    await page.getByTestId('drawer-delete').click();
    await page.getByTestId('delete-confirm').click();
    await expect(page.getByText(/^Deleted DLG-\d+/)).toBeVisible();
    await expect(card(page, title)).toHaveCount(0);

    await loginAs(page, 'demo-tunde');
    const mine = page.getByTestId('task-card').first();
    await mine.getByText((await mine.getAttribute('data-task-title'))!, { exact: true }).click();
    await expect(page.getByTestId('drawer-title')).toBeVisible();
    await expect(page.getByTestId('drawer-delete')).toHaveCount(0);
  });

  test('anyone can send feedback from the sidebar', async ({ page }) => {
    await loginAs(page, 'demo-tunde');
    await page.getByTestId('nav-feedback').click();
    await expect(page.getByRole('heading', { name: 'Feedback' })).toBeVisible();
    await page.getByTestId('feedback-kind-problem').click();
    await page.getByTestId('feedback-message').fill('The proof upload button is hard to find on my phone.');
    await page.getByTestId('feedback-star-4').click();
    await page.getByTestId('feedback-send').click();
    await expect(page.getByTestId('feedback-thanks')).toContainText('Thank you');
  });
});
