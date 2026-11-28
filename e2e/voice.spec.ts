import { expect, test } from '@playwright/test';
import { card, choose, loginAs, resetDemo } from './helpers';

const MOCK = `http://localhost:${Number(process.env.E2E_PORT ?? 3100) + 99}`;

test.describe('Voice assistant', () => {
  test.beforeEach(async ({ request }) => {
    await resetDemo(request);
  });

  test('tap, talk, and it gives out the task you asked for, then says goodbye', async ({ page, request }) => {
    await loginAs(page, 'demo-ada');
    const orb = page.getByTestId('voice-orb');
    await expect(orb).toHaveAttribute('aria-label', 'Talk to Lumen & Co.');
    await orb.click();

    const panel = page.getByTestId('voice-panel');
    await expect(panel).toBeVisible();
    // Like Siri, it answers first, by name, out loud.
    await expect(panel).toContainText('Hi Ada, what can I do for you?');
    await expect(page.getByTestId('voice-status')).toHaveText('Speaking');
    await expect(panel).toContainText('Give Maya a quick task to call the venue');
    await expect(page.getByTestId('voice-action')).toContainText(/Created DLG-\d+ “Call the venue” for Maya Chen, Quick/);
    await expect(panel).toContainText('Done. Maya has it.');
    await expect(panel.getByText('Give Maya a quick task to call the venue')).toHaveCount(1); // each line once
    await expect(panel.getByText('Done. Maya has it.')).toHaveCount(1);
    // It hung up after the goodbye, and the board already shows the new task.
    await expect(orb).toHaveAttribute('aria-label', /Talk to/, { timeout: 15_000 });
    await expect(page.getByTestId('lane-open').locator(card(page, 'Call the venue'))).toContainText('Maya');

    // Google saw a locked, one-use pass for this workspace's assistant, and Delegate's answer.
    const state = (await (await request.get(`${MOCK}/state`)).json()) as { tokens: Array<{ request: { uses: number; bidiGenerateContentSetup: { systemInstruction: { parts: Array<{ text: string }> } } } }>; sessions: Array<{ audioChunks: number; silentChunks: number; texts: string[]; toolResponses: Array<{ id: string; response: { ok: boolean } }> }> };
    const last = state.tokens[state.tokens.length - 1]!.request;
    expect(last.uses).toBe(1);
    expect(last.bidiGenerateContentSetup.systemInstruction.parts[0]!.text).toContain('Hey Lumen & Co.');
    const session = state.sessions[state.sessions.length - 1]!;
    expect(session.audioChunks).toBeGreaterThanOrEqual(3); // the microphone was streamed
    expect(session.texts[0]).toContain('Ada just said "Hey Lumen & Co."');
    // The 1.5 s greeting really played, and the microphone stayed shut meanwhile (no hearing itself).
    expect(session.silentChunks).toBeGreaterThanOrEqual(12);
    await expect(page.getByTestId('voice-unmute')).toHaveCount(0);
    await expect(page.getByTestId('voice-no-audio')).toHaveCount(0);
    expect(session.toolResponses.find((r) => r.id === 'c1')?.response.ok).toBe(true);
  });

  test('the owner names it and picks its voice; everyone can turn on "Hey …" for their device', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.goto('/app/settings');
    const cardEl = page.getByTestId('assistant-card');
    await cardEl.getByTestId('assistant-name').fill('Flag of Jesus');
    await choose(page, 'assistant-voice', 'Puck');
    await cardEl.getByTestId('assistant-save').click();
    await expect(page.getByText('Saved. Say “Hey Flag of Jesus”.')).toBeVisible();
    await expect(page.getByTestId('voice-orb')).toHaveAttribute('aria-label', 'Talk to Flag of Jesus');

    await page.locator('[data-testid="user-menu"]:visible').first().click();
    const toggle = page.getByTestId('hands-free-toggle');
    await expect(toggle).toContainText('“Hey Flag of Jesus”');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    // The same switch sits on the settings card, for this device.
    await page.keyboard.press('Escape');
    await expect(cardEl.getByTestId('assistant-wake')).toBeChecked();
    await cardEl.getByTestId('assistant-wake').uncheck();
    await page.locator('[data-testid="user-menu"]:visible').first().click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');

    // Staff can talk to it too (with their own permissions); only the owner sets it up.
    await loginAs(page, 'demo-tunde');
    await expect(page.getByTestId('voice-orb')).toHaveAttribute('aria-label', 'Talk to Flag of Jesus');
  });

  test('turned off, it disappears', async ({ page }) => {
    await loginAs(page, 'demo-ada');
    await page.goto('/app/settings');
    await page.getByTestId('assistant-enabled').uncheck();
    await page.getByTestId('assistant-save').click();
    await expect(page.getByText('Voice assistant turned off')).toBeVisible();
    await expect(page.getByTestId('voice-orb')).toHaveCount(0);
  });
});
