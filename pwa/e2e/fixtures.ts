import { test as base, type Page, type Request, type Route } from '@playwright/test';
import { generateSecretToken } from './auth-utils';
import { pinCivilDate } from './date-only-clock';

export type { Page };

export type RouteMatcher = string | RegExp | ((url: URL) => boolean);
export type RouteHandler = (route: Route, request: Request) => Promise<void> | void;

interface TrackedRouteEntry {
  id: number;
  matcher: RouteMatcher;
  handler: RouteHandler;
  isDefault: boolean;
}

interface RouteTrackerState {
  nextId: number;
  defaultDepth: number;
  defaultCutoffId: number;
  entries: TrackedRouteEntry[];
}

export interface DelegatedRouteResult {
  kind: 'fulfilled' | 'aborted';
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

const routeTrackers = new WeakMap<Page, RouteTrackerState>();
const wrappedPages = new WeakSet<Page>();

function globToRegExp(glob: string): RegExp {
  let pattern = '^';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        pattern += '.*';
        i++;
      } else {
        pattern += '[^/]*';
      }
    } else if (ch === '{') {
      const end = glob.indexOf('}', i + 1);
      if (end !== -1) {
        const inner = glob
          .slice(i + 1, end)
          .split(',')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('|');
        pattern += `(?:${inner})`;
        i = end;
      } else {
        pattern += '\\{';
      }
    } else {
      pattern += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  pattern += '$';
  return new RegExp(pattern);
}

function matchesUrlMatcher(matcher: RouteMatcher, targetUrl: string): boolean {
  if (typeof matcher === 'function') {
    return Boolean(matcher(new URL(targetUrl)));
  }
  if (matcher instanceof RegExp) {
    matcher.lastIndex = 0;
    return matcher.test(targetUrl);
  }
  return globToRegExp(matcher).test(targetUrl);
}

export function ensureRouteTracker(page: Page): RouteTrackerState {
  let state = routeTrackers.get(page);
  if (!state) {
    state = { nextId: 0, defaultDepth: 0, defaultCutoffId: 0, entries: [] };
    routeTrackers.set(page, state);
  }
  if (!wrappedPages.has(page)) {
    wrappedPages.add(page);
    const originalRoute = page.route.bind(page);
    const originalUnroute =
      typeof page.unroute === 'function' ? page.unroute.bind(page) : undefined;
    const originalUnrouteAll =
      typeof page.unrouteAll === 'function' ? page.unrouteAll.bind(page) : undefined;

    page.route = (async (
      url: RouteMatcher,
      handler: RouteHandler,
      options?: { times?: number }
    ) => {
      const id = ++state!.nextId;
      const isDefault = state!.defaultDepth > 0;
      if (isDefault) state!.defaultCutoffId = id;
      state!.entries.push({ id, matcher: url, handler, isDefault });
      return originalRoute(url as any, handler as any, options);
    }) as Page['route'];

    if (originalUnroute) {
      page.unroute = (async (url: RouteMatcher, handler?: RouteHandler) => {
        state!.entries = state!.entries.filter((entry) => {
          if (handler && entry.handler !== handler) return true;
          return String(entry.matcher) !== String(url);
        });
        return originalUnroute(url as any, handler as any);
      }) as Page['unroute'];
    }

    if (originalUnrouteAll) {
      page.unrouteAll = (async (options?: { behavior?: 'wait' | 'ignoreErrors' | 'default' }) => {
        state!.entries = [];
        return originalUnrouteAll(options);
      }) as Page['unrouteAll'];
    }
  }
  return state;
}

export async function runAsDefaultRoutes<T>(page: Page, fn: () => Promise<T>): Promise<T> {
  const state = ensureRouteTracker(page);
  state.defaultDepth++;
  try {
    return await fn();
  } finally {
    state.defaultDepth--;
  }
}

export function hasCustomRouteOverrides(page: Page, targetUrls: string[]): boolean {
  const state = routeTrackers.get(page);
  if (!state) return false;
  return state.entries.some(
    (entry) =>
      !entry.isDefault &&
      entry.id > state.defaultCutoffId &&
      targetUrls.some((url) => matchesUrlMatcher(entry.matcher, url))
  );
}

