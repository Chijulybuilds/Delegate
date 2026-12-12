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

  test('it stays open through a pause; mute stops it hearing, unmute carries on', async ({ page, request }) => {
    await loginAs(page, 'demo-ada');
    await page.getByTestId('voice-orb').click();
    const panel = page.getByTestId('voice-panel');
    const status = page.getByTestId('voice-status');
    await expect(panel).toContainText('Hi Ada, what can I do for you?');
    await page.getByTestId('voice-mute').click();
    await expect(status).toHaveText('Muted');
    await expect(page.getByTestId('voice-mute')).toHaveText(/Unmute/);
    // Several quiet seconds later it's still on, and while muted it heard nothing (the mic sent silence).
    await page.waitForTimeout(6000);
    await expect(status).toHaveText('Muted');
    const before = (await (await request.get(`${MOCK}/state`)).json()) as { sessions: Array<{ toolResponses: unknown[] }> };
    expect(before.sessions[before.sessions.length - 1]!.toolResponses).toHaveLength(0);

    await page.getByTestId('voice-mute').click();
    await expect(page.getByTestId('voice-action')).toContainText('Call the venue', { timeout: 15_000 });
    await expect(page.getByTestId('voice-orb')).toHaveAttribute('aria-label', /^Talk to/, { timeout: 15_000 });
  });

  test('if Google drops the line, it reconnects quietly and stays on until you end it', async ({ page, request }) => {
    await request.post(`${MOCK}/drop-next`);
    await loginAs(page, 'demo-ada');
    const before = ((await (await request.get(`${MOCK}/state`)).json()) as { sessions: unknown[] }).sessions.length;
    await page.getByTestId('voice-orb').click();
    await expect(page.getByTestId('voice-panel')).toContainText('Hi Ada, what can I do for you?');
    await expect.poll(async () => ((await (await request.get(`${MOCK}/state`)).json()) as { sessions: unknown[] }).sessions.length, { timeout: 15_000 }).toBe(before + 2);
    await expect(page.getByTestId('voice-status')).toHaveText(/Listening|Connecting/);
    await expect(page.getByTestId('voice-end')).toBeVisible();
    // The new line carries on without greeting again.
    const state = (await (await request.get(`${MOCK}/state`)).json()) as { sessions: Array<{ texts: string[] }> };
    expect(state.sessions[state.sessions.length - 1]!.texts).toHaveLength(0);
    await page.getByTestId('voice-end').click();
    await expect(page.getByTestId('voice-orb')).toHaveAttribute('aria-label', /^Talk to/);
  });

  test('"Hey …" wakes it, and the listener is not restarted over and over', async ({ page }) => {
    // A stand-in for the browser's speech recognition that counts how often it is created.
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown> & { __rec: { made: number; live: unknown } };
      w.__rec = { made: 0, live: null };
      class FakeRecognition {
        continuous = false;
        interimResults = false;
        lang = 'en';
        onresult: ((e: unknown) => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        constructor() {
          w.__rec.made++;
        }
        start() {
          w.__rec.live = this;
        }
        stop() {
          this.abort();
        }
        abort() {
          if (w.__rec.live === this) w.__rec.live = null;
        }
      }
      w.webkitSpeechRecognition = FakeRecognition;
      w.SpeechRecognition = FakeRecognition;
      w.__say = (text: string) => {
        const live = w.__rec.live as FakeRecognition | null;
        live?.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
        return !!live;
      };
    });
    await loginAs(page, 'demo-ada');
    await page.locator('[data-testid="user-menu"]:visible').first().click();
    await page.getByTestId('hands-free-toggle').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('voice-wake-hint')).toBeVisible();

    expect(await page.evaluate(() => (window as unknown as { __say: (t: string) => boolean }).__say('hey Lumen and Co'))).toBe(true);
    await expect(page.getByTestId('voice-panel')).toContainText('Hi Ada, what can I do for you?');
    await expect(page.getByTestId('voice-action')).toContainText('Call the venue', { timeout: 15_000 });
    await expect(page.getByTestId('voice-orb')).toHaveAttribute('aria-label', /^Talk to/, { timeout: 15_000 });
    // Listening for "Hey …" again, and it was only ever started a handful of times (not on every frame).
    await expect(page.getByTestId('voice-wake-hint')).toBeVisible();
    const made = await page.evaluate(() => (window as unknown as { __rec: { made: number } }).__rec.made);
    expect(made).toBeLessThanOrEqual(3);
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
