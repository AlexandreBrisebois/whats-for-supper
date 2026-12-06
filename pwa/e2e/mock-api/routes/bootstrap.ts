import { dispatchCustomRouteOverrides, hasCustomRouteOverrides } from '../../fixtures';
import type { MockCommonContext } from '../context';
import { syncDayPlan, syncSchedulePlans } from '../plan-helpers';

export async function registerDemoGuardsAndBootstrapRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  // Register last so demo POST refusal precedes ordinary stateful mutations.
  if (ctx.recoveryOptions.demoMode) {
    for (const pattern of [
      '**/api/recipes',
      '**/api/recipes/capture-pdf',
      '**/api/recipes/capture-url',
      '**/api/recipes/describe',
      '**/api/recipes/*/originals',
      '**/api/recipes/*/hero/regenerate',
      '**/api/recipes/imports/bulk',
      '**/api/recipes/*/import-report',
      '**/api/captures/failures/*/retry',
    ]) {
      await page.route(pattern, async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        return ctx.fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'DEMO_AI_UNAVAILABLE',
            message:
              'AI capture and generation are unavailable in Demo Mode. Explore the prepared recipes instead.',
          },
        });
      });
    }
  }
  if (ctx.recoveryOptions.demoMode) {
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const mutation =
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && path !== '/api/recipes/search';
      const guardedElsewhere =
        path.startsWith('/api/management/') ||
        path.startsWith('/api/workflows/') ||
        (request.method() === 'POST' &&
          (path === '/api/recipes' ||
            /\/(capture-pdf|capture-url|describe|originals|regenerate|import-report|retry)$/.test(
              path
            ) ||
            path === '/api/recipes/imports/bulk'));
      if (
        mutation &&
        !guardedElsewhere &&
        request.headers()['x-demo-generation'] !== ctx.generation()
      )
        return ctx.fulfill(route, {
          status: 412,
          json: {
            status: 412,
            code: 'DEMO_RESET_REQUIRED',
            message: 'The demo has reset. Refresh before continuing.',
            generation: ctx.generation(),
          },
        });
      return route.fallback();
    });
  }

  const shouldLoadActiveGoto = (week: any): boolean => {
    const todayText = week?.calendar?.today ? String(week.calendar.today) : '';
    const today = Array.isArray(week?.days)
      ? week.days.find((d: any) => String(d.date) === todayText)
      : undefined;
    if (!today) return false;
    syncDayPlan(today);
    if (today.plan.kind === 'meal' || today.status === 2) return false;
    if (today.plan.kind === 'mystery') return true;
    if (today.plan.kind === 'notCooking') return false;
    return today.occurrenceId == null;
  };

  await page.route('**/api/bootstrap', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') return route.fallback();

    const cookies = typeof page.context === 'function' ? await page.context().cookies() : [];
    const headers = request.headers();
    const hasAccess =
      typeof page.context !== 'function' ||
      cookies.some((c) => c.name === 'h_access' && Boolean(c.value)) ||
      Boolean(headers['x-hearth-secret']) ||
      Boolean(headers['authorization']);
    if (ctx.recoveryOptions.bootstrapStatus === 401 || !hasAccess) {
      return ctx.fulfill(route, {
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Household authorization required.' }),
      });
    }

    if (ctx.recoveryOptions.bootstrapBusy || ctx.recoveryOptions.bootstrapStatus === 503) {
      return ctx.fulfill(route, {
        status: 503,
        headers: { 'Retry-After': '5' },
        contentType: 'application/json',
        body: JSON.stringify({
          errorCode: 'RECOVERY_BUSY',
          message: 'Retry after recovery coordination.',
        }),
      });
    }

    const origin = new URL(request.url()).origin;
    const requestedMemberId =
      headers['x-family-member-id'] ||
      cookies.find((c) => c.name === 'x-family-member-id')?.value ||
      null;

    let resolvedMembers: any[] = ctx.familyMembers;
    let resolvedFlags: any[] = [];
    let resolvedDemoMode = Boolean(ctx.recoveryOptions.demoMode);
    let resolvedWeek0: any = null;
    let resolvedSession: any = ctx.readSession();
    let resolvedCaptureActivity: any[] = [];
    let resolvedActiveGoto: any = null;
    let delegatedGeneration: string | undefined;

    const subRouteUrls = [
      `${origin}/api/family`,
      `${origin}/api/feature-flags`,
      `${origin}/api/health`,
      `${origin}/api/schedule?weekOffset=0`,
      `${origin}/api/discovery/session`,
      `${origin}/api/captures/activity`,
      `${origin}/api/goto/active`,
    ];

    if (hasCustomRouteOverrides(page, subRouteUrls)) {
      const tryOverride = async (targetUrl: string) => {
        const result = await dispatchCustomRouteOverrides(page, request, targetUrl);
        if (result?.kind === 'fulfilled' && result.headers?.['x-demo-generation']) {
          delegatedGeneration = result.headers['x-demo-generation'];
        }
        return result;
      };

      const parseJson = (res: Awaited<ReturnType<typeof tryOverride>>) => {
        if (!res || res.kind !== 'fulfilled' || (res.status ?? 200) >= 400 || !res.body) {
          return null;
        }
        try {
          return JSON.parse(res.body);
        } catch {
          return null;
        }
      };

      const [familyRes, flagsRes, healthRes, scheduleRes, sessionRes, activityRes] =
        await Promise.all([
          tryOverride(`${origin}/api/family`),
          tryOverride(`${origin}/api/feature-flags`),
          tryOverride(`${origin}/api/health`),
          tryOverride(`${origin}/api/schedule?weekOffset=0`),
          tryOverride(`${origin}/api/discovery/session`),
          tryOverride(`${origin}/api/captures/activity`),
        ]);

      if (familyRes && familyRes.kind === 'fulfilled' && (familyRes.status ?? 200) >= 500) {
        return ctx.fulfill(route, {
          status: familyRes.status ?? 503,
          headers: familyRes.headers,
          contentType: 'application/json',
          body: familyRes.body ?? JSON.stringify({ message: 'Roster unavailable' }),
        });
      }

      const familyJson = parseJson(familyRes);
      if (Array.isArray(familyJson?.data)) {
        resolvedMembers = familyJson.data;
      }

      const flagsJson = parseJson(flagsRes);
      if (Array.isArray(flagsJson?.data?.items)) {
        resolvedFlags = flagsJson.data.items;
      }

      const healthJson = parseJson(healthRes);
      if (typeof healthJson?.demoMode === 'boolean') {
        resolvedDemoMode = healthJson.demoMode;
      }

      const scheduleJson = parseJson(scheduleRes);
      if (scheduleJson?.data) {
        resolvedWeek0 = syncSchedulePlans({
          weekOffset: 0,
          revision: 0,
          ...scheduleJson.data,
          calendar: scheduleJson.data.calendar ?? {
            ...ctx.scheduleCalendar,
            referenceWeekStartDate: ctx.scheduleCalendar.referenceWeekStartDate,
          },
        });
      }

      const sessionJson = parseJson(sessionRes);
      if (sessionJson?.data) {
        resolvedSession = {
          pendingDiscoveryMemberIds: [],
          ...sessionJson.data,
        };
      }

      const activityJson = parseJson(activityRes);
      if (Array.isArray(activityJson?.data?.items)) {
        resolvedCaptureActivity = activityJson.data.items;
      }

      if (!resolvedWeek0) {
        const fallbackWeek0 = ctx.makeSchedule(0, ctx.scheduleCalendar.referenceWeekStartDate);
        ctx.servingMock.decorateSchedule(fallbackWeek0);
        resolvedWeek0 = fallbackWeek0;
      }

      const currentMemberIdPreview = requestedMemberId
        ? (resolvedMembers.find(
            (m) => String(m?.id ?? '').toLowerCase() === requestedMemberId.toLowerCase()
          )?.id ?? null)
        : null;

      if (currentMemberIdPreview && shouldLoadActiveGoto(resolvedWeek0)) {
        const gotoRes = await tryOverride(`${origin}/api/goto/active`);
        if (gotoRes) {
          const gotoJson = parseJson(gotoRes);
          resolvedActiveGoto = gotoJson?.data ?? null;
        } else {
          resolvedActiveGoto = ctx.gotoItems.find((i) => i.status === 'ready') ?? null;
        }
      }
    } else {
      const fallbackWeek0 = ctx.makeSchedule(0, ctx.scheduleCalendar.referenceWeekStartDate);
      ctx.servingMock.decorateSchedule(fallbackWeek0);
      resolvedWeek0 = fallbackWeek0;
      const currentMemberIdPreview = requestedMemberId
        ? (resolvedMembers.find(
            (m) => String(m?.id ?? '').toLowerCase() === requestedMemberId.toLowerCase()
          )?.id ?? null)
        : null;
      if (currentMemberIdPreview && shouldLoadActiveGoto(resolvedWeek0)) {
        resolvedActiveGoto = ctx.gotoItems.find((i) => i.status === 'ready') ?? null;
      }
    }

    const currentMemberId = requestedMemberId
      ? (resolvedMembers.find(
          (m) => String(m?.id ?? '').toLowerCase() === requestedMemberId.toLowerCase()
        )?.id ?? null)
      : null;

    const extraHeaders: Record<string, string> | undefined = delegatedGeneration
      ? { 'X-Demo-Generation': delegatedGeneration }
      : undefined;

    return ctx.fulfill(route, {
      status: 200,
      ...(extraHeaders ? { headers: extraHeaders } : {}),
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          currentMemberId,
          familyMembers: resolvedMembers,
          featureFlags: resolvedFlags,
          demoMode: resolvedDemoMode,
          currentWeek: resolvedWeek0,
          votingSession: resolvedSession,
          captureActivity: resolvedCaptureActivity,
          activeGoto: resolvedActiveGoto,
        },
      }),
    });
  });
}
