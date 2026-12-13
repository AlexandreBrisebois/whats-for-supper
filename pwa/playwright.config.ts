import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const { selectSuite, inventory } = require('../scripts/ci/e2e-suites.cjs');
const suite = process.env.WFS_E2E_SUITE;

function resolveLocalPwaPort(): string {
  if (process.env.WFS_PWA_PORT) return process.env.WFS_PWA_PORT;
  const worktreeMeta = path.resolve(__dirname, '../.task/swarm-worktree.json');
  if (fs.existsSync(worktreeMeta)) {
    try {
      const saved = JSON.parse(fs.readFileSync(worktreeMeta, 'utf8'));
      if (saved?.pwa_port) return String(saved.pwa_port);
    } catch {}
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

  testDir: './e2e',

  testMatch: suite ? selectSuite(suite, inventory()) : '**/*.spec.ts',
  testIgnore: ['**/welcome-demo.spec.ts', '**/welcome-beta.spec.ts'],

  forbidOnly: isCI,

  retries: isCI ? 1 : 0,

  fullyParallel: true,

  workers: isCI ? 4 : undefined,

  timeout: 30_000,

  expect: {
    timeout: 5_000,
  },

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
    baseURL: process.env.BASE_URL ?? localOrigin,

    trace: isCI ? 'on-first-retry' : 'retain-on-failure',

    screenshot: 'only-on-failure',

    headless: true,

    serviceWorkers: 'block',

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
