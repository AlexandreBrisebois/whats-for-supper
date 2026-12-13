import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// CI capability selection is exhaustive; default local discovery is unchanged.
const { selectSuite, inventory } = require('../scripts/ci/e2e-suites.cjs');
const suite = process.env.WFS_E2E_SUITE;

function resolveLocalPwaPort(): string {
  if (process.env.WFS_PWA_PORT) return process.env.WFS_PWA_PORT;
  const worktreeMeta = path.resolve(__dirname, '../.task/swarm-worktree.json');
  if (fs.existsSync(worktreeMeta)) {
    try {
      const saved = JSON.parse(fs.readFileSync(worktreeMeta, 'utf8'));
      if (saved?.pwa_port) return String(saved.pwa_port);
    } catch {
      // Ignore malformed worktree metadata and fall back to default port.
    }
  }
  return '3000';
}

const resolvedPwaPort = resolveLocalPwaPort();
const localOrigin = `http://127.0.0.1:${resolvedPwaPort}`;
const isCI = !!process.env.CI;
const hasExternalBaseUrl = !!process.env.BASE_URL;
const shouldManageWebServer = !hasExternalBaseUrl;

export default defineConfig({
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? 'test-results',

  // Directory containing E2E test files
  testDir: './e2e',

  // Match all .spec.ts files
  testMatch: suite ? selectSuite(suite, inventory()) : '**/*.spec.ts',
  testIgnore: ['**/welcome-demo.spec.ts', '**/welcome-beta.spec.ts'],

  // Fail the test run if any test.only is left in source
  forbidOnly: isCI,

  // Retry failed tests once on CI, none locally
  retries: isCI ? 1 : 0,

  // Run tests in files in parallel
  fullyParallel: true,

  // Parallelise across workers (4 matches GitHub Actions ubuntu-latest vCPU count)
  workers: isCI ? 4 : undefined,

  // Per-test timeout
  timeout: 30_000,

  // Expect assertion timeout
  expect: {
    timeout: 5_000,
  },

  // Reporters
  reporter: isCI
    ? [
        ['blob', { fileName: `report-${suite || 'all'}.zip` }],
        ['json', { outputFile: 'test-results/results.json' }],
        ['github'],
      ]
    : [
        [
          'html',
          {
            open:
              (process.env.PLAYWRIGHT_HTML_OPEN as 'always' | 'never' | 'on-failure') || 'never',
          },
        ],
        ['list'],
      ],

  use: {
    // All tests hit the local Next.js dev server
    baseURL: process.env.BASE_URL ?? localOrigin,

    // Collect traces on first retry in CI; retain local failure traces for immediate diagnosis
    trace: isCI ? 'on-first-retry' : 'retain-on-failure',

    // Screenshot on failure
    screenshot: 'only-on-failure',

    // Run headless to avoid profile interference
    headless: true,

    // Block service workers so page.route() intercepts work correctly
    serviceWorkers: 'block',

    // Prevent headless Chromium from throttling rAF/WAAPI animation callbacks under parallel CI workers
    launchOptions: {
      args: [
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
    },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // Let Playwright manage the app server whenever tests are targeting the default local base URL.
  webServer: shouldManageWebServer
    ? {
        command:
          resolvedPwaPort === '3000'
            ? isCI
              ? 'NEXT_PUBLIC_ENVIRONMENT=test npm run start'
              : 'NEXT_PUBLIC_ENVIRONMENT=test npm run dev'
            : `NEXT_PUBLIC_ENVIRONMENT=test ./node_modules/.bin/next ${isCI ? 'start' : 'dev'} -p ${resolvedPwaPort} -H 127.0.0.1`,
        url: localOrigin,
        reuseExistingServer: !isCI,
        stdout: 'pipe',
        stderr: 'pipe',
        env: {
          NEXT_PUBLIC_ENVIRONMENT: 'test',
          PORT: resolvedPwaPort,
          API_INTERNAL_URL: 'http://127.0.0.1:5001',
          NEXT_PUBLIC_API_BASE_URL: isCI ? 'http://127.0.0.1:5001' : '',
          HEARTH_SECRET: 'Paris-Montreal',
        },
      }
    : undefined,
});
