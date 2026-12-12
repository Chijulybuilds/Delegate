import { expect, test } from '@playwright/test';

/**
 * Billing is switched off by default (the beta). This runs against the second app server, which
 * keeps the default: no trial clock, no Billing tab, nothing to pay.
 */
test.describe('Free beta (billing off)', () => {
  test('a new workspace gets everything with no trial countdown and no way to pay', async ({ page }) => {
    // No prices anywhere on the site while billing is off.
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Get started' }).first()).toBeVisible();
    await expect(page.locator('#pricing')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Pricing' })).toHaveCount(0);
    await expect(page.getByText('$8')).toHaveCount(0);

    await page.goto('/login?intent=signup');
    await page.getByLabel('Full name').fill('Ifeoma Obi');
    await page.getByLabel('Work email').fill(`ifeoma.${Date.now()}@beta.example`);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.waitForURL('**/onboarding');
    await page.getByLabel('Company or team name').fill('Beta Kitchens');
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL('**/app');

    await expect(page.getByTestId('plan-card')).toContainText('Free during the beta');
    await expect(page.getByTestId('plan-card')).not.toContainText('trial');
    await expect(page.getByTestId('trial-banner')).toHaveCount(0);

    await page.goto('/app/settings?tab=billing');
    await expect(page.getByRole('tab', { name: 'Workspace' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Billing' })).toHaveCount(0);
  });
});
