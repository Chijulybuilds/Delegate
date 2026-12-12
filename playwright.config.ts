import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;
/** A second app server with the voice assistant switched on, talking to a local stand-in for Gemini. */
const VOICE_PORT = PORT + 2;
const MOCK_GEMINI_PORT = PORT + 99;

/**
 * End-to-end tests run against the PRODUCTION build (`npm run build`), served by the same
 * single Node process you deploy — with a fresh in-memory demo workspace.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /mobile\.spec\.ts|voice\.spec\.ts|beta\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
    {
      name: 'voice',
      // Also the free-beta checks: this server keeps billing at its default (off).
      testMatch: /voice\.spec\.ts|beta\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        baseURL: `http://localhost:${VOICE_PORT}`,
        permissions: ['microphone'],
        // A fake microphone (a steady tone) and no permission prompt.
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
      },
    },
  ],
  webServer: [
    {
      command: 'node e2e/mock-gemini.mjs',
      url: `http://localhost:${MOCK_GEMINI_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { MOCK_GEMINI_PORT: String(MOCK_GEMINI_PORT) },
    },
    {
      command: 'node apps/api/dist/index.js',
      url: `http://localhost:${VOICE_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(VOICE_PORT),
        NODE_ENV: 'development',
        ALLOW_DEMO_RESET: 'true',
        SUPABASE_URL: '',
        SUPABASE_ANON_KEY: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        ADMIN_EMAIL: '',
        ANTHROPIC_API_KEY: '',
        SIMULATE_PROVIDERS: 'true',
        INTERNAL_SCHEDULER: 'false',
        GEMINI_API_KEY: 'test-key',
        GEMINI_API_BASE: `http://localhost:${MOCK_GEMINI_PORT}`,
        GEMINI_LIVE_URL: `ws://localhost:${MOCK_GEMINI_PORT}/ws`,
      },
    },
  {
    command: 'node apps/api/dist/index.js',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      NODE_ENV: 'development',
      ALLOW_DEMO_RESET: 'true',
      // Force demo mode even if a developer's .env points at Supabase.
      SUPABASE_URL: '',
      SUPABASE_ANON_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      ADMIN_EMAIL: '',
      ANTHROPIC_API_KEY: '',
      RESEND_API_KEY: '',
      // Providers are simulated; no real Stripe / Paystack / Slack / Meta / Google calls.
      SIMULATE_PROVIDERS: 'true',
      STRIPE_SECRET_KEY: '',
      PAYSTACK_SECRET_KEY: '',
      SLACK_CLIENT_ID: '',
      WHATSAPP_TOKEN: '',
      GOOGLE_API_KEY: '',
      // Deterministic runs: automations only fire when a test asks for them.
      INTERNAL_SCHEDULER: 'false',
      GEMINI_API_KEY: '',
      // The billing tests need paid plans switched on; the voice server keeps the default (free beta).
      BILLING_ENABLED: 'true',
    },
  },
  ],
});
