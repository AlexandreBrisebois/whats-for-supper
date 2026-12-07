import { vi } from 'vitest';
import type { Page, Route } from '@playwright/test';
import { MOCK_IDS, setupCommonRoutes } from '../../e2e/mock-api';

export function createHostingHarness(
  options?: Parameters<typeof setupCommonRoutes>[2] & {
    withAuthCookie?: boolean;
  }
) {
  const routes: Array<{
    pattern: Parameters<Page['route']>[0];
    handler: (route: Route) => Promise<unknown>;
  }> = [];
  const evaluate = vi.fn().mockResolvedValue(undefined);
  const hasCookie = options?.withAuthCookie ?? true;
  const page = {
    route: vi.fn(
      async (
        pattern: Parameters<Page['route']>[0],
        handler: (route: Route) => Promise<unknown>
      ) => {
        routes.push({ pattern, handler });
      }
    ),
    evaluate,
    context: () => ({
      cookies: async () => (hasCookie ? [{ name: 'h_access', value: 'ok' }] : []),
    }),
  };

  const call = async (
    method: string,
    urlString: string,
    body?: unknown,
    headers: Record<string, string> = { 'x-family-member-id': MOCK_IDS.MEMBER_ALEX }
  ) => {
    const url = new URL(urlString);
    for (let i = routes.length - 1; i >= 0; i--) {
      const entry = routes[i]!;
      const matches =
        typeof entry.pattern === 'function'
          ? entry.pattern(url)
          : entry.pattern instanceof RegExp
            ? entry.pattern.test(url.href)
            : typeof entry.pattern === 'string'
              ? new RegExp(
                  '^' +
                    entry.pattern
                      .split('**')
                      .map((part) =>
                        part
                          .split('*')
                          .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
                          .join('[^/]*')
                      )
                      .join('.*') +
                    '$'
                ).test(url.href)
              : false;
      if (!matches) continue;
      let result: any;
      let fellBack = false;
      await entry.handler({
        request: () => ({
          method: () => method,
          url: () => url.href,
          headers: () => headers,
          postDataJSON: () => body,
        }),
        fulfill: async (value: any) => {
          result = value;
        },
        fallback: async () => {
          fellBack = true;
        },
        continue: async () => {
          fellBack = true;
        },
      } as unknown as Route);
      if (!fellBack) {
        return {
          status: result?.status ?? 200,
          headers: result?.headers ?? {},
          json:
            result?.json ??
            (result?.body && result?.contentType !== 'text/event-stream'
              ? JSON.parse(result.body)
              : undefined),
          body: result?.body,
        };
      }
    }
    throw new Error(`No route matched ${method} ${urlString}`);
  };

  return { page, routes, evaluate, call };
}
