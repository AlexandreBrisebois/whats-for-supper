import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';
import path from 'node:path';
import base from '../../playwright.config';

export function welcomeConfig(options: {
  name: string;
  server: 'start' | 'dev';
  demoMode: boolean;
  secret: string;
  use?: PlaywrightTestConfig['use'];
}) {
  const port = 3019;
  return defineConfig({
    ...base,
    testDir: path.resolve(__dirname, '..'),
    testMatch: `${options.name}.spec.ts`,
    testIgnore: [],
    workers: 1,
    retries: 0,
    reporter: [['list'], ['json', { outputFile: `test-results/${options.name}.json` }]],
    use: { ...base.use, baseURL: `http://127.0.0.1:${port}`, ...options.use },
    webServer: {
      cwd: path.resolve(__dirname, '../..'),
      command: `npx next ${options.server} --port ${port} --hostname 127.0.0.1`,
      url: `http://127.0.0.1:${port}/welcome`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_ENVIRONMENT: 'test',
        NEXT_PUBLIC_API_BASE_URL: '',
        API_INTERNAL_URL: 'http://127.0.0.1:59999',
        DEMO_MODE: String(options.demoMode),
        HEARTH_SECRET: options.secret,
      },
    },
  });
}
