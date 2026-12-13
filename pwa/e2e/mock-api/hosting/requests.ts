import type { Route } from '@playwright/test';
import type { MockCommonContext } from '../context';

export function createHostingRequests(ctx: MockCommonContext) {
  const { page } = ctx;
  const hostingRelSegments = (urlString: string) => {
    const pathname = new URL(urlString).pathname;
    const idx = pathname.indexOf('/api/hosting');
    const rel = idx >= 0 ? pathname.slice(idx) : pathname;
    return rel.split('/');
  };
  const hostingRequestHeaders = (route: Route): Record<string, string> => {
    const raw = route.request().headers();
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      normalized[k.toLowerCase()] = v;
    }
    return normalized;
  };
  const isGuestTokenAuthHeader = (headers: Record<string, string>): boolean => {
    const secret = headers['x-hearth-secret'];
    if (secret && (secret.startsWith('t_') || ctx.hostingGuestTokens.has(secret))) return true;
    const auth = headers['authorization'];
    if (auth) {
      const bearer = auth.replace(/^Bearer\s+/i, '').trim();
      if (bearer.startsWith('t_') || ctx.hostingGuestTokens.has(bearer)) return true;
    }
    return false;
  };
  const hasHouseholdAuth = async (route: Route): Promise<boolean> => {
    const headers = hostingRequestHeaders(route);
    if (isGuestTokenAuthHeader(headers)) return false;
    const cookies = await page.context().cookies();
    return (
      cookies.some((c) => c.name === 'h_access' && Boolean(c.value) && !c.value.startsWith('t_')) ||
      Boolean(headers['x-hearth-secret']) ||
      Boolean(headers['authorization'])
    );
  };
  const checkHostingDemoGeneration = (route: Route): boolean => {
    if (!ctx.recoveryOptions.demoMode) return true;
    const headers = hostingRequestHeaders(route);
    return headers['x-demo-generation'] === ctx.generation();
  };
  const rejectUnauthorized = (route: Route) =>
    ctx.fulfill(route, {
      status: 401,
      json: {
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Household authorization required.',
      },
    });
  const rejectStaleDemoGeneration = (route: Route) =>
    ctx.fulfill(route, {
      status: 412,
      json: {
        status: 412,
        code: 'DEMO_RESET_REQUIRED',
        message: 'The demo has reset. Refresh before continuing.',
        generation: ctx.generation(),
      },
    });
  const resolveActingMemberId = async (route: Route): Promise<string | null> => {
    const headers = hostingRequestHeaders(route);
    if (headers['x-family-member-id']) return headers['x-family-member-id'];
    const cookies = await page.context().cookies();
    const found = cookies.find((c) => c.name === 'x-family-member-id');
    if (found?.value) return found.value;
    return null;
  };

  return {
    hostingRelSegments,
    hostingRequestHeaders,
    hasHouseholdAuth,
    checkHostingDemoGeneration,
    rejectUnauthorized,
    rejectStaleDemoGeneration,
    resolveActingMemberId,
  };
}