export async function dispatchCustomRouteOverrides(
  page: Page,
  bootstrapRequest: Request,
  targetUrl: string
): Promise<DelegatedRouteResult | null> {
  const state = routeTrackers.get(page);
  if (!state) return null;

  const matching = state.entries
    .filter(
      (entry) =>
        !entry.isDefault &&
        entry.id > state.defaultCutoffId &&
        matchesUrlMatcher(entry.matcher, targetUrl)
    )
    .reverse();

  if (matching.length === 0) return null;

  const headers = { ...bootstrapRequest.headers() };
  const syntheticRequest = {
    url: () => targetUrl,
    method: () => 'GET',
    headers: () => headers,
    allHeaders: async () => headers,
    headersArray: async () => Object.entries(headers).map(([name, value]) => ({ name, value })),
    headerValue: async (name: string) => headers[name.toLowerCase()] ?? null,
    postData: () => null,
    postDataJSON: () => null,
    postDataBuffer: () => null,
    frame: () => bootstrapRequest.frame(),
    resourceType: () => 'fetch',
    isNavigationRequest: () => false,
    redirectedFrom: () => null,
    redirectedTo: () => null,
    failure: () => null,
    sizes: async () => ({
      requestBodySize: 0,
      requestHeadersSize: 0,
      responseBodySize: 0,
      responseHeadersSize: 0,
    }),
    timing: () => ({
      startTime: 0,
      domainLookupStart: 0,
      domainLookupEnd: 0,
      connectStart: 0,
      secureConnectionStart: 0,
      connectEnd: 0,
      requestStart: 0,
      responseStart: 0,
      responseEnd: 0,
    }),
    response: async () => null,
    serviceWorker: () => null,
    existingResponse: () => null,
  } as unknown as Request;

  for (const entry of matching) {
    let outcome: {
      type: 'fulfilled' | 'aborted' | 'fallback';
      result?: DelegatedRouteResult;
    } | null = null;
    const syntheticRoute = {
      request: () => syntheticRequest,
      fulfill: async (response?: {
        status?: number;
        headers?: Record<string, string>;
        body?: string | Buffer;
        json?: unknown;
      }) => {
        const normalizedHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(response?.headers ?? {})) {
          normalizedHeaders[k.toLowerCase()] = String(v);
        }
        const body =
          response?.json !== undefined
            ? JSON.stringify(response.json)
            : typeof response?.body === 'string'
              ? response.body
              : response?.body
                ? response.body.toString('utf8')
                : '';
        outcome = {
          type: 'fulfilled',
          result: {
            kind: 'fulfilled',
            status: response?.status ?? 200,
            headers: normalizedHeaders,
            body,
          },
        };
      },
      abort: async () => {
        outcome = { type: 'aborted', result: { kind: 'aborted' } };
      },
      fallback: async () => {
        outcome = { type: 'fallback' };
      },
      continue: async () => {
        outcome = { type: 'fallback' };
      },
      fetch: async () => {
        throw new Error('Delegated route.fetch() is not supported inside bootstrap composition');
      },
    } as unknown as Route;

    await entry.handler(syntheticRoute, syntheticRequest);

    const resolved = outcome as {
      type: 'fulfilled' | 'aborted' | 'fallback';
      result?: DelegatedRouteResult;
    } | null;
    if (resolved && resolved.type !== 'fallback' && resolved.result) {
      return resolved.result;
    }
  }

  return null;
}

export const test = base.extend<{ appLocale: 'en' | 'fr'; dateOnlyClock: boolean }>({
  appLocale: ['en', { option: true }],
  dateOnlyClock: [false, { option: true }],
  // Extend the page fixture to clear cookies before each test and inject auth
  page: async ({ page, appLocale, dateOnlyClock }, use) => {
    const fixedTestDate = '2026-05-04T12:00:00Z';

    // Pin time to 2026-05-04 12:00:00 UTC (a Monday) to match ADR-029 fixed reference date
    if (dateOnlyClock) await pinCivilDate(page, fixedTestDate);
    else await page.clock.setFixedTime(new Date(fixedTestDate));

    await page.context().clearCookies();

    // Inject h_access cookie (Hearth Secret)
    const secret = process.env.HEARTH_SECRET || 'Paris-Montreal';
    if (process.env.DEBUG?.includes('pw:auth')) {
      console.log(
        `[AUTH] Using HEARTH_SECRET: ${secret === 'our family loves cooking' ? 'DEFAULT' : 'CUSTOM'}`
      );
    }

    const token = await generateSecretToken(secret);
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    const origins = [
      baseUrl,
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://pwa.wfs.localhost',
    ];

    for (const origin of origins) {
      await page.context().addCookies([
        {
          name: 'h_access',
          value: token,
          url: origin,
        },
        {
          name: 'wfs-test-date',
          value: fixedTestDate,
          url: origin,
        },
      ]);
    }

    page.on('console', (msg) => {
      if (msg.type() === 'log' || msg.type() === 'error') {
        console.log(`[PAGE ${msg.type().toUpperCase()}] ${msg.text()}`);
      }
    });

    // Seed the selected app locale on every navigation (English by default).
    // Match LOCALE_KEY from pwa/src/locales/index.ts
    await page.addInitScript((locale) => {
      window.localStorage.setItem('locale', locale);
      const suppressNextDevPortal = () => {
        if (!document.head || document.getElementById('wfs-hide-nextjs-portal')) return;
        const style = document.createElement('style');
        style.id = 'wfs-hide-nextjs-portal';
        style.textContent =
          'nextjs-portal { display: none !important; pointer-events: none !important; }';
        document.head.appendChild(style);
      };
      if (document.head) suppressNextDevPortal();
      else document.addEventListener('DOMContentLoaded', suppressNextDevPortal, { once: true });
    }, appLocale);

    page.on('request', (request) => {
      if (request.url().includes('/api/')) {
        console.log(`[REQUEST] ${request.method()} ${request.url()}`);
      }
    });

    page.on('requestfailed', (request) => {
      console.log(
        `[REQUEST FAILED] ${request.method()} ${request.url()} - ${request.failure()?.errorText}`
      );
    });

    // Strict Mocking: Block any unhandled API calls to prevent DB pollution
    await page.route(
      (url) => url.pathname.includes('/api/'),
      async (route) => {
        const request = route.request();

        // Intercept health checks so the backend being absent doesn't cause ERR_CONNECTION_REFUSED
        if (request.url().includes('/api/health')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              status: 'Healthy',
              timestamp: fixedTestDate,
              checks: {},
              demoMode: false,
              demoModeRawValue: 'false',
              demoRestoreCronValid: true,
            }),
          });
        }

        console.error(`❌ UNMOCKED API CALL DETECTED: ${request.method()} ${request.url()}`);

        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Unmocked API call detected. Tests must be isolated from the real backend.',
            method: request.method(),
            url: request.url(),
          }),
        });
      }
    );

    // Track per-test page.route registrations made after the fixture's strict fallback
    ensureRouteTracker(page);

    await use(page);
  },
});

export { expect } from '@playwright/test';
