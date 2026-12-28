import { afterEach, expect, it, vi } from 'vitest';

const retired = vi.hoisted(() => ({
  initialize: vi.fn(),
  report: vi.fn(),
  listen: vi.fn(),
}));
vi.mock('./lib/telemetry/server', () => ({ initializeTelemetry: retired.initialize }));
vi.mock('./lib/telemetry/server-errors', () => ({ reportNextError: retired.report }));
vi.mock('./lib/telemetry/errors', () => ({ registerNativeErrors: retired.listen }));

const serverEntries = import.meta.glob('./instrumentation.ts');
const browserEntries = import.meta.glob('./instrumentation-client.ts');
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it('emits structured single-line JSON from onRequestError without OTel hooks or browser instrumentation', async () => {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('WFS_TELEMETRY_ENABLED', 'true');
  vi.stubEnv('SENTRAME_OTLP_BASE', 'http://127.0.0.1:4318');
  vi.stubEnv('SENTRAME_BROWSER_TOKEN', 'synthetic-browser');
  vi.stubEnv('SENTRAME_SERVER_TOKEN', 'synthetic-server');
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  expect(Object.keys(serverEntries)).toEqual(['./instrumentation.ts']);
  expect(Object.keys(browserEntries)).toEqual([]);

  const load = serverEntries['./instrumentation.ts'];
  if (!load) throw new Error('missing ./instrumentation.ts');
  const hooks = (await load()) as {
    register?: () => Promise<void>;
    onRequestError?: (...args: unknown[]) => Promise<void> | void;
  };
  expect(hooks.register).toBeUndefined();
  expect(typeof hooks.onRequestError).toBe('function');

  const error = Object.assign(new Error('synthetic failure'), { digest: 'DIGEST_123' });
  await hooks.onRequestError?.(
    error,
    { path: '/recipes/123', method: 'GET', headers: {} },
    {
      routerKind: 'App Router',
      routePath: '/recipes/[id]',
      routeType: 'render',
      revalidateReason: undefined,
    }
  );

  for (const loadBrowser of Object.values(browserEntries)) await loadBrowser();

  expect(retired.initialize).not.toHaveBeenCalled();
  expect(retired.report).not.toHaveBeenCalled();
  expect(retired.listen).not.toHaveBeenCalled();

  expect(errorSpy).toHaveBeenCalledOnce();
  const raw = errorSpy.mock.calls[0]?.[0];
  expect(typeof raw).toBe('string');
  expect(raw).not.toContain('\n');
  const parsed = JSON.parse(raw as string) as Record<string, unknown>;
  expect(parsed).toMatchObject({
    level: 'error',
    message: 'synthetic failure',
    routeType: 'render',
    path: '/recipes/123',
    digest: 'DIGEST_123',
  });
  expect(typeof parsed.timestamp).toBe('string');
  errorSpy.mockRestore();
});
