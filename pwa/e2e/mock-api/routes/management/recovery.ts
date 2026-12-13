import type { Route } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import { refuseDemoManagement } from '../../supper-servings';
import type { MockScheduleEntry } from '../../schedule/state';
import type { MockCommonContext } from '../../context';
import type { RecipeDto, RecoveryResult } from '../../../../src/lib/api/generated/models/index';

export async function registerRecoveryRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  type SavedRecovery = {
    members: typeof ctx.familyMembers;
    portions: ReturnType<typeof ctx.servingMock.captureSnapshot>;
    updates: Array<[string, Partial<RecipeDto>]>;
    schedule: Array<[string, MockScheduleEntry]>;
    weeks: Array<[string, number]>;
    interest: Array<[string, { recipeId: string; week: string; count: number; selected: boolean }]>;
  };
  const recoverySnapshots = new Map<string, SavedRecovery>();
  let recoverySequence = 0;
  let restoredSnapshot: string | undefined;
  const recoveryReply = (route: Route, status: number, body: RecoveryResult) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  let recoveryDestinationSequence = 0;
  let recoveryGeneration: string | null = null;
  const fixtureHash = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const recoveryDestination = () => ({
    version: 1,
    revision: fixtureHash(['recovery-destination', recoveryDestinationSequence]),
    generation: recoveryGeneration,
    membershipSha256: null,
    overridesSha256: fixtureHash([]),
    historySha256: fixtureHash([]),
    documents: [],
  });
  await page.route('**/api/management/recovery/restore/*/preflight', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const saved = recoverySnapshots.get(id);
    if (!saved)
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Snapshot manifest is missing.',
      });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        snapshotId: id,
        manifestSha256: fixtureHash(saved),
        destination: recoveryDestination(),
        requiresExpectedDestinationRevision: false,
      }),
    });
  });
  await page.route('**/api/management/recovery/snapshots', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const snapshotId =
      MOCK_IDS.RECOVERY_SNAPSHOT.slice(0, -12) + String(++recoverySequence).padStart(12, '0');
    recoverySnapshots.set(
      snapshotId,
      structuredClone({
        members: ctx.familyMembers,
        portions: ctx.servingMock.captureSnapshot(),
        updates: [...ctx.recipeUpdates],
        schedule: [...ctx.scheduleEntries],
        weeks: [...ctx.weekStatuses],
        interest: [...ctx.history],
      })
    );
    return recoveryReply(route, 200, {
      state: 'completed',
      message: 'Independent snapshot published.',
      snapshotId,
    });
  });
  await page.route('**/api/management/recovery/restore/*', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const saved = recoverySnapshots.get(id);
    if (!saved)
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Snapshot manifest is missing.',
      });
    let body: unknown;
    try {
      body = route.request().postDataJSON();
    } catch {
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Restore request is malformed.',
      });
    }
    if (
      body != null &&
      (typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some((key) => key !== 'expectedDestinationRevision'))
    )
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Restore request is malformed.',
      });
    const expected = (body as { expectedDestinationRevision?: unknown } | null)
      ?.expectedDestinationRevision;
    if (expected != null && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)))
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Restore destination revision is malformed.',
      });
    if (expected != null && expected !== recoveryDestination().revision)
      return recoveryReply(route, 409, {
        state: 'destination-conflict',
        message: 'Restore destination authority changed.',
      });
    const restored = structuredClone(saved);
    ctx.familyMembers.splice(0, ctx.familyMembers.length, ...restored.members);
    ctx.recipeUpdates.clear();
    restored.updates.forEach(([key, value]) => ctx.recipeUpdates.set(key, value));
    ctx.scheduleEntries.clear();
    restored.schedule.forEach(([key, value]) => ctx.scheduleEntries.set(key, value));
    ctx.weekStatuses.clear();
    restored.weeks.forEach(([key, value]) => ctx.weekStatuses.set(key, value));
    ctx.history.clear();
    restored.interest.forEach(([key, value]) => ctx.history.set(key, value));
    ctx.servingMock.restoreSnapshot(restored.portions);
    ctx.liveVotes.clear();
    ctx.roundIds.clear();
    ctx.closeReceipts.clear();
    ctx.requiresIdentity.clear();
    ctx.activeRoundId =
      MOCK_IDS.VOTING_ROUND.slice(0, -12) + String(++ctx.roundSequence).padStart(12, '0');
    ctx.activeRoundWeek = null;
    ctx.historyGeneration++;
    const openWeeks = [...ctx.weekStatuses.values()].filter((status) => status === 1).length;
    for (const [week, status] of ctx.weekStatuses) {
      ctx.requiresIdentity.add(week);
      if (status === 1 && openWeeks === 1) {
        ctx.activeRoundWeek = week;
        ctx.roundIds.set(week, ctx.activeRoundId);
      }
    }
    restoredSnapshot = id;
    const generation = randomUUID();
    recoveryGeneration = generation.replaceAll('-', '');
    ctx.groceryRows.advanceGeneration(generation);
    recoveryDestinationSequence++;
    return recoveryReply(route, 200, {
      state: 'completed',
      message: 'Exact state restored.',
      snapshotId: id,
    });
  });
  await page.route('**/api/management/recovery/resume', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    return recoveryReply(route, 200, {
      state: 'available',
      message: 'No interrupted restore.',
      snapshotId: restoredSnapshot,
    });
  });
  await page.route('**/api/management/recovery/status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return recoveryReply(route, 200, {
      state: 'available',
      message: 'Online recovery configured.',
      snapshotId: restoredSnapshot,
    });
  });
}
