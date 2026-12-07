import type { Page } from '@playwright/test';
import type { FeatureFlagDto } from '../../src/lib/api/generated/models/index';
import { MOCK_IDS } from '../../src/testing/mock-ids';
import { ensureRouteTracker } from '../fixtures';

/**
 * Stateful feature-flag API mock. PATCH updates the selected member's override,
 * and subsequent GET requests return the confirmed effective state.
 */
export async function mockFeatureFlags(
  page: Page,
  initialFlags: FeatureFlagDto[] = []
): Promise<void> {
  ensureRouteTracker(page);
  const definitions = new Map(
    initialFlags.filter((flag) => flag.key).map((flag) => [flag.key as string, { ...flag }])
  );
  const overrides = new Map<string, Map<string, boolean>>();

  const memberIdFor = (request: { headers(): Record<string, string> }) =>
    request.headers()['x-family-member-id'] || MOCK_IDS.MEMBER_ALEX;

  const snapshotFor = (memberId: string) =>
    [...definitions.values()].map((definition) => {
      if (definition.mode === 'on') return { ...definition, enabled: true };
      if (definition.mode === 'off') return { ...definition, enabled: false };
      const memberEnabled =
        overrides.get(memberId)?.get(definition.key as string) ?? definition.memberEnabled ?? false;
      return { ...definition, enabled: memberEnabled, memberEnabled };
    });

  await page.route('**/api/feature-flags/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const key = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '');
    const definition = definitions.get(key);
    if (!definition) {
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    }
    if (definition.mode !== 'opt-in') {
      return route.fulfill({ status: 409, contentType: 'application/json', body: '{}' });
    }

    const body = route.request().postDataJSON() as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      return route.fulfill({ status: 400, contentType: 'application/json', body: '{}' });
    }

    const memberId = memberIdFor(route.request());
    const memberOverrides = overrides.get(memberId) ?? new Map<string, boolean>();
    memberOverrides.set(key, body.enabled);
    overrides.set(memberId, memberOverrides);
    const updated = snapshotFor(memberId).find((flag) => flag.key === key);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: updated }),
    });
  });

  await page.route('**/api/recipes/capture-pdf', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const reject = (status: number, message: string) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ status, message }),
      });
    const memberId = request.headers()['x-family-member-id'];
    if (!memberId || ![MOCK_IDS.MEMBER_ALEX, MOCK_IDS.MEMBER_JORDAN].includes(memberId))
      return reject(400, 'An established family member is required.');
    const contentType = request.headers()['content-type'];
    if (!contentType?.startsWith('multipart/form-data')) return reject(415, 'Choose a PDF file.');
    try {
      const payload = request.postDataBuffer();
      const form = await new Response(payload ? new Uint8Array(payload) : null, {
        headers: { 'content-type': contentType },
      }).formData();
      const files = [...form.values()].filter((value) => typeof value !== 'string');
      const file = form.get('file');
      if (
        files.length !== 1 ||
        !file ||
        typeof file === 'string' ||
        form.getAll('file').length !== 1
      )
        return reject(400, 'Choose exactly one PDF.');
      if (file.size > 20971520) return reject(413, 'Choose a PDF up to 20 MiB.');
      if (!file.size) return reject(400, 'Choose a PDF file.');
      if (
        !file.name.toLowerCase().endsWith('.pdf') ||
        file.type.toLowerCase() !== 'application/pdf'
      )
        return reject(415, 'Choose a PDF file.');
      if (
        [...form.keys()].some((key) => !['file', 'rating', 'notes'].includes(key)) ||
        form.getAll('rating').length > 1 ||
        form.getAll('notes').length > 1
      )
        return reject(400, 'The upload metadata is invalid.');
      const raw = form.get('rating');
      if (
        raw !== null &&
        (typeof raw !== 'string' ||
          !/^[+-]?\d+$/.test(raw.trim()) ||
          Number(raw) < 0 ||
          Number(raw) > 3)
      )
        return reject(400, 'Choose a rating between 0 and 3.');
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: MOCK_IDS.RECIPE_LASAGNA } }),
      });
    } catch {
      return reject(400, 'The upload form is invalid.');
    }
  });

  await page.route('**/api/feature-flags', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const items = snapshotFor(memberIdFor(route.request()));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { items } }),
    });
  });
}
