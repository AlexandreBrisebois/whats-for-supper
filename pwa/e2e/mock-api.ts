import { structuredIngredientLines, cookingProjection } from './cooking-step-projection';
import { applyStructuredEditorPatch } from './structured-editor';
import { declaredPackageGroceryRows } from './declared-package-grocery';
import { structuredRecipePatchIsValid } from './structured-content-input';
import { createGroceryRowState } from './grocery-row-state';
import {
  dispatchCustomRouteOverrides,
  ensureRouteTracker,
  hasCustomRouteOverrides,
  runAsDefaultRoutes,
} from './fixtures';
import { type Page, type Route } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import type { CalendarContext } from '../src/lib/deployment-calendar';
import {
  type HostingGuestDietaryResultDto,
  type HostingGuestDishDto,
  type HostingGuestMenuDishDto,
  type HostingGuestMenuDishDto_role,
  type HostingGuestViewDto,
  type HostingGuestVoteResultDto,
  type HostingHandoffGrantDto,
  type HostingOverviewDto,
  type HostingParticipantLinkDto,
  type HostingParticipantVotesDto,
  type HostingPastGuestsDto,
  type HostingPastOccasionDto,
  type HostingPlanDto,
  type HostingSetupDefaultsDto,
  type MoveHostingDateResultDto,
  type MoveHostingDisplacedDto,
  type RecipeDto,
  type RecoveryResult,
  type RecipeImportIssueDto,
  type RecipeImportIssueRequest,
  RecipeImportIssueReasonObject,
  RecipeImportIssueStatusObject,
  type RecipeShareBundleDto,
  RecipeDto_sourceTypeObject,
  type ScheduleRecipeDto,
  type ScheduleDays,
  type SmartDefaultsDto,
  type MealPlan,
  type SupperDishDto,
  type SupperPlanDto,
  type VotingSessionSnapshot,
  WorkflowInstanceDetailDto_statusObject,
} from '../src/lib/api/generated/models/index';
import type { FeatureFlagDto } from '../src/lib/api/generated/models/index';
import { MOCK_IDS } from '../src/testing/mock-ids';
import { REALISTIC_RECIPES } from '../src/testing/realistic-recipes';
import { builders, currentMonday, deriveSupperPlan, toDateStr } from '../src/testing/builders';

export { MOCK_IDS, builders, currentMonday, planHeadlineRecipe, planNonCooking, toDateStr };

function planHeadlineRecipe(plan?: SupperPlanDto | null): ScheduleRecipeDto | null {
  if (
    !plan ||
    (plan.kind !== 'meal' && plan.kind !== 'hosting') ||
    !('dishes' in plan) ||
    !Array.isArray(plan.dishes)
  )
    return null;
  return plan.dishes[0]?.recipe ?? null;
}

function dayRecipe(
  day?: { plan?: SupperPlanDto | null; recipe?: ScheduleRecipeDto | null } | null
): ScheduleRecipeDto | null {
  if (!day) return null;
  return day.recipe ?? planHeadlineRecipe(day.plan);
}

function dayAllRecipes(
  day?: { plan?: SupperPlanDto | null; recipe?: ScheduleRecipeDto | null } | null
): ScheduleRecipeDto[] {
  if (!day) return [];
  if (
    (day.plan?.kind === 'meal' || day.plan?.kind === 'hosting') &&
    'dishes' in day.plan &&
    Array.isArray(day.plan.dishes)
  ) {
    return day.plan.dishes
      .map((dish) => dish.recipe)
      .filter((recipe): recipe is ScheduleRecipeDto => Boolean(recipe));
  }
  const single = dayRecipe(day);
  return single ? [single] : [];
}

type MockDishRole = 'main' | 'side' | 'dessert' | 'appetizer' | 'beverage';

const MOCK_DISH_COURSE_RANK: Record<MockDishRole, number> = {
  appetizer: 1,
  main: 2,
  side: 3,
  dessert: 4,
  beverage: 5,
};

function deriveMockDishRole(mealTypes?: readonly string[] | null): MockDishRole {
  if (!Array.isArray(mealTypes)) return 'main';
  if (mealTypes.includes('Sides')) return 'side';
  if (mealTypes.includes('Dessert')) return 'dessert';
  if (mealTypes.includes('Appetizer')) return 'appetizer';
  if (mealTypes.includes('Beverage')) return 'beverage';
  return 'main';
}

function sortMockDishesByCourse<T extends { role?: string | null }>(dishes: readonly T[]): T[] {
  return [...dishes].sort(
    (a, b) =>
      (MOCK_DISH_COURSE_RANK[(a.role as MockDishRole) ?? 'main'] ?? 2) -
      (MOCK_DISH_COURSE_RANK[(b.role as MockDishRole) ?? 'main'] ?? 2)
  );
}

function planNonCooking(
  plan?: SupperPlanDto | null
): { kind: string; customLabel?: string | null } | null {
  if (!plan || plan.kind !== 'notCooking') return null;
  const nc = (plan as { notCooking?: { kind?: string | null; customLabel?: string | null } | null })
    .notCooking;
  if (!nc) return null;
  return {
    kind: nc.kind ?? 'order_in',
    customLabel: nc.customLabel ?? null,
  };
}

function syncDayPlan<
  T extends {
    plan?: SupperPlanDto | null;
    recipe?: ScheduleRecipeDto | null;
    status?: number | null;
    nonCooking?: { kind?: string | null; customLabel?: string | null } | null;
  },
>(day: T): T {
  let nextPlan = day.plan;
  if (day.recipe != null) {
    if (day.plan?.kind !== 'meal' || planHeadlineRecipe(day.plan) !== day.recipe) {
      nextPlan = deriveSupperPlan({
        recipe: day.recipe,
        status: day.status,
        nonCooking: day.nonCooking,
      });
    }
  } else if (day.status === 3) {
    if (day.nonCooking != null) {
      nextPlan = deriveSupperPlan({
        recipe: null,
        status: 3,
        nonCooking: day.nonCooking,
      });
    } else if (!day.plan || day.plan.kind === 'empty' || day.plan.kind === 'meal') {
      nextPlan = deriveSupperPlan({ recipe: null, status: 3, nonCooking: null });
    }
  } else if (!day.plan) {
    nextPlan = deriveSupperPlan({
      recipe: null,
      status: day.status,
      nonCooking: day.nonCooking,
    });
  }
  const { recipe: legacyRecipe, nonCooking: legacyNonCooking, ...rest } = day;
  if (legacyRecipe === undefined && legacyNonCooking === undefined && nextPlan === day.plan) {
    return day;
  }
  return { ...rest, plan: nextPlan } as T;
}

function syncSchedulePlans<T extends { days?: any[] | null }>(schedule: T): T {
  if (!Array.isArray(schedule.days)) return schedule;
  return {
    ...schedule,
    days: schedule.days.map((day) => (day && typeof day === 'object' ? syncDayPlan(day) : day)),
  };
}

const FIXED_E2E_TIMESTAMP = '2026-05-04T12:00:00.000Z';

const FILTER_MAIN_IDS = {
  BEEF: 'beef',
  POULTRY: 'poultry',
  PORK: 'pork',
  FISH: 'fish',
  PASTA: 'pasta',
  VEGETARIAN: 'vegetarian',
} as const;

const ACTIVE_SEARCH_BOOLEAN_FILTERS = [
  'newRecipes',
  'neverCooked',
  'familyFavorite',
  'quickOnly',
  'vegetarianOnly',
  'notCookedInLongTime',
  'reportedOnly',
  'readyToReviewOnly',
  'discoverableOnly',
  'gotoOnly',
] as const;

function mockSearchMode(requestBody: unknown): 'discovery' | 'explicit' | 'similar' {
  const request = (requestBody ?? {}) as Record<string, unknown>;
  if (request.similarToRecipeId) return 'similar';
  if (typeof request.query === 'string' && request.query.trim()) return 'explicit';

  const preferences = (request.preferences ?? {}) as Record<string, unknown>;
  if (
    Array.isArray(preferences.concepts) &&
    preferences.concepts.some((concept) => typeof concept === 'string' && concept.trim())
  ) {
    return 'explicit';
  }

  const filters = (request.filters ?? {}) as Record<string, unknown>;
  const hasSelection = ['cuisines', 'mealTypes'].some(
    (key) =>
      Array.isArray(filters[key]) &&
      filters[key].some((value) => typeof value === 'string' && value.trim())
  );
  const hasTrueFlag = ACTIVE_SEARCH_BOOLEAN_FILTERS.some((key) => filters[key] === true);
  return hasSelection || hasTrueFlag ? 'explicit' : 'discovery';
}

// ---------------------------------------------------------------------------
// SSE helpers — internal
// ---------------------------------------------------------------------------

/**
 * Builds a single SSE message frame.
 * Format: "event: <type>\ndata: <json>\n\n"
 */
function buildSseFrame(eventType: string, payload: object): string {
  return `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
}

/**
 * Builds a full SSE response body from an array of pre-formatted frames.
 */
function buildSseBody(frames: string[]): string {
  return frames.join('');
}

function buildDefaultConnectedSchedule(): ScheduleDays {
  return builders.scheduleDays() as unknown as ScheduleDays;
}

/**
 * Builds the default `connected` event payload with a 7-day empty schedule
 * anchored to the fixed test Monday (2026-05-04).
 */
function buildConnectedEvent(schedule: ScheduleDays = buildDefaultConnectedSchedule()): string {
  return buildSseFrame('connected', {
    type: 'connected',
    schedule: syncSchedulePlans(schedule as any),
  });
}

export async function mockSseWithConnectedSchedule(
  page: Page,
  schedule: ScheduleDays
): Promise<void> {
  await page.route(/\/([^/]+\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([buildConnectedEvent(schedule)]),
    });
  });
}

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

/**
 * Setup common API routes with sane defaults.
 */
export async function setupCommonRoutes(
  page: Page,
  calendarContext?: CalendarContext,
  recoveryOptions: {
    structuredEditor?: RecipeDto;
    busy?: boolean;
    bootstrapBusy?: boolean;
    bootstrapStatus?: 401 | 503;
    recoveryDestination?: () => {
      version: number;
      revision: string;
      generation: string | null;
      membershipSha256: string | null;
      overridesSha256: string;
      historySha256: string;
      documents: Array<{ revision: string; sha256: string }>;
    };
    recoveryRequiresExpectedDestinationRevision?: boolean;
    recipePublicationPending?: () => boolean;
    schedulePostCommitFailure?: (
      operation: 'assign' | 'defer' | 'move' | 'remove' | 'prepare'
    ) => boolean;
    scheduleRemovalReplyLost?: () => boolean;
    schedulePreparationReplyLost?: () => boolean;
    supperServings?: Omit<Parameters<typeof mockSupperServings>[2], 'readFamilyCount'>;
    demoMode?: boolean;
    demoManagementTaskIds?: string[];
    demoGeneration?: () => string;
    /** Complete this finite fixture after one snapshot; unrelated reconnects are not under test. */
    sseMode?: 'connected-once';
    searchStatus?: {
      totalReadyRecipes: number;
      searchableRecipes: number;
      enrichedRecipes: number;
      activeIndexingJobs: number;
      demoMode?: boolean;
    };
    hostingOccasions?: Array<{
      id?: string;
      supperDate: string;
      status?: 'open' | 'chosen' | 'cancelled';
      title?: string;
      shortlist?: string[];
      chosenRecipeId?: string | null;
      dishes?: string[];
      createdAt?: string;
      issueLinks?: boolean;
      participants?: Array<{
        id?: string;
        kind?: 'household' | 'guest';
        familyMemberId?: string | null;
        name: string;
        included?: boolean;
        addedBy?: string | null;
        active?: boolean;
        dietaryRestrictions?: string | null;
        votes?: Record<string, 'like' | 'pass'>;
        firstOpenedAt?: string | null;
        issuedForDate?: string | null;
        completedAt?: string | null;
      }>;
    }>;
  } = {}
) {
  return runAsDefaultRoutes(page, async () => {
    let searchStatusState = {
      totalReadyRecipes: recoveryOptions.searchStatus?.totalReadyRecipes ?? 145,
      searchableRecipes: recoveryOptions.searchStatus?.searchableRecipes ?? 142,
      enrichedRecipes: recoveryOptions.searchStatus?.enrichedRecipes ?? 139,
      activeIndexingJobs: recoveryOptions.searchStatus?.activeIndexingJobs ?? 0,
      demoMode: recoveryOptions.searchStatus?.demoMode ?? Boolean(recoveryOptions.demoMode),
    };
    let gotoItems: any[] = [];
    const browseRecipes = [
      builders.recipe({
        id: MOCK_IDS.RECIPE_LASAGNA,
        isReady: true,
        isDiscoverable: true,
        mealTypes: ['Supper'],
      }),
      builders.recipe({
        id: MOCK_IDS.RECIPE_CARBONARA,
        isReady: true,
        isDiscoverable: false,
        mealTypes: ['Supper'],
      }),
      builders.recipe({
        id: MOCK_IDS.RECIPE_CHICKEN,
        isReady: true,
        isDiscoverable: true,
        mealTypes: ['Supper'],
      }),
    ];
    const searchContinuations = new Map<
      string,
      { fingerprint: string; ids: string[]; filters: any; searchMode: string }
    >();
    let searchSequence = 0;
    const generation = () =>
      recoveryOptions.demoMode
        ? (recoveryOptions.demoGeneration?.() ?? '00000000-0000-0000-0000-000000000000')
        : undefined;
    const fulfill = (route: Route, options: Parameters<Route['fulfill']>[0]) =>
      route.fulfill({
        ...options,
        headers: {
          ...options?.headers,
          ...(generation() ? { 'X-Demo-Generation': generation()! } : {}),
        },
      });
    type MockScheduleEntry = {
      plan: SupperPlanDto;
      status: number;
      preparation?: any;
    };
    const scheduleEntries = new Map<string, MockScheduleEntry>();
    const entryIds = new WeakMap<object, number>();
    let entrySequence = 0;
    const entryOccurrenceId = (entry: object) => {
      if (!entryIds.has(entry)) entryIds.set(entry, ++entrySequence);
      return `${MOCK_IDS.SUPPER_OCCURRENCE.slice(0, -6)}${String(entryIds.get(entry)).padStart(6, '0')}`;
    };
    const removalToken = (date: string, entry: object) => {
      if (!entryIds.has(entry)) entryIds.set(entry, ++entrySequence);
      return (
        'v1.' +
        createHash('sha256')
          .update(JSON.stringify({ date, id: entryIds.get(entry), entry }))
          .digest('base64url')
      );
    };
    const weekStatuses = new Map<string, number>();
    let roundSequence = 1;
    let historyGeneration = 1;
    const recipeUpdates = new Map<string, Partial<RecipeDto>>();
    const importedShares = new Map<string, RecipeShareBundleDto>();
    if (recoveryOptions.structuredEditor?.id)
      recipeUpdates.set(
        String(recoveryOptions.structuredEditor.id),
        structuredClone(recoveryOptions.structuredEditor)
      );
    const knownServingRecipe = recoveryOptions.supperServings?.knownRecipe;
    if (knownServingRecipe)
      recipeUpdates.set(knownServingRecipe.id, {
        ...recipeUpdates.get(knownServingRecipe.id),
        servings: knownServingRecipe.basis,
        ingredients: knownServingRecipe.source?.ingredients ?? [
          `${knownServingRecipe.quantity} ${knownServingRecipe.unit} ${knownServingRecipe.ingredient}`,
        ],
      });
    let activeRoundId: string = MOCK_IDS.VOTING_ROUND;
    let activeRoundWeek: string | null = null;
    const roundIds = new Map<string, string>();
    const closeReceipts = new Map<string, string>();
    const requiresIdentity = new Set<string>();
    const liveVotes = new Map<string, { recipeId: string; vote: number }>();
    const history = new Map<
      string,
      { recipeId: string; week: string; count: number; selected: boolean }
    >();
    const scheduleCalendar = calendarContext ?? builders.deploymentCalendar();
    type MockExtra = {
      id: string;
      lineageId: string;
      name: string;
      normalizedKey: string;
      grocerySection: string;
      checked: boolean;
      occurrenceWeekStartDate: string;
      readOnly: boolean;
      source: string;
      version: number;
      removed?: boolean;
    };
    const groceryChecks = new Map<string, Record<string, boolean>>();
    const groceryRows = createGroceryRowState(groceryChecks);
    const groceryExtras = new Map<string, MockExtra>();
    const extraSubmissions = new Map<string, { id: string; name: string; week: string }>();
    const extraHistory: string[] = [];
    function readReference(url: URL): string | null {
      const reference =
        url.searchParams.get('referenceWeekStartDate') ?? scheduleCalendar.referenceWeekStartDate;
      const date = new Date(`${reference}T00:00:00Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(reference) &&
        Number.isFinite(date.getTime()) &&
        toDateStr(date) === reference &&
        date.getUTCDay() === 1
        ? reference
        : null;
    }
    const addDays = (date: string, days: number) =>
      toDateStr(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000));
    const mondayOf = (date: string): string => {
      const d = new Date(`${date}T00:00:00Z`);
      const dayOfWeek = (d.getUTCDay() + 6) % 7;
      return addDays(date, -dayOfWeek);
    };
    const isActiveHostingDate = (date: string): boolean => {
      const entry = scheduleEntries.get(date);
      if (entry?.plan?.kind === 'hosting') return true;
      return [...hostingOccasions.values()].some(
        (occ) => occ.supperDate === date && occ.status !== 'cancelled'
      );
    };
    const isAnchoredScheduleDate = (date: string): boolean => {
      if (isActiveHostingDate(date)) return true;
      const entry = scheduleEntries.get(date);
      if (!entry) return false;
      if (entry.plan?.kind === 'notCooking' || entry.plan?.kind === 'mystery') return true;
      if (entry.status === 3 && !dayRecipe(entry)) return true;
      return false;
    };
    let scheduleRevision = 0;
    const makeSchedule = (weekOffset: number, reference: string) => {
      const schedule: ReturnType<typeof builders.scheduleDays> &
        Pick<ScheduleDays, 'groceryRefresh' | 'groceryItems'> = builders.scheduleDays(
        weekOffset,
        {
          ...scheduleCalendar,
          referenceWeekStartDate: reference,
        },
        scheduleRevision
      );
      schedule.groceryState = { ...(groceryChecks.get(schedule.weekStartDate) ?? {}) };
      schedule.status = weekStatuses.get(schedule.weekStartDate) ?? 0;
      schedule.locked = schedule.status === 2;
      schedule.votingRoundId =
        roundIds.get(schedule.weekStartDate) ??
        closeReceipts.get(schedule.weekStartDate) ??
        (!activeRoundWeek || activeRoundWeek === schedule.weekStartDate ? activeRoundId : null);
      for (const day of schedule.days) {
        const entry = scheduleEntries.get(day.date);
        if (entry)
          Object.assign(day, {
            plan: entry.plan,
            status: entry.status,
            preparation: entry.preparation ?? null,
            removalToken: removalToken(day.date, entry),
            occurrenceId: entryOccurrenceId(entry),
          });
      }
      schedule.groceryItems = builders
        .groceryItems([
          ...new Set(
            schedule.days.flatMap((day) =>
              dayAllRecipes(day).flatMap((recipe) => recipe.ingredients ?? [])
            )
          ),
        ])
        .map((row) => ({
          ...row,
          recipeIds: [
            ...new Set(
              schedule.days.flatMap((day) =>
                dayAllRecipes(day).flatMap((recipe) =>
                  recipe.id && recipe.ingredients?.includes(row.displayName) ? [recipe.id] : []
                )
              )
            ),
          ],
        }));
      const selectedMonday = addDays(reference, weekOffset * 7);
      const currentMonday = scheduleCalendar.currentWeekStartDate;
      (schedule as typeof schedule & { groceryExtras: MockExtra[] }).groceryExtras = [
        ...groceryExtras.values(),
      ]
        .filter((extra) => {
          if (extra.removed) return false;
          if (selectedMonday === currentMonday)
            return extra.occurrenceWeekStartDate === currentMonday;
          if (selectedMonday > currentMonday)
            return extra.occurrenceWeekStartDate === currentMonday && !extra.checked;
          return extra.occurrenceWeekStartDate === selectedMonday;
        })
        .map((extra) => ({
          ...extra,
          readOnly: selectedMonday < currentMonday,
        })) as any;
      return schedule;
    };
    let sessionRevision = 0;
    let convergedRoundId: string | null = null;
    const readSmartDefaults = (
      offset: number,
      reference: string
    ): Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string } => {
      const schedule = makeSchedule(offset, reference);
      const selected = new Set(
        schedule.days.flatMap((day) => dayAllRecipes(day).flatMap((r) => (r.id ? [r.id] : [])))
      );
      const counts = new Map<string, number>();
      for (const vote of liveVotes.values()) {
        if (vote.vote === 1) counts.set(vote.recipeId, (counts.get(vote.recipeId) ?? 0) + 1);
      }
      const threshold = Math.floor(familyMembers.length / 2) + 1;
      const candidates = [...counts].filter(
        ([id, count]) => count >= threshold && !selected.has(id)
      );
      candidates.sort(
        (left, right) =>
          Number(right[1] === familyMembers.length) - Number(left[1] === familyMembers.length)
      );
      const empty = schedule.days.flatMap((day, dayIndex) =>
        scheduleEntries.has(day.date) ? [] : [dayIndex]
      );
      return {
        weekOffset: offset,
        weekStartDate: schedule.weekStartDate,
        familySize: familyMembers.length,
        consensusThreshold: threshold,
        consensusRecipesCount: candidates.length,
        preSelectedRecipes: candidates
          .slice(0, empty.length)
          .map(([recipeId, voteCount], index) => ({
            dayIndex: empty[index],
            recipeId,
            name: REALISTIC_RECIPES[recipeId]?.name ?? builders.recipe({ id: recipeId }).name,
            voteCount,
            unanimousVote: voteCount === familyMembers.length,
            isLocked: false,
          })),
        openSlots: empty.slice(candidates.length).map((dayIndex) => ({ dayIndex })),
      };
    };
    const computePendingDiscoveryMemberIds = (phase: string): string[] => {
      if (phase !== 'collecting') return [];
      const weekStart = scheduleCalendar.currentWeekStartDate;
      const weekEnd = addDays(weekStart, 6);
      const scheduledRecipeIds = new Set<string>();
      for (const [date, entry] of scheduleEntries.entries()) {
        if (date >= weekStart && date <= weekEnd && entry.status !== 3) {
          for (const recipe of dayAllRecipes(entry)) {
            if (recipe.id) scheduledRecipeIds.add(recipe.id.toLowerCase());
          }
        }
      }
      const eligibleRecipes = browseRecipes.filter(
        (r) => r.isReady && r.isDiscoverable && r.id && !scheduledRecipeIds.has(r.id.toLowerCase())
      );
      if (eligibleRecipes.length === 0) return [];
      return familyMembers
        .filter((member) => {
          const memberId = member.id;
          if (!memberId) return false;
          return eligibleRecipes.some(
            (recipe) =>
              !liveVotes.has(`${recipe.id}:${memberId}`) &&
              !liveVotes.has(`${recipe.id}:${memberId.toLowerCase()}`)
          );
        })
        .map((member) => member.id!)
        .filter(Boolean);
    };
    const readSession = (): Omit<VotingSessionSnapshot, 'weekStartDate' | 'smartDefaults'> & {
      weekStartDate: string | null;
      smartDefaults: ReturnType<typeof readSmartDefaults> | null;
      pendingDiscoveryMemberIds: string[];
    } => {
      if (!activeRoundWeek)
        return {
          incarnationId: MOCK_IDS.MEMBER_TEST,
          revision: sessionRevision,
          roundId: activeRoundId,
          weekStartDate: null,
          phase: 'unowned',
          requiredSlots: null,
          coveredSlots: null,
          candidateCount: null,
          smartDefaults: null,
          pendingDiscoveryMemberIds: [],
        };
      const offset = Math.round(
        (Date.parse(activeRoundWeek) - Date.parse(scheduleCalendar.referenceWeekStartDate)) /
          (7 * 86400000)
      );
      const smartDefaults = readSmartDefaults(offset, scheduleCalendar.referenceWeekStartDate);
      const requiredSlots = makeSchedule(
        offset,
        scheduleCalendar.referenceWeekStartDate
      ).days.filter((day) => !scheduleEntries.has(day.date)).length;
      const candidateCount = smartDefaults.consensusRecipesCount ?? 0;
      if (candidateCount >= requiredSlots) convergedRoundId = activeRoundId;
      const phase = convergedRoundId === activeRoundId ? 'converged' : 'collecting';
      return {
        incarnationId: MOCK_IDS.MEMBER_TEST,
        revision: sessionRevision,
        roundId: activeRoundId,
        weekStartDate: activeRoundWeek,
        phase,
        requiredSlots,
        coveredSlots: Math.min(requiredSlots, candidateCount),
        candidateCount,
        smartDefaults,
        pendingDiscoveryMemberIds: computePendingDiscoveryMemberIds(phase),
      };
    };
    const droppedNotification = (error: unknown) => {
      const message =
        error instanceof Error ? (error.message.split('\n', 1)[0] ?? '').replace(/\.$/, '') : '';
      return (
        message ===
          'page.evaluate: Execution context was destroyed, most likely because of a navigation' ||
        message === 'page.evaluate: Target page, context or browser has been closed'
      );
    };
    const emitSession = async () => {
      sessionRevision++;
      const session = readSession();
      try {
        await page.evaluate((snapshot) => {
          const source = (window as any).__sseSource as EventSource | undefined;
          source?.dispatchEvent(
            new MessageEvent('voting_session_updated', {
              data: JSON.stringify({ type: 'voting_session_updated', session: snapshot }),
            })
          );
        }, session);
      } catch (error) {
        // Navigation may drop a post-commit notification; the next session GET
        // still observes the saved state and revision, as on the real stream.
        if (!droppedNotification(error)) throw error;
      }
    };
    const emitSchedule = async (weekOffset: number, reference: string) => {
      const schedule = makeSchedule(weekOffset, reference);
      servingMock.decorateSchedule(schedule);
      try {
        await page.evaluate((schedule) => {
          const source = (window as any).__sseSource as EventSource | undefined;
          source?.dispatchEvent(
            new MessageEvent('week_updated', {
              data: JSON.stringify({ type: 'week_updated', schedule }),
            })
          );
        }, schedule);
      } catch (error) {
        if (!droppedNotification(error)) throw error;
      }
      if (!activeRoundWeek || activeRoundWeek === addDays(reference, weekOffset * 7))
        await emitSession();
    };
    const emitExtras = async () => {
      const weekStartDate = scheduleCalendar.currentWeekStartDate;
      const visible = [...groceryExtras.values()].filter((extra) => !extra.removed);
      await page.evaluate(
        ({ week, extras }) => {
          const source = (window as any).__sseSource as EventSource | undefined;
          source?.dispatchEvent(
            new MessageEvent('grocery_extras_updated', {
              data: JSON.stringify({
                type: 'grocery_extras_updated',
                weekStartDate: week,
                groceryExtras: extras,
              }),
            })
          );
        },
        { week: weekStartDate, extras: visible }
      );
    };
    let activeImportIssue: RecipeImportIssueDto | null =
      recoveryOptions.structuredEditor?.importIssue ?? null;
    let activeImportId: string | null = null;
    let importStatusReads = 0;

    await mockFeatureFlags(page);

    // Stateful family creation: POST 201 is visible in subsequent GETs.
    const familyMembers = [
      builders.familyMember({ name: 'Alex' }),
      builders.familyMember({ id: MOCK_IDS.MEMBER_JORDAN, name: 'Jordan' }),
    ];
    let createdMemberCount = 0;
    // GET /api/family
    await page.route('**/api/family', async (route) => {
      if (route.request().method() === 'GET') {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: familyMembers,
          }),
        });
      } else if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { name: string };
        const trimmed = (body.name || '').trim();
        if (!trimmed)
          return fulfill(route, {
            status: 400,
            json: { message: 'Family member name must not be empty.' },
          });
        const normalized = trimmed.toLowerCase();
        const duplicate = familyMembers.some(
          (m) => (m.name ?? '').trim().toLowerCase() === normalized
        );
        if (duplicate) {
          await fulfill(route, {
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              status: 409,
              message: 'A family member with this name already exists.',
            }),
          });
          return;
        }
        // Deterministic distinct GUIDs based on the shared test-member namespace.
        const id =
          MOCK_IDS.MEMBER_TEST.slice(0, -12) +
          String(Number(MOCK_IDS.MEMBER_TEST.slice(-12)) + createdMemberCount++).padStart(12, '0');
        const member = builders.familyMember({
          id,
          name: trimmed,
          preferredLanguage: null,
        });
        familyMembers.push(member);
        await servingMock.membershipChanged();
        await fulfill(route, {
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ data: member }),
        });
      } else {
        await route.fallback();
      }
    });

    // GET /api/family/me - Dynamic based on cookie
    await page.route('**/api/family/me', async (route) => {
      const cookies = await page.context().cookies();
      const cookie = cookies.find((c) => c.name === 'x-family-member-id');
      const memberId = cookie?.value || MOCK_IDS.MEMBER_ALEX;
      const member = familyMembers.find(
        (candidate) => (candidate.id ?? '').toLowerCase() === memberId.toLowerCase()
      );

      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
        body: JSON.stringify({ data: member ?? builders.familyMember({ id: memberId }) }),
      });
    });

    // PUT /api/family/{id}/preferences
    await page.route('**/api/family/*/preferences', async (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON() as {
          browseViewMode?: string | null;
          preferredLanguage?: string | null;
          cookingViewMode?: string | null;
          contrastMode?: string | null;
        } | null;
        const id = new URL(route.request().url()).pathname.split('/').at(-2);
        const current = familyMembers.find(
          (member) => (member.id ?? '').toLowerCase() === (id ?? '').toLowerCase()
        );
        if (!current) {
          await fulfill(route, { status: 404 });
          return;
        }

        const normalizedBrowse =
          typeof body?.browseViewMode === 'string' && body.browseViewMode.length > 0
            ? body.browseViewMode.trim().toLowerCase()
            : null;
        const normalizedLang =
          typeof body?.preferredLanguage === 'string' && body.preferredLanguage.length > 0
            ? body.preferredLanguage.trim().toLowerCase()
            : null;
        const normalizedCooking =
          typeof body?.cookingViewMode === 'string' && body.cookingViewMode.length > 0
            ? body.cookingViewMode.trim().toLowerCase()
            : null;
        const normalizedContrast =
          typeof body?.contrastMode === 'string' && body.contrastMode.length > 0
            ? body.contrastMode.trim().toLowerCase()
            : null;

        const browseInvalid =
          typeof body?.browseViewMode === 'string' &&
          body.browseViewMode.length > 0 &&
          normalizedBrowse !== 'stack' &&
          normalizedBrowse !== 'list';
        const langInvalid =
          typeof body?.preferredLanguage === 'string' &&
          body.preferredLanguage.length > 0 &&
          normalizedLang !== 'en' &&
          normalizedLang !== 'fr';
        const cookingInvalid =
          typeof body?.cookingViewMode === 'string' &&
          body.cookingViewMode.length > 0 &&
          normalizedCooking !== 'step-by-step' &&
          normalizedCooking !== 'all-steps';
        const contrastInvalid =
          typeof body?.contrastMode === 'string' &&
          body.contrastMode.length > 0 &&
          normalizedContrast !== 'standard' &&
          normalizedContrast !== 'high';
        const noneSupplied =
          !normalizedBrowse && !normalizedLang && !normalizedCooking && !normalizedContrast;

        if (browseInvalid || langInvalid || cookingInvalid || contrastInvalid || noneSupplied) {
          await fulfill(route, {
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'The supplied preference value is invalid.' }),
          });
          return;
        }

        const updated = {
          ...current,
          ...(normalizedBrowse ? { browseViewMode: normalizedBrowse as 'stack' | 'list' } : {}),
          ...(normalizedLang ? { preferredLanguage: normalizedLang as any } : {}),
          ...(normalizedCooking
            ? { cookingViewMode: normalizedCooking as 'step-by-step' | 'all-steps' }
            : {}),
          ...(normalizedContrast
            ? { contrastMode: normalizedContrast as 'standard' | 'high' }
            : {}),
          updatedAt: new Date(),
        };
        Object.assign(current, updated);
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: updated,
          }),
        });
      } else {
        await route.continue();
      }
    });

    // PUT /api/family/{id} and DELETE /api/family/{id}
    await page.route('**/api/family/*', async (route) => {
      if (route.request().method() === 'PUT') {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: builders.familyMember() }),
        });
      } else if (route.request().method() === 'DELETE') {
        const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
        const index = familyMembers.findIndex(
          (member) => (member.id ?? '').toLowerCase() === id.toLowerCase()
        );
        if (index < 0) return fulfill(route, { status: 404 });
        const removedMember = familyMembers[index]!;
        const removedMemberId = (removedMember.id ?? id).toLowerCase();
        familyMembers.splice(index, 1);

        const affectedHostingOccasions: MockHostingOccasion[] = [];
        for (const occ of hostingOccasions.values()) {
          if (occ.status === 'cancelled' || occ.supperDate < scheduleCalendar.today) continue;
          let changed = false;
          for (const p of occ.participants) {
            if (
              p.kind === 'household' &&
              p.active &&
              p.familyMemberId?.toLowerCase() === removedMemberId
            ) {
              p.active = false;
              p.dietaryRestrictions = null;
              p.dietaryRestrictionsFrom = null;
              p.dietaryRestrictionsUpdatedAt = null;
              delete occ.votes[p.id];
              for (const [tokenKey, tokenRec] of hostingGuestTokens.entries()) {
                if (tokenRec.occasionId === occ.id && tokenRec.participantId === p.id) {
                  hostingGuestTokens.delete(tokenKey);
                }
              }
              changed = true;
            }
          }
          if (changed) {
            occ.version++;
            scheduleRevision++;
            syncHostingScheduleEntry(occ);
            syncOccasionPortions(occ);
            affectedHostingOccasions.push(occ);
          }
        }

        await servingMock.membershipChanged();
        await fulfill(route, { status: 204 });
        for (const occ of affectedHostingOccasions) {
          await emitHostingUpdated(occ, true);
        }
      } else if (route.request().method() === 'GET') {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: builders.familyMember() }),
        });
      } else {
        await route.continue();
      }
    });

    // GET /api/discovery
    await page.route('**/api/discovery*', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname !== '/api/discovery' || route.request().method() !== 'GET') {
        return route.fallback();
      }
      const mealType = url.searchParams.get('mealType')?.trim() || null;
      const cuisine = url.searchParams.get('cuisine')?.trim() || null;
      const memberId = route.request().headers()['x-family-member-id'] ?? MOCK_IDS.MEMBER_ALEX;
      const filtered = browseRecipes
        .map((recipe) => ({ ...recipe, ...recipeUpdates.get(recipe.id!) }))
        .filter((recipe) => {
          if (!recipe.isReady || recipe.deletedAt || !recipe.isDiscoverable) return false;
          if (
            liveVotes.has(`${recipe.id}:${memberId}`) ||
            liveVotes.has(`${recipe.id}:${memberId.toLowerCase()}`)
          ) {
            return false;
          }
          const supperSuitable =
            (recipe as { supperSuitable?: boolean | null }).supperSuitable ??
            recipe.mealTypes?.includes('Supper') ??
            false;
          if (mealType === 'Supper' && !supperSuitable) return false;
          if (mealType && mealType !== 'Supper' && !recipe.mealTypes?.includes(mealType as any))
            return false;
          if (cuisine && recipe.cuisineType !== cuisine) return false;
          return true;
        });
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: filtered }),
      });
    });

    await page.route('**/api/discovery/session', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await fulfill(route, { json: { data: readSession() } });
    });

    // POST /api/discovery/{id}/vote
    await page.route('**/api/discovery/*/vote', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const recipeId = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const member = route.request().headers()['x-family-member-id'] ?? MOCK_IDS.MEMBER_ALEX;
      liveVotes.set(`${recipeId}:${member}`, {
        recipeId,
        vote: route.request().postDataJSON().vote,
      });
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { message: 'Vote recorded' } }),
      });
      await emitSession();
    });

    const readFamilyCount = () => familyMembers.length;
    const servingMock = await mockSupperServings(page, makeSchedule, {
      rowState: groceryRows,
      bumpRevision: () => ++scheduleRevision,
      ...recoveryOptions.supperServings,
      get delayed() {
        return recoveryOptions.supperServings?.delayed;
      },
      get failRefresh() {
        return recoveryOptions.supperServings?.failRefresh;
      },
      readFamilyCount,
      readRecipe: (id) => builders.recipe({ id, ...recipeUpdates.get(id) }),
      checkState: {
        read: (week) => ({ ...(groceryChecks.get(week) ?? {}) }),
        write: (week, checks) => {
          groceryChecks.set(week, checks);
        },
      },
    });

    // GET /api/schedule (persisted mock assignments over an empty week) — predicate used to match URLs with query strings (e.g. ?weekOffset=0)
    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (route.request().method() === 'GET') {
          const url = new URL(route.request().url());
          const reference = readReference(url);
          if (!reference)
            return fulfill(route, {
              status: 400,
              json: { message: 'referenceWeekStartDate must be a yyyy-MM-dd Monday.' },
            });
          const weekOffset = Number(url.searchParams.get('weekOffset') ?? 0);
          const schedule = makeSchedule(weekOffset, reference);
          servingMock.decorateSchedule(schedule);
          await fulfill(route, { json: { data: schedule } });
        } else {
          await route.continue();
        }
      }
    );

    // POST /api/schedule/day/{date} (Assign/Validate recipe)
    await page.route('**/api/schedule/day/*', async (route) => {
      if (route.request().method() === 'POST') {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { message: 'Day updated' } }),
        });
      } else {
        await route.continue();
      }
    });

    // GET /api/recipes/library-summary — registered AFTER the wildcard so LIFO gives it priority
    await page.route('**/api/recipes/library-summary', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            total: 3,
            neverCooked: 1,
            ratings: { love: 1, like: 1, dislike: 0, unrated: 1 },
          },
        }),
      });
    });

    // GET /api/recipes/recommendations
    await page.route('**/api/recipes/recommendations', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { topPick: null, results: [] } }),
      });
    });

    // POST /api/recipes/search
    await page.route('**/api/recipes/search', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const request = route.request().postDataJSON();
      const searchMode = mockSearchMode(request);
      const filters = request.filters ?? {};
      const canonicalFilters = Object.fromEntries(
        Object.entries(filters)
          .filter(([, value]) => value === true || (Array.isArray(value) && value.length > 0))
          .sort(([left], [right]) => left.localeCompare(right))
      );
      const fingerprint = JSON.stringify({
        query: request.query?.trim() ?? '',
        concepts: (request.preferences?.concepts ?? [])
          .map((value: string) => value.trim())
          .filter(Boolean)
          .sort(),
        filters: canonicalFilters,
        similarToRecipeId: request.similarToRecipeId ?? null,
        weekOffset: request.weekOffset ?? null,
        dayIndex: request.dayIndex ?? null,
        searchMode,
      });
      const previous = request.continuationToken
        ? searchContinuations.get(request.continuationToken)
        : null;
      if (request.continuationToken && (!previous || previous.fingerprint !== fingerprint))
        return fulfill(route, {
          status: 409,
          json: { message: 'Search changed. Restart from the first page.' },
        });
      const membership = new Set(gotoItems.map((item) => item.recipeId));
      const reviewOnly = filters.reportedOnly === true || filters.readyToReviewOnly === true;
      const matches = browseRecipes
        .map((recipe) => ({ ...recipe, ...recipeUpdates.get(recipe.id!) }))
        .filter(
          (recipe) =>
            (recipe.isReady || (reviewOnly && !request.query?.trim() && recipe.importIssue)) &&
            (filters.readyToReviewOnly === true
              ? recipe.importIssue?.status === 'readyToReview'
              : filters.reportedOnly !== true || !!recipe.importIssue) &&
            !recipe.deletedAt &&
            (filters.gotoOnly !== true || membership.has(recipe.id)) &&
            (filters.discoverableOnly !== true || recipe.isDiscoverable) &&
            (filters.familyFavorite !== true ||
              ((recipe.rating ?? 0) >= 2 && (recipe.isDiscoverable || recipe.notes))) &&
            (!request.query?.trim() ||
              recipe.name?.toLowerCase().includes(request.query.trim().toLowerCase())) &&
            recipe.id !== request.similarToRecipeId
        );
      const byId = new Map(matches.map((recipe) => [recipe.id!, recipe]));
      const ordered = previous
        ? previous.ids.filter((id) => byId.has(id))
        : matches.map((recipe) => recipe.id!);
      const topId =
        previous || reviewOnly ? undefined : ordered.find((id) => !byId.get(id)?.importIssue);
      if (topId) ordered.splice(ordered.indexOf(topId), 1);
      const limit = Math.max(1, Math.min(50, request.limit ?? 12));
      const pageIds = ordered.slice(0, limit);
      const remaining = ordered.slice(limit);
      const nextCursor = remaining.length ? `mock-search-${++searchSequence}` : null;
      if (nextCursor)
        searchContinuations.set(nextCursor, { fingerprint, ids: remaining, filters, searchMode });
      const result = (id: string) => ({
        ...byId.get(id)!,
        importIssueStatus: byId.get(id)?.importIssue?.status ?? null,
        isPromotionEligible: false,
        reasons: [],
      });
      await fulfill(route, {
        json: {
          data: {
            topPick: topId ? result(topId) : null,
            results: pageIds.map(result),
            appliedFilters: filters,
            searchMode,
            nextCursor,
            resultPath:
              searchMode === 'similar'
                ? 'similar'
                : searchMode === 'discovery' || !request.query?.trim()
                  ? 'browse'
                  : 'lexical-only',
          },
        },
      });
    });

    // GET /api/recipes/search/filters — materialized metadata fallback
    await page.route('**/api/recipes/search/filters', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          generatedAt: null,
          main: [
            { id: FILTER_MAIN_IDS.BEEF, concept: 'beef', label: null },
            { id: FILTER_MAIN_IDS.POULTRY, concept: 'poultry', label: null },
            { id: FILTER_MAIN_IDS.PORK, concept: 'pork', label: null },
            { id: FILTER_MAIN_IDS.FISH, concept: 'fish', label: null },
            { id: FILTER_MAIN_IDS.PASTA, concept: 'pasta', label: null },
            { id: FILTER_MAIN_IDS.VEGETARIAN, concept: 'vegetarian', label: null },
          ],
          mealTypes: [
            'Supper',
            'Lunch',
            'Breakfast',
            'Dessert',
            'Brunch',
            'Snack',
            'Sides',
            'Appetizer',
            'Beverage',
            'Celebration',
            'Holiday',
            'Tradition',
            'Party',
          ],
          cuisines: { promoted: [], all: [] },
        }),
      });
    });

    // POST /api/recipes/describe
    await page.route('**/api/recipes/describe', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { name?: string; description?: string };
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: builders.recipe({
              id: MOCK_IDS.RECIPE_GOTO_STUB,
              name: body?.name ?? 'Described Recipe',
              description: body?.description ?? null,
              imageUrl: null,
            }),
          }),
        });
      }
    });

    // GET /api/recipes/import-status
    await page.route('**/api/recipes/import-status', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ importedCount: 0, queueCount: 0, failedCount: 0 }),
      });
    });

    // POST /api/recipes/imports/bulk
    await page.route('**/api/recipes/imports/bulk', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ queuedCount: 0, instanceIds: [] }),
      });
    });

    // GET /api/recipes/{id}/status
    await page.route('**/api/recipes/*/status', async (route) => {
      if (route.request().method() === 'GET') {
        const id =
          route
            .request()
            .url()
            .match(/\/recipes\/([0-9a-f-]+)\/status/)?.[1] ?? MOCK_IDS.RECIPE_GOTO_STUB;
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              id,
              name: 'Mock Recipe',
              status: 'ready',
              imageCount: 1,
            },
          }),
        });
      }
    });

    // GET /api/recipes/{id}/hero
    await page.route('**/api/recipes/*/hero', async (route) => {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const hero = importedShares.get(id)?.hero;
      if (route.request().method() === 'GET' && hero?.base64)
        return fulfill(route, {
          status: 200,
          contentType: hero.mimeType ?? 'image/jpeg',
          body: Buffer.from(hero.base64, 'base64'),
        });
      await fulfill(route, { status: 200, contentType: 'image/jpeg', body: Buffer.from([]) });
    });

    // POST /api/recipes/{id}/import
    await page.route('**/api/recipes/*/import', async (route) => {
      if (route.request().method() === 'POST') {
        await fulfill(route, {
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'queued' }),
        });
      } else {
        await route.fallback();
      }
    });

    // POST /api/recipes/{id}/originals
    await page.route('**/api/recipes/*/originals', async (route) => {
      if (route.request().method() === 'POST') {
        const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
        const recipe = builders.recipe({ id, ...recipeUpdates.get(id) });
        const index = recipe.imageCount ?? 0;
        if (index >= 20)
          return fulfill(route, {
            status: 400,
            json: { message: 'A maximum of 20 images may be uploaded per recipe.' },
          });
        recipeUpdates.set(id, {
          ...recipeUpdates.get(id),
          imageCount: index + 1,
          images: [...(recipe.images ?? []), index],
        });
        await fulfill(route, {
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ data: { id: index } }),
        });
      } else {
        await route.fallback();
      }
    });

    // POST /api/recipes/{id}/hero/regenerate
    await page.route('**/api/recipes/*/hero/regenerate', async (route) => {
      if (route.request().method() === 'POST') {
        await fulfill(route, {
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'queued' }),
        });
      } else {
        await route.fallback();
      }
    });

    // GET /api/recipes/{id}/share
    await page.route('**/api/recipes/*/share', async (route) => {
      if (route.request().method() === 'GET') {
        const id =
          route
            .request()
            .url()
            .match(/\/recipes\/([0-9a-f-]+)\/share/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
        const recipe = builders.recipe({ id, ...recipeUpdates.get(id) });
        // Share only text from the same current DTO returned by detail. Explicitly
        // project section/step fields so private IDs and provenance cannot escape.
        const instructions: { name: string | null; itemListElement: { text: string }[] }[] = [];
        let loose: { text: string }[] = [];
        const flush = () => {
          if (!loose.length) return;
          instructions.push({
            name: instructions.length ? 'Additional Steps' : 'Instructions',
            itemListElement: loose,
          });
          loose = [];
        };
        if (recipe.contentSchemaVersion === 2) {
          for (const section of recipe.instructionSections ?? [])
            instructions.push({
              name: section.name ?? null,
              itemListElement: (section.steps ?? []).map((step) => ({ text: step.text ?? '' })),
            });
        } else if (Array.isArray(recipe.recipeInstructions)) {
          for (const value of recipe.recipeInstructions as unknown as (
            | string
            | {
                '@type'?: string;
                name?: string;
                text?: string;
                itemListElement?: { text: string }[];
              }
          )[]) {
            if (typeof value === 'string') loose.push({ text: value });
            else if (value['@type'] === 'HowToSection') {
              flush();
              instructions.push({
                name: value.name ?? null,
                itemListElement: (value.itemListElement ?? []).map((step) => ({ text: step.text })),
              });
            } else if (value.text ?? value.name) loose.push({ text: value.text ?? value.name! });
          }
          flush();
        }
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: builders.recipeShareBundle({
              ...(importedShares.has(id)
                ? {
                    hero: importedShares.get(id)!.hero,
                    originals: importedShares.get(id)!.originals,
                  }
                : {}),
              recipe: {
                ...builders.recipeShareBundle().recipe,
                name: recipe.name ?? '',
                description: recipe.description,
                ingredients: recipe.ingredients ?? [],
                instructions,
                sourceUrl: recipe.sourceUrl ?? null,
                cuisineType: recipe.cuisineType ?? null,
                mealTypes: recipe.mealTypes ?? null,
                isSynthesized:
                  importedShares.get(id)?.recipe?.isSynthesized ??
                  recipe.sourceType === RecipeDto_sourceTypeObject.Synthesized,
                servings: recipe.servings ?? null,
                notes: null,
                rating: null,
              },
            }),
          }),
        });
      } else {
        await route.fallback();
      }
    });

    // GET /api/recipes/{recipeId}/original/{photoIndex}
    await page.route('**/api/recipes/*/original/*', async (route) => {
      const [, , , id = '', , index] = new URL(route.request().url()).pathname.split('/');
      const original = importedShares.get(id)?.originals?.[Number(index)];
      if (route.request().method() === 'GET' && original?.base64)
        return fulfill(route, {
          status: 200,
          contentType: original.mimeType ?? 'image/jpeg',
          body: Buffer.from(original.base64, 'base64'),
        });
      await fulfill(route, { status: 200, contentType: 'image/jpeg', body: Buffer.from([]) });
    });

    // GET /api/recipes (List) — registered BEFORE **/api/recipes/* to take priority
    await page.route(
      (url) => url.pathname.endsWith('/api/recipes'),
      async (route) => {
        const url = new URL(route.request().url());
        const order = url.searchParams.get('order');
        const requestedPage = Number(url.searchParams.get('page') ?? '1');

        if (route.request().method() === 'POST') {
          await fulfill(route, {
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              recipe: builders.recipe(),
              updatedAt: new Date().toISOString(),
            }),
          });
        } else if (route.request().method() === 'GET') {
          const suppliedGeneration = url.searchParams.get('historyGeneration');
          if (
            order === 'explore' &&
            ((requestedPage > 1 && !suppliedGeneration) ||
              (suppliedGeneration && suppliedGeneration !== `mock-history-${historyGeneration}`))
          )
            return fulfill(route, {
              status: 409,
              json: {
                code: 'history_generation_expired',
                message: 'Recipe order changed. Restart Explore.',
              },
            });
          const isDiscoverableOnly = url.searchParams.get('discoverableOnly') === 'true';
          if (url.searchParams.get('gotoOnly') === 'true') {
            const membership = new Set(gotoItems.map((item) => item.recipeId));
            const eligible = browseRecipes
              .map((recipe) => ({ ...recipe, ...recipeUpdates.get(recipe.id!) }))
              .filter(
                (recipe) =>
                  membership.has(recipe.id) &&
                  recipe.isReady &&
                  !recipe.deletedAt &&
                  (!isDiscoverableOnly || recipe.isDiscoverable) &&
                  (!url.searchParams.get('id') || recipe.id === url.searchParams.get('id')) &&
                  (!url.searchParams.get('name') ||
                    recipe.name?.toLowerCase() ===
                      url.searchParams.get('name')!.trim().toLowerCase()) &&
                  (!url.searchParams.get('url') ||
                    recipe.sourceUrl?.toLowerCase() ===
                      url.searchParams.get('url')!.trim().toLowerCase())
              );
            const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') ?? 20)));
            return fulfill(route, {
              json: {
                updatedAt: FIXED_E2E_TIMESTAMP,
                historyGeneration:
                  order === 'explore' ? `mock-history-${historyGeneration}` : undefined,
                recipes: eligible.slice((requestedPage - 1) * limit, requestedPage * limit),
                pagination: { page: requestedPage, limit, total: eligible.length },
              },
            });
          }
          await fulfill(route, {
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              recipes:
                order === 'explore'
                  ? [
                      builders.recipe({
                        id: isDiscoverableOnly
                          ? MOCK_IDS.RECIPE_GOTO_STUB
                          : MOCK_IDS.RECIPE_LASAGNA,
                        name: isDiscoverableOnly ? 'Discoverable Recipe' : 'Mock Recipe',
                      }),
                    ]
                  : [],
              updatedAt: new Date().toISOString(),
              pagination: { page: 1, limit: 20, total: order === 'explore' ? 1 : 0 },
              historyGeneration:
                order === 'explore' ? `mock-history-${historyGeneration}` : undefined,
            }),
          });
        } else await route.fallback();
      }
    );

    // GET /api/recipes/library-summary — registered BEFORE **/api/recipes/* to take priority
    await page.route(
      (url) => url.pathname.endsWith('/api/recipes/library-summary'),
      async (route) => {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              total: 1,
              neverCooked: 1,
              ratings: { love: 0, like: 0, dislike: 0, unrated: 1 },
            },
          }),
        });
      }
    );

    // Method-sensitive read-only dated projection. Default household remains unconfigured.
    await page.route('**/api/recipes/*/ingredient-projection*', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return servingMock.ingredientProjection(route);
    });

    await page.route('**/api/recipes/*/ingredient-preview*', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return servingMock.ingredientPreview(route);
    });

    // GET /api/recipes/{id}, PATCH /api/recipes/{id}, DELETE /api/recipes/{id}
    await page.route('**/api/recipes/*', async (route) => {
      if (!/^\/api\/recipes\/[0-9a-f-]{36}$/.test(new URL(route.request().url()).pathname))
        return route.fallback();
      if (route.request().method() === 'DELETE') {
        const id =
          route
            .request()
            .url()
            .match(/\/recipes\/([0-9a-f-]+)$/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;

        const upcomingChosen = [...hostingOccasions.values()]
          .filter((occ) => occ.status === 'chosen' && occ.supperDate >= scheduleCalendar.today)
          .sort((a, b) => a.supperDate.localeCompare(b.supperDate));
        for (const occ of upcomingChosen) {
          const dishIdx = occ.dishes.findIndex(
            (d) => d.recipe?.id?.toLowerCase() === id.toLowerCase()
          );
          const isHeadline =
            dishIdx === 0 ||
            (occ.dishes.length === 0 && occ.chosenRecipeId?.toLowerCase() === id.toLowerCase());
          const isSide = dishIdx > 0;
          if (isHeadline || isSide) {
            const title = hostingDisplayTitle(occ.title);
            const shortDate = formatHostingShortDate(occ.supperDate);
            const occasionRole = isHeadline ? 'headline' : 'side';
            const message = isHeadline
              ? `Used for ${title} on ${shortDate} — change the dish first.`
              : `Used for ${title} on ${shortDate} — remove it in Planner first.`;
            return fulfill(route, {
              status: 409,
              json: {
                errorCode: 'RECIPE_ASSIGNED_TO_PLANNER',
                message,
                assignedDays: [occ.supperDate],
                occasionId: occ.id,
                occasionTitle: title,
                occasionRole,
              },
            });
          }
        }

        const deletedAt = new Date();
        recipeUpdates.set(id, { ...recipeUpdates.get(id), deletedAt });

        const healedOccasions: MockHostingOccasion[] = [];
        for (const occ of hostingOccasions.values()) {
          if (
            occ.status === 'open' &&
            occ.shortlist.some((item) => item.recipeId.toLowerCase() === id.toLowerCase())
          ) {
            occ.version++;
            scheduleRevision++;
            syncHostingScheduleEntry(occ);
            healedOccasions.push(occ);
          }
        }

        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: builders.recipe({ id, deletedAt }),
          }),
        });
        for (const occ of healedOccasions) {
          await emitHostingUpdated(occ, true);
        }
      } else if (route.request().method() === 'PATCH') {
        const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
        const changes = route.request().postDataJSON() as Partial<RecipeDto>;
        if (
          (Object.hasOwn(changes, 'ingredientLines') ||
            Object.hasOwn(changes, 'instructionSections')) &&
          !structuredRecipePatchIsValid(changes)
        )
          return fulfill(route, {
            status: 400,
            json: { message: 'Invalid canonical recipe content. No fields were saved.' },
          });
        if (
          (recoveryOptions.structuredEditor?.id === id || importedShares.has(id)) &&
          [
            'ingredientLines',
            'instructionSections',
            'servings',
            'ingredients',
            'recipeInstructions',
          ].some((key) => Object.hasOwn(changes, key))
        ) {
          const current = builders.recipe({ id, ...recipeUpdates.get(id) });
          const result = applyStructuredEditorPatch(current, changes);
          if (result.status === 200) {
            recipeUpdates.set(id, result.body.recipe);
            await servingMock.recipeChanged(id, result.body.recipe);
          }
          return fulfill(route, { status: result.status, json: result.body });
        }
        if (
          Object.hasOwn(changes, 'ingredientLines') ||
          Object.hasOwn(changes, 'instructionSections')
        )
          return fulfill(route, {
            status: 409,
            json: {
              code: 'recipe_content_conflict',
              currentContentRevision: 'legacy.mock-not-activated',
              upgradeRequired: true,
            },
          });
        if (
          Object.hasOwn(changes, 'servings') &&
          (typeof changes.servings !== 'number' ||
            !Number.isInteger(changes.servings) ||
            changes.servings < 1 ||
            changes.servings > 2147483647)
        )
          return fulfill(route, {
            status: 400,
            json: { message: 'Servings must be a whole number from 1 to 2147483647.' },
          });
        if (
          changes.isDiscoverable === true &&
          changes.mealTypes?.length &&
          !changes.mealTypes.includes('Supper')
        )
          return fulfill(route, {
            status: 400,
            json: { message: 'Choose Supper in meal types before turning on Ask the Family.' },
          });
        const normalizedChanges = Object.hasOwn(changes, 'totalTime')
          ? {
              ...changes,
              totalTime:
                typeof changes.totalTime === 'string' && changes.totalTime.trim()
                  ? changes.totalTime.trim()
                  : null,
            }
          : changes;
        recipeUpdates.set(id, { ...recipeUpdates.get(id), ...normalizedChanges });
        await servingMock.recipeChanged(id, normalizedChanges);
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipe: builders.recipe({ id, ...recipeUpdates.get(id) }),
            updatedAt: new Date().toISOString(),
          }),
        });
      } else if (route.request().method() === 'GET') {
        const id =
          route
            .request()
            .url()
            .match(/\/recipes\/([0-9a-f-]+)$/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipe: builders.recipe({
              id,
              createdAt: new Date(FIXED_E2E_TIMESTAMP),
              ...recipeUpdates.get(id),
              importIssue: activeImportIssue,
            }),
            updatedAt: FIXED_E2E_TIMESTAMP,
          }),
        });
      } else await route.fallback();
    });

    // POST/DELETE /api/recipes/{id}/import-report — registered after the recipe wildcard for priority
    await page.route('**/api/recipes/*/import-report', async (route) => {
      const request = route.request();
      const method = request.method();
      const id =
        request.url().match(/\/recipes\/([0-9a-f-]+)\/import-report/)?.[1] ??
        MOCK_IDS.RECIPE_LASAGNA;

      if (method === 'POST') {
        const body = request.postDataJSON() as RecipeImportIssueRequest;
        const reasons = body.reasons ?? [];
        const note = body.note?.trim() || null;
        const contentOnly =
          reasons.length > 0 &&
          reasons.every(
            (reason) =>
              reason === RecipeImportIssueReasonObject.Ingredients ||
              reason === RecipeImportIssueReasonObject.Steps
          );
        const reimportStarted =
          builders.recipe({ id }).canReimport === true && contentOnly && note !== null;
        activeImportIssue = {
          reasons,
          note,
          isReimporting: reimportStarted,
          status: RecipeImportIssueStatusObject.Reported,
          reimportFailureMessage: null,
          reimportFailureImportId: null,
          suspectedDuplicateRecipeId: reasons.includes(RecipeImportIssueReasonObject.Duplicate)
            ? (recipeUpdates.get(id)?.importIssue?.suspectedDuplicateRecipeId ?? null)
            : null,
        };
        activeImportId = reimportStarted ? MOCK_IDS.PHOTO_NEW : null;
        importStatusReads = 0;
      } else if (method === 'DELETE') {
        activeImportIssue = null;
        activeImportId = null;
      } else {
        await route.fallback();
        return;
      }

      recipeUpdates.set(id, { ...recipeUpdates.get(id), importIssue: activeImportIssue });
      const reportedRecipe = builders.recipe({
        id,
        ...recipeUpdates.get(id),
        importIssue: activeImportIssue,
      });
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          updatedAt: FIXED_E2E_TIMESTAMP,
          recipe: reportedRecipe,
          reimportStarted: activeImportId !== null,
          ...(activeImportId ? { importId: activeImportId } : {}),
          reimportLaunchFailed: false,
        }),
      });
    });

    // GET /api/recipe-imports/{importId} — deterministic pending then completed polling.
    await page.route('**/api/recipe-imports/*', async (route) => {
      if (route.request().method() !== 'GET' || activeImportId === null) {
        await route.fallback();
        return;
      }

      importStatusReads += 1;
      const completed = importStatusReads > 1;
      if (completed && activeImportIssue) {
        activeImportIssue = {
          ...activeImportIssue,
          isReimporting: false,
          status: RecipeImportIssueStatusObject.ReadyToReview,
        };
      }

      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: activeImportId,
          workflowId: 'recipe-import',
          status: completed
            ? WorkflowInstanceDetailDto_statusObject.Completed
            : WorkflowInstanceDetailDto_statusObject.Processing,
          tasks: [],
          createdAt: FIXED_E2E_TIMESTAMP,
          updatedAt: FIXED_E2E_TIMESTAMP,
        }),
      });
    });

    // POST /api/recipes/import-bundle — registered AFTER **/api/recipes/* so LIFO gives it priority
    await page.route('**/api/recipes/import-bundle', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as RecipeShareBundleDto;
        const source = body?.recipe;
        if (
          body?.version !== '1.0' ||
          body.info?.bundleSource !== 'wfs-share' ||
          !source?.name?.trim() ||
          !Array.isArray(source.ingredients) ||
          !source.ingredients.length ||
          !Array.isArray(source.instructions) ||
          !source.instructions.length ||
          !Array.isArray(body.originals) ||
          body.originals.length > 5 ||
          (source.servings != null &&
            (!Number.isInteger(source.servings) ||
              source.servings < 1 ||
              source.servings > 2147483647))
        )
          return fulfill(route, {
            status: 400,
            json: { message: 'Malformed or unsupported shared recipe bundle.' },
          });
        let id = body.info.recipeId ?? randomUUID();
        while (recipeUpdates.has(id) || browseRecipes.some((recipe) => recipe.id === id))
          id = randomUUID();
        const imported = builders.recipe({
          id,
          name: source.name,
          description: source.description ?? null,
          notes: source.notes ?? null,
          rating: source.rating ?? 0,
          ingredients: [...source.ingredients],
          servings: source.servings ?? null,
          contentSchemaVersion: 2,
          contentRevision: randomUUID(),
          ingredientLines: source.ingredients.map((text) => ({
            id: randomUUID(),
            description: text,
            amount: null,
            amountText: null,
            unit: null,
            scaling: 'proportional',
            package: null,
            shopping: { name: text, foodId: null, mappingRevision: null },
            provenance: {
              origin: 'legacy_unknown',
              sourceRef: null,
              protectedFields: [
                'description',
                'amount',
                'amountText',
                'unit',
                'scaling',
                'package',
                'shopping',
              ],
            },
          })),
          instructionSections: source.instructions.map((section) => ({
            id: randomUUID(),
            name: section.name ?? null,
            steps: (section.itemListElement ?? []).map((step) => ({
              id: randomUUID(),
              text: step.text ?? '',
              textRevision: randomUUID(),
              bindings: [],
            })),
          })),
          recipeInstructions: structuredClone(source.instructions) as any,
          sourceUrl: source.sourceUrl ?? null,
          sourceType: source.sourceUrl
            ? RecipeDto_sourceTypeObject.Url
            : body.originals.length
              ? RecipeDto_sourceTypeObject.Photos
              : RecipeDto_sourceTypeObject.Synthesized,
          canReimport: Boolean(source.sourceUrl || body.originals.length),
          imageUrl: '/api/recipes/' + id + '/hero',
          imageCount: body.originals.length,
          images: body.originals.map((_, index) => index),
          finishedDishIndex: -1,
          cuisineType: source.cuisineType ?? null,
          mealTypes:
            source.mealTypes && source.mealTypes.length > 0
              ? source.mealTypes
              : (() => {
                  const legacy = source.category?.trim();
                  if (!legacy) return null;
                  const normalized = legacy.toLowerCase() === 'dinner' ? 'Supper' : legacy;
                  return [normalized as any];
                })(),
          totalTime:
            source.totalTimeMinutes != null && source.totalTimeMinutes > 0
              ? 'PT' + source.totalTimeMinutes + 'M'
              : null,
          isDiscoverable: false,
          isReady: true,
        });
        recipeUpdates.set(id, imported);
        importedShares.set(id, structuredClone(body));
        await fulfill(route, {
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            data: imported,
          }),
        });
      } else {
        await route.fallback();
      }
    });

    // GET /api/recipes/trash — registered AFTER the wildcard so LIFO gives it priority
    await page.route('**/api/recipes/trash', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { items: [] } }),
      });
    });

    // POST /api/recipes/*/restore — registered AFTER the wildcard so LIFO gives it priority
    await page.route('**/api/recipes/*/restore', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: builders.recipe() }),
      });
    });

    // DELETE /api/recipes/*/purge
    await page.route('**/api/recipes/*/purge', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { purged: true } }),
      });
    });

    await mockFeatureFlags(page);

    // POST /api/recipes/capture-url — registered AFTER the wildcard so LIFO gives it priority
    await page.route('**/api/recipes/capture-url', async (route) => {
      if (route.request().method() === 'POST') {
        await fulfill(route, {
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ data: { id: MOCK_IDS.RECIPE_LASAGNA } }),
        });
      } else {
        await route.continue();
      }
    });

    // POST /api/schedule/assign
    await page.route('**/api/schedule/assign**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const reference = readReference(new URL(route.request().url()));
      if (!reference)
        return fulfill(route, {
          status: 400,
          json: { message: 'referenceWeekStartDate must be a yyyy-MM-dd Monday.' },
        });
      const body = route.request().postDataJSON();
      const schedule = builders.scheduleDays(body.weekOffset, {
        ...scheduleCalendar,
        referenceWeekStartDate: reference,
      });
      const day = schedule.days[body.dayIndex];
      if (!Number.isSafeInteger(body.weekOffset) || !Number.isInteger(body.dayIndex) || !day)
        return fulfill(route, { status: 400, json: { message: 'Invalid planning target.' } });
      const existing = scheduleEntries.get(day.date);
      if (
        body.requireEmpty &&
        !new URL(route.request().url()).searchParams.has('referenceWeekStartDate')
      )
        return fulfill(route, {
          status: 400,
          json: { message: 'An explicit reference Monday is required.' },
        });
      if (body.requireEmpty && existing)
        return fulfill(route, { status: 409, json: { message: 'That supper slot changed.' } });
      if (existing?.plan?.kind === 'hosting')
        return fulfill(route, {
          status: 409,
          json: { message: 'This date has a hosting occasion.' },
        });
      let displacedRecipe = null;
      const existingRecipe = dayRecipe(existing);
      if (body.dayIndex === 6 && existingRecipe) {
        const nextWeek = builders.scheduleDays(body.weekOffset + 1, {
          ...scheduleCalendar,
          referenceWeekStartDate: reference,
        });
        const nextMonday = nextWeek.days[0]?.date;
        if (!nextMonday) throw new Error('Expected Monday in nextWeek schedule');
        const destination = scheduleEntries.get(nextMonday);
        if (destination?.plan?.kind !== 'hosting') {
          const carried: MockScheduleEntry = {
            plan: deriveSupperPlan({ recipe: existingRecipe, status: 0 }),
            status: 0,
          };
          if (destination && entryIds.has(destination))
            entryIds.set(carried, entryIds.get(destination)!);
          scheduleEntries.set(nextMonday, carried);
          displacedRecipe = {
            id: existingRecipe.id,
            name: existingRecipe.name,
            movedToWeekOffset: body.weekOffset + 1,
            movedToDayIndex: 0,
          };
        }
      }
      const fullAssigned = builders.recipe({
        id: body.recipeId,
        ...recipeUpdates.get(body.recipeId),
      });
      const assignedRecipe = builders.scheduleRecipe({
        id: body.recipeId,
        ingredients: fullAssigned.ingredients,
        name: fullAssigned.name ?? 'Planned recipe',
      });
      const replacement: MockScheduleEntry = {
        plan: {
          kind: 'meal',
          dishes: [{ role: deriveMockDishRole(fullAssigned.mealTypes), recipe: assignedRecipe }],
        } as MealPlan,
        status: 0,
      };
      if (existing && entryIds.has(existing)) entryIds.set(replacement, entryIds.get(existing)!);
      scheduleEntries.set(day.date, replacement);
      scheduleRevision++;
      servingMock.calendarChanged(
        [day.date, ...(displacedRecipe ? [addDays(day.date, 1)] : [])],
        reference
      );
      if (recoveryOptions.schedulePostCommitFailure?.('assign')) await route.abort('failed');
      else
        await fulfill(route, { json: { data: { message: 'Recipe assigned', displacedRecipe } } });
      await emitSchedule(body.weekOffset, reference);
      if (displacedRecipe) await emitSchedule(body.weekOffset + 1, reference);
    });

    const setWeekStatus = (status: number) => async (route: Route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const url = new URL(route.request().url());
      const reference = readReference(url);
      if (!reference)
        return fulfill(route, {
          status: 400,
          json: { message: 'Invalid referenceWeekStartDate.' },
        });
      const offset = Number(url.searchParams.get('weekOffset') ?? 0);
      const schedule = makeSchedule(offset, reference);
      const week = schedule.weekStartDate;
      const requestedRound = url.searchParams.get('votingRoundId');
      const replay =
        status === 2 &&
        closeReceipts.has(week) &&
        (requestedRound === closeReceipts.get(week) ||
          (!requestedRound && weekStatuses.get(week) === 2));
      if (
        !replay &&
        ((activeRoundWeek && activeRoundWeek !== week) ||
          (status === 2 &&
            ((requestedRound && requestedRound !== activeRoundId) ||
              (!requestedRound && requiresIdentity.has(week)))))
      )
        return fulfill(route, {
          status: 409,
          json: { message: 'Voting changed. Refresh the planner.' },
        });
      if (replay) return fulfill(route, { json: { data: { message: 'Schedule locked' } } });
      if (status === 1) {
        if (weekStatuses.get(week) === 2) requiresIdentity.add(week);
        activeRoundWeek = week;
        roundIds.set(week, activeRoundId);
      } else {
        for (const recipeId of new Set([...liveVotes.values()].map((vote) => vote.recipeId))) {
          const count = [...liveVotes.values()].filter(
            (vote) => vote.recipeId === recipeId && vote.vote === 1
          ).length;
          const key = `${week}:${recipeId}`;
          if (count)
            history.set(key, {
              recipeId,
              week,
              count,
              selected: schedule.days.some(
                (day) => dayRecipe(day)?.id === recipeId && [0, 1, 2].includes(day.status)
              ),
            });
          else history.delete(key);
        }
        liveVotes.clear();
        closeReceipts.set(week, activeRoundId);
        roundIds.delete(week);
        activeRoundWeek = null;
        activeRoundId =
          MOCK_IDS.VOTING_ROUND.slice(0, -12) + String(++roundSequence).padStart(12, '0');
      }
      historyGeneration++;
      scheduleRevision++;
      weekStatuses.set(schedule.weekStartDate, status);
      if (status === 2)
        for (const day of schedule.days) {
          const entry = scheduleEntries.get(day.date);
          if (entry && dayRecipe(entry) && entry.status === 0) entry.status = 1;
        }
      await fulfill(route, {
        json: { data: { message: status === 2 ? 'Schedule locked' : 'Voting opened' } },
      });
      await emitSchedule(offset, reference);
    };
    await page.route('**/api/schedule/lock**', setWeekStatus(2));
    await page.route('**/api/schedule/voting/open**', setWeekStatus(1));

    await page.route('**/api/schedule/move**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const reference = readReference(new URL(route.request().url()));
      if (!reference)
        return fulfill(route, {
          status: 400,
          json: { message: 'Invalid referenceWeekStartDate.' },
        });
      const body = route.request().postDataJSON();
      const normalizeSourceNonCooking = (plan: any) => {
        if (plan == null) return { ok: true as const, value: null };
        const kind = plan?.kind;
        if (kind !== 'order_in' && kind !== 'eating_out' && kind !== 'custom')
          return { ok: false as const };
        const raw = plan?.customLabel;
        if (raw != null && typeof raw !== 'string') return { ok: false as const };
        const trimmed = typeof raw === 'string' ? raw.trim() : null;
        if (kind === 'custom' && !trimmed) return { ok: false as const };
        if (trimmed && [...trimmed].length > 80) return { ok: false as const };
        return { ok: true as const, value: { kind, customLabel: trimmed || null } };
      };
      if (body.intent === 'tomorrow') {
        const sourceDate = addDays(reference, body.weekOffset * 7 + body.fromIndex);
        const destination = addDays(
          reference,
          (body.targetWeekOffset ?? body.weekOffset) * 7 + body.toIndex
        );
        const normalizedNonCooking = normalizeSourceNonCooking(body.sourceNonCooking);
        if (
          !Number.isInteger(body.fromIndex) ||
          body.fromIndex < 0 ||
          body.fromIndex > 6 ||
          !Number.isInteger(body.toIndex) ||
          body.toIndex < 0 ||
          body.toIndex > 6 ||
          destination !== addDays(sourceDate, 1) ||
          (body.sourceDisposition != null && body.sourceDisposition !== 'order_in') ||
          !normalizedNonCooking.ok
        )
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              message: !normalizedNonCooking.ok
                ? 'Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.'
                : 'Choose a valid source and its next day.',
            },
          });
        const source = scheduleEntries.get(sourceDate);
        if (isActiveHostingDate(sourceDate)) {
          return fulfill(route, {
            status: 409,
            json: { message: 'Hosting occasions cannot be moved to tomorrow.' },
          });
        }
        const sourceRecipe = dayRecipe(source);
        let cursor = destination;
        while (isAnchoredScheduleDate(cursor)) {
          cursor = addDays(cursor, 1);
        }
        const actualLandingDate = cursor;
        const movableChain: Array<{ fromDate: string; toDate: string; entry: MockScheduleEntry }> =
          [];
        let scan = actualLandingDate;
        while (scheduleEntries.has(scan) && !isAnchoredScheduleDate(scan)) {
          const entry = scheduleEntries.get(scan)!;
          let nextSlot = addDays(scan, 1);
          while (isAnchoredScheduleDate(nextSlot)) {
            nextSlot = addDays(nextSlot, 1);
          }
          movableChain.push({ fromDate: scan, toDate: nextSlot, entry });
          scan = nextSlot;
        }
        if (
          !source ||
          sourceRecipe?.id !== body.recipeId ||
          [source, ...movableChain.map((step) => step.entry)].some(
            (entry) => entry.status === 2 || entry.status === 4
          )
        )
          return fulfill(route, {
            status: 409,
            json: { message: 'A completed meal or changed plan blocks this move.' },
          });
        const changedDates = [
          sourceDate,
          actualLandingDate,
          ...movableChain.flatMap((step) => [step.fromDate, step.toDate]),
        ];
        for (const step of [...movableChain].reverse()) {
          scheduleEntries.set(step.toDate, step.entry);
          scheduleEntries.delete(step.fromDate);
        }
        const resolvedNonCooking =
          normalizedNonCooking.value ??
          (body.sourceDisposition === 'order_in' ? { kind: 'order_in', customLabel: null } : null);
        if (resolvedNonCooking || source.status === 3) {
          const nextNonCooking = resolvedNonCooking ?? planNonCooking(source.plan);
          const sourceMealDishes =
            source.plan?.kind === 'meal' && Array.isArray((source.plan as any).dishes)
              ? ((source.plan as any).dishes as Array<Record<string, any>>)
              : [];
          const preservedPlan: SupperPlanDto =
            sourceMealDishes.length > 0
              ? ({
                  kind: 'meal',
                  dishes: sourceMealDishes.map((d) => ({ ...d })),
                } as SupperPlanDto)
              : deriveSupperPlan({ recipe: sourceRecipe, status: 0 });
          scheduleEntries.set(sourceDate, {
            ...source,
            plan: deriveSupperPlan({ recipe: null, status: 3, nonCooking: nextNonCooking }),
            status: 3,
          });
          scheduleEntries.set(actualLandingDate, {
            plan: preservedPlan,
            status: 0,
          });
        } else {
          scheduleEntries.delete(sourceDate);
          scheduleEntries.set(actualLandingDate, source);
        }
        const offsets = [
          ...new Set(
            changedDates.map((date) =>
              Math.floor(
                (Date.parse(date + 'T00:00:00Z') - Date.parse(reference + 'T00:00:00Z')) / 604800000
              )
            )
          ),
        ].sort((a, b) => a - b);
        const refreshComplete = servingMock.calendarChanged(changedDates, reference);
        scheduleRevision++;
        if (recoveryOptions.schedulePostCommitFailure?.('move')) await route.abort('failed');
        else
          await fulfill(route, {
            json: {
              data: builders.tomorrowMoveResult(
                sourceDate,
                actualLandingDate,
                offsets.map((offset) => addDays(reference, offset * 7)),
                refreshComplete
              ),
            },
          });
        for (const offset of offsets) {
          await emitSchedule(offset, reference);
          await page.evaluate(
            ({ weekOffset, weekStartDate }) => {
              (window as any).__sseSource?.dispatchEvent(
                new MessageEvent('fill_the_gap_invalidated', {
                  data: JSON.stringify({
                    type: 'fill_the_gap_invalidated',
                    weekOffset,
                    weekStartDate,
                  }),
                })
              );
            },
            { weekOffset: offset, weekStartDate: addDays(reference, offset * 7) }
          );
        }
        return;
      }
      if (body.intent === 'defer') {
        const normalizedNonCooking = normalizeSourceNonCooking(body.sourceNonCooking);
        const validCookedDisposition =
          body.cookedDisposition == null ||
          body.cookedDisposition === 'reset' ||
          body.cookedDisposition === 'preserve';
        const targetOffset = body.targetWeekOffset ?? 1;
        const destinationTime = Date.parse(`${reference}T00:00:00Z`) + targetOffset * 7 * 86400000;
        const validTarget =
          Number.isInteger(targetOffset) &&
          targetOffset >= -2147483648 &&
          targetOffset <= 2147483647 &&
          Number.isFinite(destinationTime) &&
          destinationTime >= Date.parse('0001-01-01T00:00:00Z') &&
          destinationTime <= Date.parse('9999-12-31T00:00:00Z');
        let deferSourceDate: string | null = null;
        if (body.sourceDate != null) {
          if (typeof body.sourceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.sourceDate))
            deferSourceDate = body.sourceDate;
        } else if (
          Number.isInteger(body.weekOffset) &&
          Number.isInteger(body.fromIndex) &&
          body.fromIndex >= 0 &&
          body.fromIndex <= 6
        ) {
          deferSourceDate = addDays(reference, body.weekOffset * 7 + body.fromIndex);
        }
        if (
          body.sourceDisposition != null ||
          !validCookedDisposition ||
          !normalizedNonCooking.ok ||
          !validTarget ||
          !deferSourceDate
        )
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              message: !normalizedNonCooking.ok
                ? 'Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.'
                : 'Invalid defer request.',
            },
          });
        const source = scheduleEntries.get(deferSourceDate);
        if (isActiveHostingDate(deferSourceDate))
          return fulfill(route, {
            status: 409,
            json: { message: 'Hosting occasions cannot be deferred.' },
          });
        const sourceRecipe = dayRecipe(source);
        if (!source || !sourceRecipe || sourceRecipe.id !== body.recipeId)
          return fulfill(route, { status: 404, json: { message: 'Scheduled recipe not found.' } });
        if (source.status === 4)
          return fulfill(route, {
            status: 409,
            json: { message: 'Meals awaiting consensus cannot be deferred.' },
          });
        const start = toDateStr(new Date(destinationTime));
        let destination = start;
        while (scheduleEntries.has(destination) || isActiveHostingDate(destination))
          destination = addDays(destination, 1);
        const wasCooked = source.status === 2;
        const sourceDishes: Array<{ role: string; recipe: any; preparation?: any }> =
          source.plan?.kind === 'meal' &&
          Array.isArray((source.plan as any).dishes) &&
          (source.plan as any).dishes.length > 0
            ? (source.plan as any).dishes
            : [{ role: 'main', recipe: sourceRecipe, preparation: null }];
        const hasAnyPrepared = wasCooked || sourceDishes.some((dish) => dish.preparation != null);
        const preservePrepared = hasAnyPrepared && body.cookedDisposition === 'preserve';
        const preserveCooked = wasCooked && preservePrepared;
        const extraDishCount = Math.max(0, sourceDishes.length - 1);
        const deferMealName =
          extraDishCount === 0
            ? (sourceRecipe.name ?? 'meal')
            : extraDishCount === 1
              ? `${sourceRecipe.name ?? 'meal'} + 1 dish`
              : `${sourceRecipe.name ?? 'meal'} + ${extraDishCount} dishes`;
        const destinationEntry: MockScheduleEntry = {
          plan: {
            kind: 'meal',
            dishes: sourceDishes.map((dish) => ({
              ...dish,
              preparation: preservePrepared ? (dish.preparation ?? null) : null,
            })),
          } as SupperPlanDto,
          status: preserveCooked ? 2 : 0,
          ...(preserveCooked && source.preparation ? { preparation: source.preparation } : {}),
        };
        if (normalizedNonCooking.value || source.status === 3) {
          const nextNonCooking = normalizedNonCooking.value ?? planNonCooking(source.plan);
          scheduleEntries.set(deferSourceDate, {
            ...source,
            plan: deriveSupperPlan({ recipe: null, status: 3, nonCooking: nextNonCooking }),
            status: 3,
            preparation: undefined,
          });
        } else {
          scheduleEntries.delete(deferSourceDate);
          if (entryIds.has(source)) entryIds.set(destinationEntry, entryIds.get(source)!);
        }
        scheduleEntries.set(destination, destinationEntry);
        scheduleRevision++;
        const refreshComplete = servingMock.calendarChanged(
          [deferSourceDate, destination],
          reference
        );
        const sourceOffset = Math.floor(
          (Date.parse(`${deferSourceDate}T00:00:00Z`) - Date.parse(`${reference}T00:00:00Z`)) /
            (7 * 86400000)
        );
        const destinationOffset = Math.floor(
          (Date.parse(`${destination}T00:00:00Z`) - Date.parse(`${reference}T00:00:00Z`)) /
            (7 * 86400000)
        );
        const affectedOffsets = [...new Set([sourceOffset, destinationOffset])];
        const affectedWeekStartDates = affectedOffsets.map((offset) =>
          addDays(reference, offset * 7)
        );
        if (
          recoveryOptions.schedulePostCommitFailure?.('defer') ||
          recoveryOptions.schedulePostCommitFailure?.('move')
        )
          await route.abort('failed');
        else
          await fulfill(route, {
            json: {
              data: {
                message: `${destinationOffset > targetOffset ? 'Next week is full. ' : ''}Moved ${deferMealName} to ${destination}.`,
                moved: true,
                sourceDate: deferSourceDate,
                destinationDate: destination,
                scheduledWeekOffset: destinationOffset,
                affectedWeekStartDates,
                refreshComplete,
              },
            },
          });
        for (const offset of affectedOffsets) await emitSchedule(offset, reference);
        return;
      }
      const intent = body.intent ?? 'swap';
      if (intent !== 'swap' && intent !== 'tomorrow' && intent !== 'defer')
        return fulfill(route, {
          status: 400,
          json: { status: 400, message: "Intent must be 'swap', 'tomorrow', or 'defer'." },
        });
      if (
        body.sourceDisposition != null ||
        body.sourceNonCooking != null ||
        body.cookedDisposition != null
      )
        return fulfill(route, {
          status: 400,
          json: { status: 400, message: 'Invalid move disposition for this intent.' },
        });
      const targetOffset = body.targetWeekOffset ?? body.weekOffset;
      if (
        targetOffset !== body.weekOffset ||
        !Number.isInteger(body.toIndex) ||
        body.toIndex < 0 ||
        body.toIndex > 6 ||
        (body.fromIndex != null &&
          (!Number.isInteger(body.fromIndex) || body.fromIndex < 0 || body.fromIndex > 6))
      )
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            message: 'Same-week swap requires valid in-week indices and no cross-week target.',
          },
        });
      const monday = addDays(reference, body.weekOffset * 7);
      let sourceDate = body.fromIndex == null ? undefined : addDays(monday, body.fromIndex);
      if (!sourceDate || !scheduleEntries.has(sourceDate))
        sourceDate = [...scheduleEntries].find(
          ([date, entry]) =>
            dayRecipe(entry)?.id === body.recipeId && date >= monday && date <= addDays(monday, 6)
        )?.[0];
      const source = sourceDate ? scheduleEntries.get(sourceDate) : undefined;
      const destination = addDays(monday, body.toIndex);
      if ((sourceDate && isActiveHostingDate(sourceDate)) || isActiveHostingDate(destination)) {
        return fulfill(route, {
          status: 409,
          json: { message: 'Hosting occasions cannot be moved or displaced by swap.' },
        });
      }
      const changedDates: string[] = [];
      if (sourceDate && source && dayRecipe(source)?.id === body.recipeId) {
        const occupied = scheduleEntries.get(destination);
        if (occupied) {
          removalToken(sourceDate, source);
          removalToken(destination, occupied);
          const sourceId = entryIds.get(source)!;
          entryIds.set(source, entryIds.get(occupied)!);
          entryIds.set(occupied, sourceId);
          scheduleEntries.set(sourceDate, occupied);
        } else {
          scheduleEntries.delete(sourceDate);
        }
        scheduleEntries.set(destination, source);
        changedDates.push(sourceDate, destination);
        servingMock.calendarChanged(changedDates, reference);
      }
      scheduleRevision++;
      await fulfill(route, { json: { data: { message: 'Recipe moved' } } });
      await emitSchedule(body.weekOffset, reference);
    });

    await page.route('**/api/schedule/fill-the-gap**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (!readReference(new URL(route.request().url())))
        return fulfill(route, {
          status: 400,
          json: { message: 'Invalid referenceWeekStartDate.' },
        });
      const url = new URL(route.request().url());
      const schedule = makeSchedule(
        Number(url.searchParams.get('weekOffset') ?? 0),
        readReference(url)!
      );
      const assigned = new Set(
        schedule.days.flatMap((day) => dayAllRecipes(day).flatMap((r) => (r.id ? [r.id] : [])))
      );
      const likes = new Map<string, number>();
      for (const vote of liveVotes.values())
        if (vote.vote === 1) likes.set(vote.recipeId, (likes.get(vote.recipeId) ?? 0) + 1);
      const current = scheduleCalendar.currentWeekStartDate;
      const cutoff = new Date(Date.parse(current) - 28 * 86400000).toISOString().slice(0, 10);
      const historical = [...history.values()]
        .filter(
          (row) =>
            !row.selected &&
            row.week >= cutoff &&
            row.week < current &&
            row.week !== activeRoundWeek
        )
        .map((row) => row.recipeId);
      const ids = [
        ...new Set(
          [...likes.keys()]
            .sort((a, b) => likes.get(b)! - likes.get(a)! || a.localeCompare(b))
            .concat(historical.sort())
        ),
      ]
        .filter((id) => !assigned.has(id))
        .slice(0, 5);
      await fulfill(route, {
        json: {
          data: ids.map((id) => ({
            id,
            name: REALISTIC_RECIPES[id]?.name ?? 'Mock Recipe',
            image: `/api/recipes/${id}/hero`,
            voteCount: likes.get(id) ?? null,
          })),
        },
      });
    });

    await page.route('**/api/schedule/day/*/remove**', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      const url = new URL(route.request().url());
      const date = url.pathname.split('/')[4] ?? '';
      if (url.searchParams.has('expectedPlanToken')) {
        const expected = url.searchParams.get('expectedPlanToken')!;
        if (!/^v1\.[A-Za-z0-9_-]{43}$/.test(expected))
          return fulfill(route, { status: 400, json: { message: 'Invalid expectedPlanToken.' } });
        const entry = scheduleEntries.get(date);
        if (!entry || removalToken(date, entry) !== expected)
          return fulfill(route, {
            status: 409,
            json: { message: 'That supper plan changed. Refresh it before removing it.' },
          });
      }
      if (scheduleEntries.get(date)?.plan?.kind === 'hosting') {
        return fulfill(route, {
          status: 409,
          json: { message: 'Hosting occasions cannot be removed from the day slot directly.' },
        });
      }
      const removed = scheduleEntries.delete(date);
      if (removed) {
        scheduleRevision++;
        servingMock.calendarChanged(
          [date],
          scheduleCalendar.referenceWeekStartDate,
          true,
          recoveryOptions.schedulePostCommitFailure?.('remove')
        );
      }
      if (removed && recoveryOptions.scheduleRemovalReplyLost?.()) await route.abort('failed');
      else await fulfill(route, { status: 204 });
      if (removed)
        await emitSchedule(
          Math.floor(
            (Date.parse(date) - Date.parse(scheduleCalendar.referenceWeekStartDate)) /
              (7 * 86400000)
          ),
          scheduleCalendar.referenceWeekStartDate
        );
    });

    const knownMockRecipeIds = new Set<string>(
      Object.entries(MOCK_IDS)
        .filter(([key]) => key.startsWith('RECIPE_') && key !== 'RECIPE_IN_TRASH')
        .map(([, value]) => value)
    );
    const isKnownRecipe = (recipeId: string): boolean => {
      const updated = recipeUpdates.get(recipeId);
      if (updated?.deletedAt) return false;
      if (updated) return true;
      if (browseRecipes.some((r) => r.id === recipeId && !r.deletedAt)) return true;
      if (REALISTIC_RECIPES[recipeId]) return true;
      return knownMockRecipeIds.has(recipeId);
    };

    await page.route('**/api/schedule/day/*/dishes/*', async (route) => {
      const method = route.request().method();
      if (method !== 'PUT' && method !== 'DELETE') return route.fallback();
      const url = new URL(route.request().url());
      const segments = url.pathname.split('/');
      if (segments.length !== 7 || !segments[4] || !segments[6]) return route.fallback();
      const date = segments[4] ?? '';
      const recipeId = segments[6] ?? '';
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const validDate = (value: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsed = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(parsed.getTime()) && toDateStr(parsed) === value;
      };
      if (!validDate(date) || !uuidPattern.test(recipeId)) {
        return fulfill(route, {
          status: 400,
          json: { message: 'Invalid date or recipeId.' },
        });
      }
      const body =
        method === 'PUT'
          ? (route.request().postDataJSON() as {
              occurrenceId?: unknown;
              headline?: unknown;
            } | null)
          : null;
      const occurrenceId =
        method === 'PUT' ? body?.occurrenceId : url.searchParams.get('occurrenceId');
      if (
        typeof occurrenceId !== 'string' ||
        !uuidPattern.test(occurrenceId) ||
        (method === 'PUT' &&
          body?.headline !== undefined &&
          body?.headline !== null &&
          typeof body?.headline !== 'boolean')
      ) {
        return fulfill(route, {
          status: 400,
          json: { message: 'Invalid occurrenceId or request body.' },
        });
      }

      if (method === 'PUT' && !isKnownRecipe(recipeId)) {
        return fulfill(route, {
          status: 404,
          json: { message: 'Recipe not found.' },
        });
      }

      const entry = scheduleEntries.get(date);
      const isHostingEntry = entry?.plan?.kind === 'hosting';
      const hostingPlan = isHostingEntry ? (entry!.plan as HostingPlanDto) : null;
      const hostingOccasion =
        isHostingEntry && hostingPlan?.occasionId
          ? hostingOccasions.get(String(hostingPlan.occasionId))
          : undefined;
      const existingDishes: SupperDishDto[] | null =
        entry?.plan?.kind === 'meal' &&
        'dishes' in entry.plan &&
        Array.isArray((entry.plan as MealPlan).dishes)
          ? ((entry.plan as MealPlan).dishes ?? [])
          : isHostingEntry && hostingPlan?.status === 'chosen' && Array.isArray(hostingPlan.dishes)
            ? (hostingPlan.dishes as SupperDishDto[])
            : null;
      const fullyPrepared =
        Boolean(entry?.preparation) ||
        entry?.status === 2 ||
        (existingDishes !== null &&
          existingDishes.length > 0 &&
          existingDishes.every((dish: any) => Boolean(dish.preparation)));

      if (
        date < scheduleCalendar.today ||
        !entry ||
        !existingDishes ||
        existingDishes.length === 0 ||
        entry.status === 3 ||
        entry.status === 4 ||
        fullyPrepared ||
        entryOccurrenceId(entry) !== occurrenceId
      ) {
        return fulfill(route, {
          status: 409,
          json: { message: 'That supper cannot be updated.' },
        });
      }

      const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const buildDayDto = (targetDate: string, targetEntry: MockScheduleEntry) => ({
        day: weekdayNames[new Date(`${targetDate}T00:00:00Z`).getUTCDay()] ?? 'Mon',
        date: targetDate,
        plan: targetEntry.plan,
        status: targetEntry.status,
        occurrenceId: entryOccurrenceId(targetEntry),
        preparation: targetEntry.preparation ?? null,
        removalToken: removalToken(targetDate, targetEntry),
      });

      let mutated = false;
      if (method === 'PUT') {
        const promoteToHeadline = body?.headline === true;
        if (isHostingEntry && promoteToHeadline) {
          return fulfill(route, {
            status: 409,
            json: {
              message:
                'Cannot replace or promote the Chosen hosting headline here. Use Change dish instead.',
            },
          });
        }
        const existingIndex = existingDishes.findIndex((dish) => dish.recipe?.id === recipeId);
        if (existingIndex >= 0) {
          if (!isHostingEntry && promoteToHeadline && existingIndex !== 0) {
            const target = existingDishes[existingIndex]!;
            const remaining = existingDishes.filter((_, i) => i !== existingIndex);
            entry.plan = {
              kind: 'meal',
              dishes: [target, ...sortMockDishesByCourse(remaining)],
            } as MealPlan;
            mutated = true;
          }
        } else {
          const fullRecipe = builders.recipe({
            id: recipeId,
            ...recipeUpdates.get(recipeId),
          });
          const scheduleRecipe = builders.scheduleRecipe({
            id: recipeId,
            name: fullRecipe.name ?? 'Planned recipe',
            image: fullRecipe.imageUrl ?? `/api/recipes/${recipeId}/hero`,
            description: fullRecipe.description ?? null,
            ingredients: fullRecipe.ingredients ?? [],
            totalTime: fullRecipe.totalTime ?? null,
          });
          const role = deriveMockDishRole(fullRecipe.mealTypes);
          const newDish: SupperDishDto = { role, recipe: scheduleRecipe, preparation: null };
          const currentHeadline = existingDishes[0]!;
          const promoteAuto =
            !isHostingEntry &&
            (promoteToHeadline || (currentHeadline.role !== 'main' && role === 'main'));
          const nextDishes = promoteAuto
            ? [newDish, ...sortMockDishesByCourse(existingDishes)]
            : [currentHeadline, ...sortMockDishesByCourse([...existingDishes.slice(1), newDish])];
          if (isHostingEntry) {
            if (hostingOccasion) {
              hostingOccasion.dishes = nextDishes;
              hostingOccasion.version++;
              entry.plan = buildHostingPlan(hostingOccasion) as unknown as SupperPlanDto;
            } else {
              entry.plan = {
                ...hostingPlan!,
                dishes: nextDishes,
              } as unknown as SupperPlanDto;
            }
          } else {
            entry.plan = {
              kind: 'meal',
              dishes: nextDishes,
            } as MealPlan;
          }
          mutated = true;
        }
      } else {
        const existingIndex = existingDishes.findIndex((dish) => dish.recipe?.id === recipeId);
        if (existingIndex < 0) {
          return fulfill(route, {
            status: 404,
            json: { message: 'Dish not found on this supper.' },
          });
        }
        if (isHostingEntry && existingIndex === 0) {
          return fulfill(route, {
            status: 409,
            json: {
              message:
                'Cannot remove the Chosen hosting headline dish. Use Change dish or cancel hosting instead.',
            },
          });
        }
        if (existingDishes.length <= 1) {
          return fulfill(route, {
            status: 409,
            json: { message: 'Cannot remove the last dish of a supper.' },
          });
        }
        const remaining = existingDishes.filter((_, i) => i !== existingIndex);
        if (existingIndex > 0) {
          const nextDishes = [remaining[0]!, ...sortMockDishesByCourse(remaining.slice(1))];
          if (isHostingEntry) {
            if (hostingOccasion) {
              hostingOccasion.dishes = nextDishes;
              hostingOccasion.version++;
              entry.plan = buildHostingPlan(hostingOccasion) as unknown as SupperPlanDto;
            } else {
              entry.plan = {
                ...hostingPlan!,
                dishes: nextDishes,
              } as unknown as SupperPlanDto;
            }
          } else {
            entry.plan = {
              kind: 'meal',
              dishes: nextDishes,
            } as MealPlan;
          }
        } else {
          const nextMainIndex = remaining.findIndex((dish) => dish.role === 'main');
          if (nextMainIndex >= 0) {
            const headline = remaining[nextMainIndex]!;
            const rest = remaining.filter((_, i) => i !== nextMainIndex);
            entry.plan = {
              kind: 'meal',
              dishes: [headline, ...sortMockDishesByCourse(rest)],
            } as MealPlan;
          } else {
            entry.plan = {
              kind: 'meal',
              dishes: sortMockDishesByCourse(remaining),
            } as MealPlan;
          }
        }
        mutated = true;
      }

      if (mutated) {
        scheduleRevision++;
        servingMock.calendarChanged([date], scheduleCalendar.referenceWeekStartDate);
      }

      await fulfill(route, {
        status: 200,
        json: { data: buildDayDto(date, entry) },
      });

      if (mutated) {
        await emitSchedule(
          Math.floor(
            (Date.parse(date) - Date.parse(scheduleCalendar.referenceWeekStartDate)) /
              (7 * 86400000)
          ),
          scheduleCalendar.referenceWeekStartDate
        );
      }
    });

    await page.route('**/api/schedule/day/*/prepare', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const date = new URL(route.request().url()).pathname.split('/')[4] ?? '';
      const body = route.request().postDataJSON();
      if (
        !body?.recipeId ||
        !body.expectedOccurrenceId ||
        !/^v1\./.test(body.expectedPlanToken ?? '') ||
        !/^[A-F0-9]{64}$/.test(body.expectedServingVersion ?? '')
      )
        return fulfill(route, {
          status: 400,
          json: { message: 'Capture the saved supper and displayed quantities.' },
        });
      const entry = scheduleEntries.get(date);
      const snapshot = makeSchedule(
        0,
        addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7))
      ).days.find((day) => day.date === date);
      const conflict = () =>
        fulfill(route, {
          status: 409,
          json: { message: 'This supper or its quantities changed.' },
        });
      const dishes =
        entry?.plan?.kind === 'meal' || entry?.plan?.kind === 'hosting'
          ? ((entry.plan as { dishes?: SupperDishDto[] | null }).dishes ?? [])
          : [];
      const targetDish = dishes.find((d) => d.recipe?.id === body.recipeId);
      if (!entry || !targetDish || snapshot?.occurrenceId !== body.expectedOccurrenceId)
        return conflict();
      const existingDishPrep =
        targetDish.preparation ??
        (entry.preparation
          ? {
              preparedOn: entry.preparation.preparedOn,
              preparedAtUtc: entry.preparation.preparedAtUtc,
            }
          : null);
      const alreadyPrepared = !!existingDishPrep;
      if (existingDishPrep) {
        if (
          dishes.length <= 1 &&
          entry.preparation &&
          entry.preparation.servingVersion !== body.expectedServingVersion
        )
          return conflict();
      } else {
        const displayed = servingMock.preparationContext(date, body.recipeId);
        if (
          ![0, 1].includes(entry.status) ||
          displayed.preparationServingVersion !== body.expectedServingVersion
        )
          return conflict();
        targetDish.preparation = {
          preparedOn: scheduleCalendar.today as any,
          preparedAtUtc: scheduleCalendar.capturedAtUtc as any,
        };
        if (entry.plan?.kind === 'hosting') {
          const occId = String((entry.plan as any).occasionId ?? '');
          const hostOcc = hostingOccasions.get(occId);
          const occDish = hostOcc?.dishes.find((d) => d.recipe?.id === body.recipeId);
          if (occDish) {
            occDish.preparation = { ...targetDish.preparation };
          }
        }
        if (dishes.every((d) => !!d.preparation)) {
          entry.preparation = {
            preparedOn: scheduleCalendar.today,
            preparedAtUtc: scheduleCalendar.capturedAtUtc,
            servings: displayed.targetServings,
            originalServings: displayed.baseServings,
            portionContext: displayed.targetServings == null ? 'original' : 'dated',
            planToken: body.expectedPlanToken,
            servingVersion: body.expectedServingVersion,
          };
          entry.status = 2;
        }
        scheduleRevision++;
      }
      const lostReply = recoveryOptions.schedulePreparationReplyLost?.() ?? false;
      await fulfill(route, {
        ...(lostReply ? { status: 504 } : {}),
        json: {
          data: {
            occurrenceId: body.expectedOccurrenceId,
            recipeId: body.recipeId,
            supperDate: date,
            dishPreparation: targetDish.preparation ?? existingDishPrep,
            alreadyPrepared,
            preparation: entry.preparation ?? null,
          },
        },
      });
      if (alreadyPrepared || recoveryOptions.schedulePostCommitFailure?.('prepare')) return;
      await emitSchedule(
        Math.floor(
          (Date.parse(date) - Date.parse(scheduleCalendar.referenceWeekStartDate)) / 604800000
        ),
        scheduleCalendar.referenceWeekStartDate
      );
    });

    await page.route(
      (url) => /^\/api\/schedule\/day\/[^/]+\/validate$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const date = new URL(route.request().url()).pathname.split('/')[4] ?? '';
        const body = route.request().postDataJSON();
        const previous = scheduleEntries.get(date);
        const previousRecipe = dayRecipe(previous);
        if (previous?.plan?.kind === 'hosting') {
          const hostingPlan = previous.plan as HostingPlanDto;
          if (
            body.status === 3 ||
            body.replaceRecipe === true ||
            body.nonCooking ||
            hostingPlan.status !== 'chosen'
          ) {
            return fulfill(route, {
              status: 409,
              json: {
                status: 409,
                message: 'Hosting occasions cannot be replaced by non-cooking plans.',
              },
            });
          }
        }
        if (body.replaceRecipe === true) {
          const kind = body.nonCooking?.kind;
          const raw = body.nonCooking?.customLabel;
          const trimmed = typeof raw === 'string' ? raw.trim() : null;
          if (
            body.status !== 3 ||
            (kind !== 'order_in' && kind !== 'eating_out' && kind !== 'custom') ||
            (raw != null && typeof raw !== 'string') ||
            (kind === 'custom' && !trimmed) ||
            (trimmed && [...trimmed].length > 80)
          )
            return fulfill(route, {
              status: 400,
              json: {
                status: 400,
                message: 'Replacing a recipe requires status 3 and a valid non-cooking plan.',
              },
            });
          if (previous && (previous.preparation || previous.status === 2 || previous.status === 4))
            return fulfill(route, { status: 409, json: { status: 409, message: 'Day occupied' } });
        } else if (body.nonCooking && previous && (previousRecipe || previous.status !== 3))
          return fulfill(route, { status: 409, json: { status: 409, message: 'Day occupied' } });
        const viewedId = body.recipeId ?? previousRecipe?.id;
        if (body.status === 2) {
          const knownRecipe = Object.entries(MOCK_IDS).some(
            ([key, id]) => key.startsWith('RECIPE_') && id === viewedId
          );
          if (!knownRecipe)
            return fulfill(route, { status: 404, json: { message: 'Recipe not found' } });
        }
        const mealMarkedCooked = body.status === 2 && previousRecipe?.id === viewedId;
        if (mealMarkedCooked && previous?.preparation)
          return fulfill(route, {
            json: { data: { message: 'Cooking status updated', mealMarkedCooked: true } },
          });
        if (body.status !== 2 || mealMarkedCooked) {
          const replacingWithNonCooking = body.replaceRecipe === true && body.nonCooking;
          const normalizedNonCooking = body.nonCooking
            ? {
                kind: body.nonCooking.kind,
                customLabel:
                  typeof body.nonCooking.customLabel === 'string'
                    ? body.nonCooking.customLabel.trim() || null
                    : null,
              }
            : null;
          const nextRecipe = replacingWithNonCooking ? null : previousRecipe;
          const nextNonCooking =
            body.status === 3 && (replacingWithNonCooking || !previousRecipe)
              ? (normalizedNonCooking ??
                planNonCooking(previous?.plan) ?? { kind: 'order_in', customLabel: null })
              : null;
          const entry: MockScheduleEntry = {
            ...(previous?.preparation && !replacingWithNonCooking
              ? { preparation: previous.preparation }
              : {}),
            plan:
              !replacingWithNonCooking &&
              (previous?.plan?.kind === 'meal' || previous?.plan?.kind === 'hosting')
                ? previous.plan
                : deriveSupperPlan({
                    recipe: nextRecipe,
                    status: body.status,
                    nonCooking: nextNonCooking,
                  }),
            status: body.status,
          };
          if (previous && entryIds.has(previous)) entryIds.set(entry, entryIds.get(previous)!);
          scheduleEntries.set(date, entry);
          scheduleRevision++;
          servingMock.calendarChanged([date], scheduleCalendar.referenceWeekStartDate);
        }
        await fulfill(route, {
          json: { data: { message: 'Cooking status updated', mealMarkedCooked } },
        });
        const entry = scheduleEntries.get(date);
        if (body.status !== 2 || mealMarkedCooked)
          await page.evaluate(
            (payload) => {
              const source = (window as any).__sseSource as EventSource | undefined;
              source?.dispatchEvent(
                new MessageEvent('slot_updated', { data: JSON.stringify(payload) })
              );
            },
            {
              date,
              plan:
                entry?.plan ??
                deriveSupperPlan({
                  recipe: null,
                  status: body.status,
                  nonCooking: null,
                }),
              status: body.status,
              occurrenceId:
                makeSchedule(
                  0,
                  addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7))
                ).days.find((day) => day.date === date)?.occurrenceId ?? null,
              preparation: entry?.preparation ?? null,
              revision: scheduleRevision,
            }
          );
        await emitSession();
      }
    );

    await page.route('**/api/schedule/*/smart-defaults**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const url = new URL(route.request().url());
      const reference = readReference(url);
      if (!reference)
        return fulfill(route, {
          status: 400,
          json: { message: 'Invalid referenceWeekStartDate.' },
        });
      const offset = Number(url.pathname.split('/')[3]);
      await fulfill(route, { json: { data: readSmartDefaults(offset, reference) } });
    });

    // Recipe-derived checks share processing/publication order within this mock host.
    let groceryWrites = Promise.resolve();
    const processGroceryWrite = (operation: () => Promise<void>) => {
      const next = groceryWrites.then(operation);
      groceryWrites = next.catch(() => {});
      return next;
    };
    const groceryWeek = (route: Route) =>
      addDays(
        new URL(route.request().url()).searchParams.has('referenceWeekStartDate')
          ? readReference(new URL(route.request().url()))!
          : scheduleCalendar.currentWeekStartDate,
        Number(new URL(route.request().url()).pathname.split('/')[3]) * 7
      );
    const emitGroceryChecks = async (route: Route) => {
      const captured = groceryRows.snapshot(groceryWeek(route));
      await page.evaluate(
        (payload) =>
          (window as any).__sseSource?.dispatchEvent(
            new MessageEvent('grocery_updated', { data: JSON.stringify(payload) })
          ),
        {
          type: 'grocery_updated',
          weekOffset: Number(new URL(route.request().url()).pathname.split('/')[3]),
          ...captured,
        }
      );
    };
    for (const kind of ['item', 'bulk'] as const) {
      const suffix = kind === 'item' ? '/item' : '';
      await page.route(`**/api/schedule/*/grocery${suffix}**`, async (route) => {
        if (
          route.request().method() !== 'PATCH' ||
          !new RegExp(`^/api/schedule/[^/]+/grocery${suffix}$`).test(
            new URL(route.request().url()).pathname
          )
        )
          return route.fallback();
        if (!readReference(new URL(route.request().url())))
          return fulfill(route, { status: 400, json: { message: 'Invalid reference Monday.' } });
        await processGroceryWrite(async () => {
          const body = route.request().postDataJSON();
          const week = groceryWeek(route);
          const result = groceryRows.mutate(week, kind, body);
          const committed = result.status === 200 && !groceryRows.replayed;
          if (committed) scheduleRevision++;
          await fulfill(route, result);
          if (committed) await emitGroceryChecks(route);
        });
      });
    }

    // Stateful everyday grocery extras. These handlers intentionally preserve distinct
    // same-name occurrences and expose writes through subsequent schedule reads.
    await page.route(
      (url) => url.pathname === '/api/grocery-extras/suggestions',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        const query =
          new URL(route.request().url()).searchParams.get('query')?.trim().toLowerCase() ?? '';
        if (query.length < 2)
          return fulfill(route, { status: 400, json: { message: 'Enter two characters.' } });
        const outstanding = new Set(
          [...groceryExtras.values()]
            .filter((x) => !x.removed && !x.checked)
            .map((x) => x.normalizedKey)
        );
        const latestByName = new Map<string, MockExtra>();
        for (const occurrence of groceryExtras.values()) {
          const latest = latestByName.get(occurrence.normalizedKey);
          if (!latest || occurrence.version >= latest.version)
            latestByName.set(occurrence.normalizedKey, occurrence);
        }
        const seen = new Set<string>();
        const names = extraHistory
          .filter((name) => {
            const key = name.trim().toLowerCase().replace(/\s+/g, ' ');
            if (
              seen.has(key) ||
              outstanding.has(key) ||
              latestByName.get(key)?.removed ||
              !key.includes(query)
            )
              return false;
            seen.add(key);
            return true;
          })
          .sort(
            (a, b) =>
              Number(!a.toLowerCase().startsWith(query)) -
              Number(!b.toLowerCase().startsWith(query))
          )
          .slice(0, 3);
        await fulfill(route, { status: 200, json: { names } });
      }
    );
    await page.route('**/api/grocery-extras/*', async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.pathname.endsWith('/suggestions')) return route.fallback();

      const request = route.request();
      const id = decodeURIComponent(requestUrl.pathname.split('/').at(-1) ?? '');
      const current = groceryExtras.get(id);
      if (current?.removed)
        return fulfill(route, { status: 409, json: { message: 'Already removed.', absent: true } });
      if (!current) return fulfill(route, { status: 404, json: { message: 'Not found.' } });
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON() as Record<string, unknown>;
        const fields = ['name', 'checked', 'grocerySection'].filter(
          (field) => body[field] !== undefined
        );
        if (
          fields.length !== 1 ||
          !Number.isInteger(body.expectedVersion) ||
          Number(body.expectedVersion) < 1 ||
          (fields[0] === 'name' &&
            (typeof body.name !== 'string' ||
              !body.name.trim() ||
              body.name.trim().length > 200)) ||
          (fields[0] === 'grocerySection' &&
            ![
              'Produce',
              'Deli',
              'Bakery',
              'Meat',
              'Seafood',
              'Dairy & Eggs',
              'Frozen',
              'Pantry',
              'Beverages',
              'Grocery',
            ].includes(String(body.grocerySection)))
        )
          return fulfill(route, {
            status: 400,
            json: { message: 'Supply one valid current-week change.' },
          });
        if (
          body.weekStartDate !== current.occurrenceWeekStartDate ||
          current.occurrenceWeekStartDate !== scheduleCalendar.currentWeekStartDate ||
          body.expectedVersion !== current.version
        )
          return fulfill(route, {
            status: 409,
            json: { message: 'Changed elsewhere.', absent: false, current },
          });
        const updated = { ...current, version: current.version + 1 };
        if (typeof body.name === 'string') {
          updated.name = body.name.trim();
          updated.normalizedKey = updated.name.toLowerCase().replace(/\s+/g, ' ');
          extraHistory.unshift(updated.name);
        }
        if (typeof body.checked === 'boolean') updated.checked = body.checked;
        if (typeof body.grocerySection === 'string') updated.grocerySection = body.grocerySection;
        groceryExtras.set(id, updated);
        scheduleRevision++;
        await emitExtras();
        return fulfill(route, { status: 200, json: updated });
      }
      if (request.method() === 'DELETE') {
        const url = new URL(request.url());
        const expected = Number(url.searchParams.get('expectedVersion'));
        if (!Number.isInteger(expected) || expected < 1)
          return fulfill(route, {
            status: 400,
            json: { message: 'expectedVersion must be positive.' },
          });
        if (
          url.searchParams.get('weekStartDate') !== current.occurrenceWeekStartDate ||
          current.occurrenceWeekStartDate !== scheduleCalendar.currentWeekStartDate
        )
          return fulfill(route, {
            status: 409,
            json: { message: 'Current occurrence required.', absent: false, current },
          });
        if (expected !== current.version)
          return fulfill(route, { status: 409, json: { message: 'Changed elsewhere.', current } });
        groceryExtras.set(id, { ...current, removed: true, version: current.version + 1 });
        scheduleRevision++;
        await emitExtras();
        return fulfill(route, { status: 204 });
      }
      return route.fallback();
    });
    await page.route('**/api/grocery-extras', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as {
        clientId?: string;
        name?: string;
        weekStartDate?: string;
      };
      const name = body.name?.trim() ?? '';
      if (
        !name ||
        name.length > 200 ||
        !body.clientId ||
        body.weekStartDate !== scheduleCalendar.currentWeekStartDate
      )
        return fulfill(route, {
          status: 400,
          json: { message: 'Current week and name are required.' },
        });
      const replay = body.clientId && extraSubmissions.get(body.clientId);
      if (replay) {
        if (replay.name !== name || replay.week !== body.weekStartDate)
          return fulfill(route, {
            status: 409,
            json: {
              message: 'Client identity belongs to another submission.',
              current: groceryExtras.get(replay.id),
            },
          });
        if (groceryExtras.get(replay.id)?.removed)
          return fulfill(route, {
            status: 409,
            json: { message: 'The extra was removed.', absent: true, current: null },
          });
        return fulfill(route, { status: 200, json: groceryExtras.get(replay.id) });
      }
      const id = body.clientId ?? crypto.randomUUID();
      const extra: MockExtra = {
        id,
        lineageId: id,
        name,
        normalizedKey: name.toLowerCase().replace(/\s+/g, ' '),
        grocerySection: 'Grocery',
        checked: false,
        occurrenceWeekStartDate: body.weekStartDate,
        readOnly: false,
        source: 'extra',
        version: 1,
      };
      groceryExtras.set(id, extra);
      scheduleRevision++;
      if (body.clientId)
        extraSubmissions.set(body.clientId, { id, name, week: body.weekStartDate });
      extraHistory.unshift(name);
      await emitExtras();
      await fulfill(route, { status: 201, json: extra });
    });

    // Exact recovery is separate from the legacy merge mocks. Persist supported mock
    // facts, not live round identities; ordinary reads observe restored membership.
    type SavedRecovery = {
      members: typeof familyMembers;
      portions: ReturnType<typeof servingMock.captureSnapshot>;
      updates: Array<[string, Partial<RecipeDto>]>;
      schedule: Array<[string, MockScheduleEntry]>;
      weeks: Array<[string, number]>;
      interest: Array<
        [string, { recipeId: string; week: string; count: number; selected: boolean }]
      >;
    };
    const recoverySnapshots = new Map<string, SavedRecovery>();
    let recoverySequence = 0;
    let restoredSnapshot: string | undefined;
    const recoveryReply = (route: Route, status: number, body: RecoveryResult) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const recoveryBusy = (route: Route) =>
      recoveryReply(route, 409, {
        state: 'busy',
        message: 'Recovery is coordinating household operations.',
      });

    let recoveryDestinationSequence = 0;
    let recoveryGeneration: string | null = null;
    const fixtureHash = (value: unknown) =>
      createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const recoveryDestination = () =>
      recoveryOptions.recoveryDestination?.() ?? {
        version: 1,
        revision: fixtureHash(['recovery-destination', recoveryDestinationSequence]),
        generation: recoveryGeneration,
        membershipSha256: null,
        overridesSha256: fixtureHash([]),
        historySha256: fixtureHash([]),
        documents: [],
      };
    await page.route('**/api/management/recovery/restore/*/preflight', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (recoveryOptions.demoMode) return refuseDemoManagement(route);
      if (recoveryOptions.busy) return recoveryBusy(route);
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
          requiresExpectedDestinationRevision:
            recoveryOptions.recoveryRequiresExpectedDestinationRevision ?? false,
        }),
      });
    });
    await page.route('**/api/management/recovery/snapshots', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.busy) return recoveryBusy(route);
      const snapshotId =
        MOCK_IDS.RECOVERY_SNAPSHOT.slice(0, -12) + String(++recoverySequence).padStart(12, '0');
      recoverySnapshots.set(
        snapshotId,
        structuredClone({
          members: familyMembers,
          portions: servingMock.captureSnapshot(),
          updates: [...recipeUpdates],
          schedule: [...scheduleEntries],
          weeks: [...weekStatuses],
          interest: [...history],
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
      if (recoveryOptions.demoMode) return refuseDemoManagement(route);
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.busy) return recoveryBusy(route);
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
      if (
        (recoveryOptions.recoveryRequiresExpectedDestinationRevision && expected == null) ||
        (expected != null && expected !== recoveryDestination().revision)
      )
        return recoveryReply(route, 409, {
          state: 'destination-conflict',
          message: 'Restore destination authority changed.',
        });
      const restored = structuredClone(saved);
      familyMembers.splice(0, familyMembers.length, ...restored.members);
      recipeUpdates.clear();
      restored.updates.forEach(([key, value]) => recipeUpdates.set(key, value));
      scheduleEntries.clear();
      restored.schedule.forEach(([key, value]) => scheduleEntries.set(key, value));
      weekStatuses.clear();
      restored.weeks.forEach(([key, value]) => weekStatuses.set(key, value));
      history.clear();
      restored.interest.forEach(([key, value]) => history.set(key, value));
      servingMock.restoreSnapshot(restored.portions);
      liveVotes.clear();
      roundIds.clear();
      closeReceipts.clear();
      requiresIdentity.clear();
      activeRoundId =
        MOCK_IDS.VOTING_ROUND.slice(0, -12) + String(++roundSequence).padStart(12, '0');
      activeRoundWeek = null;
      historyGeneration++;
      const openWeeks = [...weekStatuses.values()].filter((status) => status === 1).length;
      for (const [week, status] of weekStatuses) {
        requiresIdentity.add(week);
        if (status === 1 && openWeeks === 1) {
          activeRoundWeek = week;
          roundIds.set(week, activeRoundId);
        }
      }
      restoredSnapshot = id;
      const generation = randomUUID();
      recoveryGeneration = generation.replaceAll('-', '');
      groceryRows.advanceGeneration(generation);
      recoveryDestinationSequence++;
      return recoveryReply(route, 200, {
        state: 'completed',
        message: 'Exact state restored.',
        snapshotId: id,
      });
    });
    await page.route('**/api/management/recovery/resume', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.busy) return recoveryBusy(route);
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
    if (recoveryOptions.busy) {
      await page.route('**/api/**', async (route) => {
        if (
          ['GET', 'HEAD'].includes(route.request().method()) ||
          new URL(route.request().url()).pathname.startsWith('/api/management/recovery/')
        )
          return route.fallback();
        return fulfill(route, {
          status: 503,
          headers: { 'Retry-After': '5' },
          contentType: 'application/json',
          body: JSON.stringify({
            errorCode: 'RECOVERY_BUSY',
            message: 'Retry after recovery coordination.',
          }),
        });
      });
    }

    // POST /api/management/sync/to-disk
    await page.route('**/api/management/sync/to-disk', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Sync to disk task enqueued.',
          taskId: MOCK_IDS.RECIPE_LASAGNA,
        }),
      });
    });

    // GET /api/management/search-status
    await page.route('**/api/management/search-status', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(searchStatusState),
      });
    });

    // POST /api/management/backfill-search
    await page.route('**/api/management/backfill-search', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      let force = false;
      try {
        const body = route.request().postDataJSON() as { force?: boolean } | null;
        force = Boolean(body?.force);
      } catch {
        force = false;
      }
      const delta = force
        ? searchStatusState.totalReadyRecipes
        : Math.max(0, searchStatusState.totalReadyRecipes - searchStatusState.enrichedRecipes);
      searchStatusState = {
        ...searchStatusState,
        activeIndexingJobs: searchStatusState.activeIndexingJobs + delta,
      };
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Search index backfill triggered in the background.' }),
      });
    });

    // POST /api/recipes/{id}/reindex
    await page.route('**/api/recipes/*/reindex', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const id = route.request().url().split('/api/recipes/')[1]?.split('/')[0];
      const match = browseRecipes.find((r) => r.id === id);
      if (!match) {
        return fulfill(route, {
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Recipe not found.' }),
        });
      }
      if (!match.isReady) {
        return fulfill(route, {
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Recipe is not ready for search indexing.' }),
        });
      }
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Recipe queued for search reindex.', queued: true }),
      });
    });

    // POST /api/management/sync/from-disk
    await page.route('**/api/management/sync/from-disk', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.demoMode) return refuseDemoManagement(route);
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Sync from disk task enqueued.',
          taskId: MOCK_IDS.RECIPE_LASAGNA,
        }),
      });
    });

    // POST /api/management/recipes/export
    await page.route('**/api/management/recipes/export', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Recipe export task enqueued.',
          taskId: MOCK_IDS.RECIPE_LASAGNA,
          exportId: 'recipes-mock-export',
        }),
      });
    });

    // POST /api/management/recipes/import
    await page.route('**/api/management/recipes/import', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.demoMode) return refuseDemoManagement(route);
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Recipe import task enqueued.',
          taskId: MOCK_IDS.RECIPE_LASAGNA,
        }),
      });
    });

    // POST /api/management/demo-capture
    await page.route('**/api/management/demo-capture', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.demoMode) return refuseDemoManagement(route);
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Demo capture task enqueued.',
          taskId: MOCK_IDS.RECIPE_LASAGNA,
        }),
      });
    });

    // POST /api/management/demo-restore
    await page.route('**/api/management/demo-restore', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.demoMode) return refuseDemoManagement(route);
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Demo restore task enqueued.',
          taskId: MOCK_IDS.RECIPE_LASAGNA,
        }),
      });
    });

    // GET /api/management/status
    await page.route('**/api/management/status', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workflowId: MOCK_IDS.RECIPE_LASAGNA,
          workflowType: 'demo-restore',
          status: 0,
          createdAt: FIXED_E2E_TIMESTAMP,
          updatedAt: FIXED_E2E_TIMESTAMP,
          demoSnapshotReady: true,
          demoSnapshotMissing: [],
          demoRestoreSeederHealthy: recoveryOptions.demoMode ?? false,
          demoRestoreSeederErrorCode: recoveryOptions.demoMode ? null : 'DEMO_DISABLED',
          demoRestoreCronValid: true,
          demoSnapshotErrorCode: null,
          demoBaselineId: MOCK_IDS.RECIPE_LASAGNA,
          demoRecoveryState: 'available',
          demoNextRestoreAt: recoveryOptions.demoMode ? FIXED_E2E_TIMESTAMP : null,
          demoLastResetTaskId: MOCK_IDS.RECIPE_LASAGNA,
          demoLastResetStatus: 'Completed',
        }),
      });
    });

    // GET /api/workflows/instances/{instanceId}
    await page.route('**/api/workflows/instances/*', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: MOCK_IDS.RECIPE_LASAGNA,
          workflowId: 'recipe-import',
          status: 'Completed',
          createdAt: FIXED_E2E_TIMESTAMP,
          updatedAt: FIXED_E2E_TIMESTAMP,
          tasks: [],
        }),
      });
    });

    // GET /api/workflows/tasks/{taskId}/diagnostics
    await page.route('**/api/workflows/tasks/*/diagnostics', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            taskId: MOCK_IDS.RECIPE_LASAGNA,
            instanceId: MOCK_IDS.RECIPE_LASAGNA,
            workflowId: 'recipe-import',
            taskName: 'extract-recipe',
            processorName: 'RecipeExtractionProcessor',
            status: 'Failed',
            retryCount: 1,
            errorMessage: 'The extractor returned no steps.',
            stackTrace: 'System.InvalidOperationException: missing steps',
            createdAt: FIXED_E2E_TIMESTAMP,
            updatedAt: FIXED_E2E_TIMESTAMP,
          },
        }),
      });
    });

    // POST /api/workflows/tasks/{taskId}/reset
    await page.route('**/api/workflows/tasks/*/reset', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (recoveryOptions.busy)
        return fulfill(route, {
          status: 503,
          headers: { 'Retry-After': '5' },
          contentType: 'application/json',
          body: JSON.stringify({
            errorCode: 'RECOVERY_BUSY',
            message: 'Retry after recovery coordination.',
          }),
        });
      const taskId = new URL(route.request().url()).pathname.split('/').at(-2)!;
      if (recoveryOptions.demoMode && recoveryOptions.demoManagementTaskIds?.includes(taskId))
        return refuseDemoManagement(route);
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { success: true } }),
      });
    });

    // GET /api/workflows/active
    await page.route('**/api/workflows/active', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    // POST /api/workflows/{workflowId}/trigger
    await page.route('**/api/workflows/*/trigger', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const workflow = new URL(route.request().url()).pathname.split('/').at(-2);
      if (
        recoveryOptions.demoMode &&
        ['demo-capture', 'demo-restore', 'sync-from-disk', 'recipes-import'].includes(workflow!)
      )
        return refuseDemoManagement(route);
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ instanceId: MOCK_IDS.RECIPE_LASAGNA }),
      });
    });

    // GET /api/health
    await page.route('**/api/health', async (route) => {
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'Healthy',
          timestamp: FIXED_E2E_TIMESTAMP,
          checks: {},
          demoMode: recoveryOptions.demoMode ?? false,
          demoModeRawValue: recoveryOptions.demoMode ? 'true' : 'false',
          demoRestoreCronValid: true,
        }),
      });
    });

    // GET /api/stream — SSE endpoint
    //
    // BS-10 NOTE: route.fulfill() closes the HTTP response immediately after the body is sent.
    // This causes native EventSource to reconnect and reapply the snapshot. Default
    // fixtures retain that behavior. Non-reconnect scenarios may opt into one snapshot
    // followed by 204, which tells native EventSource to stop reconnecting. Explicit
    // mutation events still dispatch to the same client object through emitSchedule.
    let connectedSent = false;
    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      if (recoveryOptions.sseMode === 'connected-once' && connectedSent)
        return fulfill(route, { status: 204 });
      connectedSent = true;
      await fulfill(route, {
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body: buildSseBody([
          buildSseFrame('connected', {
            type: 'connected',
            schedule: {
              ...makeSchedule(0, scheduleCalendar.referenceWeekStartDate),
              ...groceryRows.snapshot(scheduleCalendar.referenceWeekStartDate),
            },
            demoGeneration: generation(),
          }),
        ]),
      });
    });

    // Food corrections share the serialized writer and retain every affected week.
    await page.route('**/api/foods/*/category', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      await processGroceryWrite(async () => {
        const foodId = new URL(route.request().url()).pathname.split('/')[3] ?? '';
        const result = groceryRows.reclassifyFood(foodId, route.request().postDataJSON());
        await fulfill(route, {
          status: result.status,
          ...('json' in result ? { json: result.json } : {}),
        });
        for (const captured of result.affected)
          await page.evaluate(
            (payload) =>
              (window as any).__sseSource?.dispatchEvent(
                new MessageEvent('grocery_updated', { data: JSON.stringify(payload) })
              ),
            { type: 'grocery_updated', ...captured }
          );
      });
    });

    // PATCH /api/ingredients/{normalizedKey}/category
    await page.route('**/api/ingredients/*/category', async (route) => {
      if (route.request().method() === 'PATCH') {
        await fulfill(route, { status: 204 });
      } else {
        await route.continue();
      }
    });

    // GET /api/goto and PUT /api/goto
    // Per-test in-memory store for GOTO items

    await page.route('**/api/goto', async (route) => {
      if (route.request().method() === 'GET') {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { items: gotoItems } }),
        });
      } else if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        gotoItems = body.items || [];
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: body }),
        });
      } else {
        await route.fallback();
      }
    });

    // GET /api/goto/active
    await page.route('**/api/goto/active', async (route) => {
      const readyItem = gotoItems.find((i) => i.status === 'ready');
      if (readyItem) {
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: readyItem }),
        });
      } else {
        await fulfill(route, {
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Not found' }),
        });
      }
    });

    // GET /api/settings/{key} and POST /api/settings/{key}
    // Per-test in-memory store (reset each time setupCommonRoutes is called in beforeEach)
    const settingsStore: Record<string, unknown> = {
      // family_goto is now handled via /api/goto
    };
    await page.route('**/api/settings/*', async (route) => {
      const key = new URL(route.request().url()).pathname.split('/').pop()!;
      if (route.request().method() === 'GET') {
        if (settingsStore[key] == null) {
          await fulfill(route, {
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { key, value: null } }),
          });
        } else {
          await fulfill(route, {
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { key, value: settingsStore[key] } }),
          });
        }
      } else if (route.request().method() === 'POST') {
        if (key === 'supper_servings_default')
          return fulfill(route, {
            status: 400,
            json: { message: 'Use PUT /api/schedule/servings.' },
          });
        if (key === 'food_vocabulary_publication')
          return fulfill(route, {
            status: 400,
            json: { message: 'Use the reviewed vocabulary publication owner.' },
          });
        const body = route.request().postDataJSON();
        settingsStore[key] = body.value;
        await fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { key, value: body.value } }),
        });
      } else await route.fallback();
    });

    // GET /api/captures/activity
    await page.route('**/api/captures/activity', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { items: [] } }),
      });
    });

    // GET /api/captures/failures (Task 18)
    await page.route('**/api/captures/failures', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { items: [] } }),
      });
    });

    // GET /api/captures/failures/*/details
    await page.route('**/api/captures/failures/*/details', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const parts = new URL(route.request().url()).pathname.split('/');
      const workflowInstanceId = parts[parts.length - 2] || MOCK_IDS.CAPTURE_FAILURE_URL;
      await fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            workflowInstanceId,
            recipeId: null,
            sourceWorkflowId: 'url-import',
            sourceType: 'url',
            failedStep: 'extract_recipe',
            friendlyReason: "Couldn't read enough recipe details from that web page.",
            errorMessage: 'Upstream extraction timed out',
            stackTrace: 'at ExtractRecipeProcessor.ExecuteAsync()',
            retryCount: 0,
            lastFailedAt: FIXED_E2E_TIMESTAMP,
          },
        }),
      });
    });

    // POST /api/captures/failures/*/retry (Task 18)
    await page.route('**/api/captures/failures/*/retry', async (route) => {
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { queued: true } }),
      });
    });

    // DELETE /api/captures/failures/{id} (Task 18)
    await page.route('**/api/captures/failures/*', async (route) => {
      if (route.request().method() !== 'DELETE') {
        await route.fallback();
        return;
      }
      await fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            cleared: true,
            cleanupCommandId: MOCK_IDS.CLEANUP_COMMAND,
          },
        }),
      });
    });

    // -------------------------------------------------------------------------
    // Hosting Occasions (Slice 1)
    // -------------------------------------------------------------------------
    type MockHostingVote = 'like' | 'pass';
    type MockHostingParticipant = {
      id: string;
      kind: 'household' | 'guest';
      familyMemberId: string | null;
      name: string;
      included: boolean;
      addedBy: string | null;
      active: boolean;
      tokenVersion: number;
      firstOpenedAt: string | null;
      issuedForDate: string | null;
      completedAt: string | null;
      dietaryRestrictions: string | null;
      dietaryRestrictionsFrom: string | null;
      dietaryRestrictionsUpdatedAt: string | null;
    };
    type MockHostingOccasion = {
      id: string;
      supperDate: string;
      status: 'open' | 'chosen' | 'cancelled';
      version: number;
      title: string;
      shortlist: Array<{ recipeId: string; addedAt: string; addedAfterChosen?: boolean }>;
      participants: MockHostingParticipant[];
      votes: Record<string, Record<string, MockHostingVote>>;
      chosenRecipeId: string | null;
      dishes: SupperDishDto[];
      createdAt: string;
    };
    const hostingOccasions = new Map<string, MockHostingOccasion>();
    const hostingGuestTokens = new Map<
      string,
      { occasionId: string; participantId: string; tokenVersion: number }
    >();
    const hostingHandoffGrants = new Map<
      string,
      {
        occasionId: string;
        ownerParticipantId: string;
        targetParticipantId: string;
        targetTokenVersion: number;
        expiresAtMs: number;
      }
    >();
    const plusOneCreationTimes = new Map<string, number[]>();
    const PLUS_ONE_THROTTLE_LIMIT = 12;
    const PLUS_ONE_THROTTLE_WINDOW_MS = 60_000;
    const HANDOFF_GRANT_TTL_MS = 30 * 60_000;
    const hostingMutationOutcomes = new Map<string, unknown>();
    const usedParticipantIds = new Set<string>();
    const hostingUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isValidHostingDate = (value: unknown): value is string => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(parsed.getTime()) && toDateStr(parsed) === value;
    };
    const hostingDisplayTitle = (rawTitle: string) =>
      rawTitle.trim() ? rawTitle.trim() : "We're hosting";
    const formatHostingShortDate = (isoDate: string): string => {
      const d = new Date(`${isoDate}T00:00:00Z`);
      const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      return `${weekdays[d.getUTCDay()]}, ${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
    };
    const buildHostingSupperDish = (recipeId: string): SupperDishDto => {
      const baseBrowse = browseRecipes.find((r) => r.id === recipeId);
      const full = builders.recipe({
        ...(baseBrowse ?? {}),
        id: recipeId,
        ...recipeUpdates.get(recipeId),
      });
      return {
        role: deriveMockDishRole(full.mealTypes),
        recipe: builders.scheduleRecipe({
          id: recipeId,
          name: full.name ?? 'Planned recipe',
          image: full.imageUrl ?? `/api/recipes/${recipeId}/hero`,
          description: full.description ?? null,
          ingredients: full.ingredients ?? [],
          totalTime: full.totalTime ?? null,
        }),
        preparation: null,
      };
    };
    const isLiveHouseholdParticipant = (p: MockHostingParticipant): boolean =>
      p.kind !== 'household' ||
      (p.familyMemberId != null &&
        familyMembers.some((m) => m.id?.toLowerCase() === p.familyMemberId!.toLowerCase()));
    const hostingRelSegments = (urlString: string) => {
      const pathname = new URL(urlString).pathname;
      const idx = pathname.indexOf('/api/hosting');
      const rel = idx >= 0 ? pathname.slice(idx) : pathname;
      return rel.split('/');
    };
    const hostingRequestHeaders = (route: Route): Record<string, string> => {
      const req = route.request() as { headers?: () => Record<string, string> };
      const raw = typeof req.headers === 'function' ? req.headers() : {};
      const normalized: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        normalized[k.toLowerCase()] = v;
      }
      return normalized;
    };
    const isGuestTokenAuthHeader = (headers: Record<string, string>): boolean => {
      const secret = headers['x-hearth-secret'];
      if (secret && (secret.startsWith('t_') || hostingGuestTokens.has(secret))) return true;
      const auth = headers['authorization'];
      if (auth) {
        const bearer = auth.replace(/^Bearer\s+/i, '').trim();
        if (bearer.startsWith('t_') || hostingGuestTokens.has(bearer)) return true;
      }
      return false;
    };
    const hasHouseholdAuth = async (route: Route): Promise<boolean> => {
      const headers = hostingRequestHeaders(route);
      if (isGuestTokenAuthHeader(headers)) return false;
      if (typeof page.context !== 'function') return true;
      const cookies = await page.context().cookies();
      return (
        cookies.some(
          (c) => c.name === 'h_access' && Boolean(c.value) && !c.value.startsWith('t_')
        ) ||
        Boolean(headers['x-hearth-secret']) ||
        Boolean(headers['authorization'])
      );
    };
    const checkHostingDemoGeneration = (route: Route): boolean => {
      if (!recoveryOptions.demoMode) return true;
      const headers = hostingRequestHeaders(route);
      return headers['x-demo-generation'] === generation();
    };
    const rejectUnauthorized = (route: Route) =>
      fulfill(route, {
        status: 401,
        json: {
          status: 401,
          code: 'UNAUTHORIZED',
          message: 'Household authorization required.',
        },
      });
    const rejectStaleDemoGeneration = (route: Route) =>
      fulfill(route, {
        status: 412,
        json: {
          status: 412,
          code: 'DEMO_RESET_REQUIRED',
          message: 'The demo has reset. Refresh before continuing.',
          generation: generation(),
        },
      });
    const resolveHostingRecipe = (recipeId: string) => {
      const baseBrowse = browseRecipes.find((r) => r.id === recipeId);
      const full = builders.recipe({
        ...(baseBrowse ?? {}),
        id: recipeId,
        ...recipeUpdates.get(recipeId),
      });
      const ingredientLines =
        Array.isArray(full.ingredientLines) && full.ingredientLines.length > 0
          ? full.ingredientLines.map((line) => line.description ?? '').filter(Boolean)
          : (full.ingredients ?? []);
      return {
        recipeId,
        title: full.name ?? 'Mock Recipe',
        description: full.description ?? null,
        heroUrl: `/api/recipes/${recipeId}/hero`,
        ingredientLines,
      };
    };
    const liveShortlistOf = (occasion: MockHostingOccasion) =>
      occasion.shortlist.filter((item) => isKnownRecipe(item.recipeId));
    const liveParticipantName = (p: MockHostingParticipant): string => {
      if (p.kind === 'household' && p.familyMemberId) {
        const member = familyMembers.find(
          (m) => m.id?.toLowerCase() === p.familyMemberId!.toLowerCase()
        );
        if (member?.name) return member.name;
      }
      return p.name;
    };
    const hostingParticipantStatus = (
      occasion: MockHostingOccasion,
      p: MockHostingParticipant
    ): 'notYet' | 'opened' | 'voted' => {
      const live = liveShortlistOf(occasion);
      const votingShortlist =
        occasion.status === 'chosen' ? live.filter((item) => !item.addedAfterChosen) : live;
      const participantVotes = occasion.votes[p.id] ?? {};
      if (
        votingShortlist.length > 0 &&
        votingShortlist.every((item) => participantVotes[item.recipeId] != null)
      ) {
        return 'voted';
      }
      if (p.firstOpenedAt != null) return 'opened';
      return 'notYet';
    };
    const buildHostingPlan = (occasion: MockHostingOccasion): HostingPlanDto => {
      const activeIncluded = occasion.participants.filter(
        (p) => p.active && p.included && isLiveHouseholdParticipant(p)
      );
      const headcount = Math.max(1, activeIncluded.length);
      const voterCount = activeIncluded.length;
      const votedCount = activeIncluded.filter(
        (p) => hostingParticipantStatus(occasion, p) === 'voted'
      ).length;
      const live = liveShortlistOf(occasion);
      return {
        kind: 'hosting',
        occasionId: occasion.id as any,
        title: hostingDisplayTitle(occasion.title),
        status: occasion.status === 'chosen' ? 'chosen' : 'open',
        canShare: live.length >= 2,
        votedCount,
        voterCount,
        headcount,
        dishes: occasion.status === 'chosen' ? occasion.dishes.map((d) => ({ ...d })) : null,
      };
    };
    const syncHostingScheduleEntry = (occasion: MockHostingOccasion) => {
      if (occasion.status === 'cancelled') return;
      const existing = scheduleEntries.get(occasion.supperDate);
      const plan = buildHostingPlan(occasion);
      if (existing) {
        existing.plan = plan as unknown as SupperPlanDto;
        existing.status = 0;
      } else {
        scheduleEntries.set(occasion.supperDate, {
          plan: plan as unknown as SupperPlanDto,
          status: 0,
        });
      }
    };
    const buildHostingOverview = (
      occasion: MockHostingOccasion,
      actingMemberId?: string | null
    ): HostingOverviewDto => {
      const live = liveShortlistOf(occasion);
      const activeParticipants = occasion.participants.filter(
        (p) => p.active && isLiveHouseholdParticipant(p)
      );
      const activeIncluded = activeParticipants.filter((p) => p.included);
      const headcount = Math.max(1, activeIncluded.length);
      const shortlist = live.map((item) => {
        const recipe = resolveHostingRecipe(item.recipeId);
        const voteCount = activeIncluded.filter(
          (p) => occasion.votes[p.id]?.[item.recipeId] != null
        ).length;
        return {
          recipeId: item.recipeId as any,
          title: recipe.title,
          description: recipe.description,
          heroUrl: recipe.heroUrl,
          ingredientLines: recipe.ingredientLines,
          voteCount,
        };
      });
      const tally = live
        .map((item, idx) => {
          const recipe = resolveHostingRecipe(item.recipeId);
          let likes = 0;
          let passes = 0;
          for (const p of activeIncluded) {
            const v = occasion.votes[p.id]?.[item.recipeId];
            if (v === 'like') likes++;
            else if (v === 'pass') passes++;
          }
          return {
            idx,
            recipeId: item.recipeId as any,
            title: recipe.title,
            likes,
            passes,
          };
        })
        .sort((a, b) => b.likes - a.likes || a.idx - b.idx)
        .map(({ idx: _idx, ...row }) => row);
      const actingParticipant = actingMemberId
        ? activeIncluded.find(
            (p) =>
              p.kind === 'household' &&
              p.familyMemberId?.toLowerCase() === actingMemberId.toLowerCase()
          )
        : undefined;
      const myVotes: Record<string, MockHostingVote> = {};
      if (actingParticipant) {
        const rawVotes = occasion.votes[actingParticipant.id] ?? {};
        for (const item of live) {
          const v = rawVotes[item.recipeId];
          if (v) myVotes[item.recipeId] = v;
        }
      }
      const statusRank = { notYet: 0, opened: 1, voted: 2 } as const;
      const participants = activeParticipants
        .map((p, index) => {
          const status = hostingParticipantStatus(occasion, p);
          const addedByName = p.addedBy
            ? (() => {
                const owner = occasion.participants.find((o) => o.id === p.addedBy);
                return owner ? liveParticipantName(owner) : null;
              })()
            : null;
          return {
            index,
            status,
            dto: {
              id: p.id as any,
              kind: p.kind as any,
              familyMemberId: p.familyMemberId as any,
              displayName: liveParticipantName(p),
              status: status as any,
              addedByName,
              included: p.included,
              dietaryRestrictions: p.dietaryRestrictions,
              dietaryRestrictionsFrom: p.dietaryRestrictionsFrom,
            },
          };
        })
        .sort((a, b) => {
          const aRank = statusRank[a.status] < 2 ? 0 : 1;
          const bRank = statusRank[b.status] < 2 ? 0 : 1;
          return aRank - bRank || a.index - b.index;
        })
        .map((entry) => entry.dto);
      return {
        id: occasion.id as any,
        status: occasion.status as any,
        version: occasion.version,
        title: hostingDisplayTitle(occasion.title),
        supperDate: occasion.supperDate as any,
        canShare: live.length >= 2,
        shortlist,
        tally,
        myVotes: myVotes as any,
        participants,
        headcount,
        portions: headcount,
        chosenRecipeId: (occasion.status === 'chosen' ? occasion.chosenRecipeId : null) as any,
      };
    };
    const resolveActingMemberId = async (route: Route): Promise<string | null> => {
      const headers = hostingRequestHeaders(route);
      if (headers['x-family-member-id']) return headers['x-family-member-id'];
      if (typeof page.context === 'function') {
        const cookies = await page.context().cookies();
        const found = cookies.find((c) => c.name === 'x-family-member-id');
        if (found?.value) return found.value;
      }
      return null;
    };
    const emitHostingUpdated = async (occasion: MockHostingOccasion, scheduleChanged: boolean) => {
      const d = new Date(`${occasion.supperDate}T00:00:00Z`);
      const dayOfWeek = (d.getUTCDay() + 6) % 7;
      const weekStartDate = addDays(occasion.supperDate, -dayOfWeek);
      const weekOffset = Math.round(
        (Date.parse(`${weekStartDate}T00:00:00Z`) -
          Date.parse(`${scheduleCalendar.referenceWeekStartDate}T00:00:00Z`)) /
          (7 * 86400000)
      );
      if (typeof page.evaluate === 'function') {
        try {
          await page.evaluate(
            (payload) => {
              const source = (window as any).__sseSource as EventSource | undefined;
              source?.dispatchEvent(
                new MessageEvent('hosting_updated', {
                  data: JSON.stringify(payload),
                })
              );
            },
            {
              type: 'hosting_updated',
              occasionId: occasion.id,
              supperDate: occasion.supperDate,
              weekStartDate,
              revision: scheduleChanged ? scheduleRevision : null,
              occasionVersion: occasion.version,
            }
          );
        } catch (error) {
          if (!droppedNotification(error)) throw error;
        }
      }
      if (scheduleChanged) {
        await emitSchedule(weekOffset, scheduleCalendar.referenceWeekStartDate);
      }
    };
    const allocateOccasionId = (): string => {
      if (!hostingOccasions.has(MOCK_IDS.HOSTING_OCCASION)) return MOCK_IDS.HOSTING_OCCASION;
      if (!hostingOccasions.has(MOCK_IDS.HOSTING_OCCASION_SECOND))
        return MOCK_IDS.HOSTING_OCCASION_SECOND;
      return randomUUID();
    };
    const allocateParticipantId = (preferred?: string | null): string => {
      if (preferred && !usedParticipantIds.has(preferred)) {
        usedParticipantIds.add(preferred);
        return preferred;
      }
      const next = randomUUID();
      usedParticipantIds.add(next);
      return next;
    };
    const issueDeterministicToken = (participant: MockHostingParticipant): string =>
      participant.tokenVersion === 1
        ? `t_mock_${participant.id}`
        : `t_mock_${participant.id}_v${participant.tokenVersion}`;

    const resolveGuestOwnerToken = (
      token: string
    ):
      | {
          ok: true;
          occasion: MockHostingOccasion;
          owner: MockHostingParticipant;
        }
      | {
          ok: false;
          status: 410;
          json: Record<string, unknown>;
        } => {
      const record = hostingGuestTokens.get(token);
      const occasion = record ? hostingOccasions.get(record.occasionId) : undefined;
      const owner =
        record && occasion
          ? occasion.participants.find((p) => p.id === record.participantId)
          : undefined;
      if (
        !record ||
        !occasion ||
        !owner ||
        !owner.active ||
        !isLiveHouseholdParticipant(owner) ||
        owner.tokenVersion !== record.tokenVersion ||
        (owner.kind === 'household' && !owner.included)
      ) {
        return {
          ok: false,
          status: 410,
          json: {
            status: 410,
            code: 'LINK_NOT_ACTIVE',
            message: 'This invite link is no longer active.',
          },
        };
      }
      if (occasion.status === 'cancelled') {
        return {
          ok: false,
          status: 410,
          json: {
            status: 410,
            code: 'OCCASION_CANCELLED',
            message: 'This hosting occasion was cancelled.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        };
      }
      if (scheduleCalendar.today > occasion.supperDate) {
        return {
          ok: false,
          status: 410,
          json: {
            status: 410,
            code: 'SUPPER_PASSED',
            message: 'This supper date has passed.',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        };
      }
      return { ok: true, occasion, owner };
    };

    const resolveHandoffGrant = (
      occasion: MockHostingOccasion,
      owner: MockHostingParticipant,
      grantHeader: string
    ): MockHostingParticipant | null => {
      const grantRecord = hostingHandoffGrants.get(grantHeader);
      if (
        !grantRecord ||
        grantRecord.occasionId !== occasion.id ||
        grantRecord.ownerParticipantId !== owner.id ||
        grantRecord.expiresAtMs <= Date.now()
      ) {
        return null;
      }
      const target = occasion.participants.find((p) => p.id === grantRecord.targetParticipantId);
      if (
        !target ||
        !target.active ||
        target.kind !== 'guest' ||
        target.tokenVersion !== grantRecord.targetTokenVersion
      ) {
        return null;
      }
      return target;
    };

    const issueHandoffGrantForTarget = (
      occasion: MockHostingOccasion,
      owner: MockHostingParticipant,
      target: MockHostingParticipant
    ): HostingHandoffGrantDto => {
      const expiresAtMs = Date.now() + HANDOFF_GRANT_TTL_MS;
      const grant = `h_mock_${randomUUID()}`;
      hostingHandoffGrants.set(grant, {
        occasionId: occasion.id,
        ownerParticipantId: owner.id,
        targetParticipantId: target.id,
        targetTokenVersion: target.tokenVersion,
        expiresAtMs,
      });
      const targetVotes = occasion.votes[target.id] ?? {};
      const unvotedRecipeIds = liveShortlistOf(occasion)
        .filter((item) => targetVotes[item.recipeId] == null)
        .map((item) => item.recipeId as any);
      return {
        grant,
        expiresAtUtc: new Date(expiresAtMs).toISOString() as any,
        targetParticipantId: target.id as any,
        targetName: liveParticipantName(target),
        hasDietaryRestrictions: Boolean(target.dietaryRestrictions?.trim()),
        unvotedRecipeIds,
      };
    };

    const syncOccasionPortions = (occasion: MockHostingOccasion) => {
      if (occasion.status === 'cancelled') return;
      const headcount = Math.max(
        1,
        occasion.participants.filter((p) => p.active && p.included).length
      );
      servingMock.syncHostingDate(occasion.supperDate, headcount);
      servingMock.calendarChanged([occasion.supperDate], scheduleCalendar.referenceWeekStartDate);
    };

    const seedHostingOccasion = (seed: {
      id?: string;
      supperDate: string;
      status?: 'open' | 'chosen' | 'cancelled';
      title?: string;
      shortlist?: string[];
      chosenRecipeId?: string | null;
      dishes?: string[];
      createdAt?: string;
      issueLinks?: boolean;
      participants?: Array<{
        id?: string;
        kind?: 'household' | 'guest';
        familyMemberId?: string | null;
        name: string;
        included?: boolean;
        addedBy?: string | null;
        active?: boolean;
        dietaryRestrictions?: string | null;
        votes?: Record<string, 'like' | 'pass'>;
        firstOpenedAt?: string | null;
        issuedForDate?: string | null;
        completedAt?: string | null;
      }>;
    }): MockHostingOccasion => {
      const id = seed.id ?? allocateOccasionId();
      const votes: Record<string, Record<string, MockHostingVote>> = {};
      const participants: MockHostingParticipant[] = (seed.participants ?? []).map((p) => {
        const pid = allocateParticipantId(p.id ?? null);
        if (p.votes && Object.keys(p.votes).length > 0) {
          votes[pid] = { ...p.votes };
        }
        return {
          id: pid,
          kind: p.kind ?? (p.familyMemberId ? 'household' : 'guest'),
          familyMemberId: p.familyMemberId ?? null,
          name: p.name,
          included: p.included ?? true,
          addedBy: p.addedBy ?? null,
          active: p.active ?? true,
          tokenVersion: 1,
          firstOpenedAt: p.firstOpenedAt ?? null,
          issuedForDate: p.issuedForDate ?? null,
          completedAt: p.completedAt ?? null,
          dietaryRestrictions: p.dietaryRestrictions ?? null,
          dietaryRestrictionsFrom: null,
          dietaryRestrictionsUpdatedAt: p.dietaryRestrictions
            ? (seed.createdAt ?? FIXED_E2E_TIMESTAMP)
            : null,
        };
      });
      const seededStatus = seed.status ?? 'open';
      const seededChosenId =
        seededStatus === 'chosen'
          ? (seed.chosenRecipeId ?? seed.dishes?.[0] ?? seed.shortlist?.[0] ?? null)
          : null;
      const seededDishIds =
        seededStatus === 'chosen'
          ? seed.dishes && seed.dishes.length > 0
            ? seed.dishes
            : seededChosenId
              ? [seededChosenId]
              : []
          : [];
      const occasion: MockHostingOccasion = {
        id,
        supperDate: seed.supperDate,
        status: seededStatus,
        version: 1,
        title: (seed.title ?? '').trim(),
        shortlist: (seed.shortlist ?? []).map((recipeId) => ({
          recipeId,
          addedAt: seed.createdAt ?? FIXED_E2E_TIMESTAMP,
        })),
        participants,
        votes,
        chosenRecipeId: seededChosenId,
        dishes: seededDishIds.map(buildHostingSupperDish),
        createdAt: seed.createdAt ?? FIXED_E2E_TIMESTAMP,
      };
      hostingOccasions.set(occasion.id, occasion);
      if (occasion.status !== 'cancelled') {
        syncHostingScheduleEntry(occasion);
        syncOccasionPortions(occasion);
      }
      if (seed.issueLinks) {
        for (const p of occasion.participants) {
          if (p.active && p.included) {
            const token = issueDeterministicToken(p);
            hostingGuestTokens.set(token, {
              occasionId: occasion.id,
              participantId: p.id,
              tokenVersion: p.tokenVersion,
            });
            if (p.issuedForDate == null) p.issuedForDate = occasion.supperDate;
          }
        }
      }
      return occasion;
    };

    for (const seed of recoveryOptions.hostingOccasions ?? []) {
      seedHostingOccasion(seed);
    }

    // 1. GET /api/hosting/{id} and PATCH /api/hosting/{id}
    await page.route('**/api/hosting/*', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (
        segments.length !== 4 ||
        segments[3] === 'setup-defaults' ||
        segments[3] === 'past-guests' ||
        segments[3] === 'guest'
      ) {
        return route.fallback();
      }
      const method = route.request().method();
      if (method !== 'GET' && method !== 'PATCH') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      const id = segments[3] ?? '';
      const occasion = hostingOccasions.get(id);

      if (method === 'GET') {
        if (!occasion) {
          return fulfill(route, {
            status: 404,
            json: {
              status: 404,
              code: 'OCCASION_NOT_FOUND',
              message: 'Hosting occasion not found.',
            },
          });
        }
        const actingMemberId = await resolveActingMemberId(route);
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);
      const body = route.request().postDataJSON() as {
        title?: unknown;
        toggleFamilyMemberId?: unknown;
        included?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      const hasTitle = body.title !== undefined && body.title !== null;
      const hasToggle =
        body.toggleFamilyMemberId !== undefined && body.toggleFamilyMemberId !== null;
      if ((hasTitle && hasToggle) || (!hasTitle && !hasToggle)) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_PATCH',
            message: 'Specify either title or toggleFamilyMemberId.',
          },
        });
      }
      if (!hasToggle && body.included !== undefined && body.included !== null) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_PATCH',
            message: 'toggleFamilyMemberId is required with included.',
          },
        });
      }

      if (hasTitle) {
        if (typeof body.title !== 'string') {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_TITLE',
              message: 'Title must be a string.',
            },
          });
        }
        if ([...body.title.trim()].length > 80) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'TITLE_TOO_LONG',
              message: 'Keep the name under 80 characters',
            },
          });
        }
      }

      if (hasToggle) {
        if (
          typeof body.toggleFamilyMemberId !== 'string' ||
          !hostingUuidPattern.test(body.toggleFamilyMemberId) ||
          typeof body.included !== 'boolean'
        ) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_TOGGLE',
              message: 'Valid toggleFamilyMemberId and boolean included are required.',
            },
          });
        }
      }

      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `patch:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status === 'cancelled') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CANCELLED',
            message: 'Occasion is cancelled.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      let scheduleChanged = false;
      if (hasTitle) {
        const nextTitle = (body.title as string).trim();
        if (nextTitle !== occasion.title) {
          occasion.title = nextTitle;
          occasion.version++;
          scheduleRevision++;
          syncHostingScheduleEntry(occasion);
          scheduleChanged = true;
        }
      } else if (hasToggle) {
        const memberId = body.toggleFamilyMemberId as string;
        const included = body.included as boolean;
        let participant = occasion.participants.find(
          (p) =>
            p.kind === 'household' &&
            p.active &&
            p.familyMemberId?.toLowerCase() === memberId.toLowerCase()
        );
        if (!participant) {
          const member = familyMembers.find((m) => m.id?.toLowerCase() === memberId.toLowerCase());
          if (!member || !included) {
            return fulfill(route, {
              status: 404,
              json: {
                status: 404,
                code: 'PARTICIPANT_NOT_FOUND',
                message: 'Occasion or household participant not found.',
              },
            });
          }
          participant = {
            id: allocateParticipantId(null),
            kind: 'household',
            familyMemberId: member.id ?? memberId,
            name: member.name ?? '',
            included: true,
            addedBy: null,
            active: true,
            tokenVersion: 1,
            firstOpenedAt: null,
            issuedForDate: null,
            completedAt: null,
            dietaryRestrictions: null,
            dietaryRestrictionsFrom: null,
            dietaryRestrictionsUpdatedAt: null,
          };
          occasion.participants.push(participant);
          occasion.version++;
          scheduleRevision++;
          syncHostingScheduleEntry(occasion);
          syncOccasionPortions(occasion);
          scheduleChanged = true;
        } else if (participant.included !== included) {
          participant.included = included;
          occasion.version++;
          scheduleRevision++;
          syncHostingScheduleEntry(occasion);
          syncOccasionPortions(occasion);
          scheduleChanged = true;
        }
      }

      hostingMutationOutcomes.set(mutationKey, true);
      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, scheduleChanged);
    });

    // 2. GET /api/hosting/setup-defaults (registered after **/api/hosting/* for LIFO priority)
    await page.route('**/api/hosting/setup-defaults', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      const priorOccasions = [...hostingOccasions.values()].sort(
        (a, b) => b.supperDate.localeCompare(a.supperDate) || b.createdAt.localeCompare(a.createdAt)
      );
      const defaults: HostingSetupDefaultsDto = {
        members: familyMembers.map((member) => {
          let rememberedText: string | null = null;
          let rememberedFrom: string | null = null;
          for (const occ of priorOccasions) {
            const match = occ.participants.find(
              (p) =>
                p.kind === 'household' &&
                p.active &&
                p.familyMemberId?.toLowerCase() === (member.id ?? '').toLowerCase() &&
                p.dietaryRestrictions
            );
            if (match?.dietaryRestrictions) {
              rememberedText = match.dietaryRestrictions;
              rememberedFrom = hostingDisplayTitle(occ.title);
              break;
            }
          }
          return {
            familyMemberId: member.id as any,
            displayName: member.name ?? '',
            dietaryRestrictions: rememberedText,
            dietaryRestrictionsFrom: rememberedFrom,
          };
        }),
      };
      return fulfill(route, {
        status: 200,
        json: { data: defaults },
      });
    });

    // 3. POST /api/hosting
    await page.route('**/api/hosting', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const body = route.request().postDataJSON() as {
        supperDate?: unknown;
        title?: unknown;
        excludedFamilyMemberIds?: unknown;
        guests?: unknown;
        memberDietaryRestrictions?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      const mutationKey = `create:${body.mutationId}`;
      const actingMemberId = await resolveActingMemberId(route);
      if (hostingMutationOutcomes.has(mutationKey)) {
        const occasionId = hostingMutationOutcomes.get(mutationKey) as string;
        const existingOccasion = hostingOccasions.get(occasionId);
        if (existingOccasion) {
          return fulfill(route, {
            status: 201,
            json: { data: buildHostingOverview(existingOccasion, actingMemberId) },
          });
        }
      }

      if (!isValidHostingDate(body.supperDate) || body.supperDate < scheduleCalendar.today) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_SUPPER_DATE',
            message: 'Choose today or a future date.',
          },
        });
      }

      if (body.title != null && typeof body.title !== 'string') {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_TITLE',
            message: 'Title must be a string.',
          },
        });
      }
      const trimmedTitle = typeof body.title === 'string' ? body.title.trim() : '';
      if ([...trimmedTitle].length > 80) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'TITLE_TOO_LONG',
            message: 'Keep the name under 80 characters',
          },
        });
      }

      if (body.excludedFamilyMemberIds != null && !Array.isArray(body.excludedFamilyMemberIds)) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_EXCLUDED_MEMBERS',
            message: 'excludedFamilyMemberIds must be an array.',
          },
        });
      }
      const excludedSet = new Set(
        ((body.excludedFamilyMemberIds as unknown[] | null | undefined) ?? [])
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.toLowerCase())
      );

      if (body.guests != null && !Array.isArray(body.guests)) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_GUESTS',
            message: 'guests must be an array.',
          },
        });
      }

      const memberDietaryMap = new Map<string, string | null>();
      if (Array.isArray(body.memberDietaryRestrictions)) {
        for (const entry of body.memberDietaryRestrictions as Array<{
          familyMemberId?: unknown;
          dietaryRestrictions?: unknown;
        }>) {
          if (typeof entry?.familyMemberId !== 'string') continue;
          const note =
            typeof entry.dietaryRestrictions === 'string'
              ? entry.dietaryRestrictions.trim() || null
              : null;
          if (note && [...note].length > 200) {
            return fulfill(route, {
              status: 400,
              json: {
                status: 400,
                code: 'DIETARY_TOO_LONG',
                message: 'Keep dietary restrictions under 200 characters.',
              },
            });
          }
          memberDietaryMap.set(entry.familyMemberId.toLowerCase(), note);
        }
      }

      const participants: MockHostingParticipant[] = familyMembers.map((member) => {
        const mId = member.id ?? '';
        const preferred =
          mId.toLowerCase() === MOCK_IDS.MEMBER_ALEX.toLowerCase()
            ? MOCK_IDS.HOSTING_PARTICIPANT_ALEX
            : mId.toLowerCase() === MOCK_IDS.MEMBER_JORDAN.toLowerCase()
              ? MOCK_IDS.HOSTING_PARTICIPANT_JORDAN
              : null;
        const dietary = memberDietaryMap.get(mId.toLowerCase()) ?? null;
        return {
          id: allocateParticipantId(preferred),
          kind: 'household',
          familyMemberId: mId,
          name: member.name ?? '',
          included: !excludedSet.has(mId.toLowerCase()),
          addedBy: null,
          active: true,
          tokenVersion: 1,
          firstOpenedAt: null,
          issuedForDate: null,
          completedAt: null,
          dietaryRestrictions: dietary,
          dietaryRestrictionsFrom: null,
          dietaryRestrictionsUpdatedAt: dietary ? new Date().toISOString() : null,
        };
      });

      const seenNames = new Set(participants.map((p) => p.name.trim().toLowerCase()));
      for (const rawGuest of (body.guests as
        | Array<{
            name?: unknown;
            dietaryRestrictions?: unknown;
          }>
        | null
        | undefined) ?? []) {
        const guestName = typeof rawGuest?.name === 'string' ? rawGuest.name.trim() : '';
        const guestLen = [...guestName].length;
        if (guestLen < 1 || guestLen > 60) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_GUEST_NAME',
              message: 'Enter a name (1-60 characters)',
            },
          });
        }
        const normalized = guestName.toLowerCase();
        if (seenNames.has(normalized)) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'DUPLICATE_PARTICIPANT_NAME',
              message: `${guestName} is already on the list`,
            },
          });
        }
        seenNames.add(normalized);
        const guestDietary =
          typeof rawGuest?.dietaryRestrictions === 'string'
            ? rawGuest.dietaryRestrictions.trim() || null
            : null;
        if (guestDietary && [...guestDietary].length > 200) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'DIETARY_TOO_LONG',
              message: 'Keep dietary restrictions under 200 characters.',
            },
          });
        }
        const preferredGuestId =
          normalized === 'grandma'
            ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA
            : normalized === 'grandpa'
              ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA
              : null;
        participants.push({
          id: allocateParticipantId(preferredGuestId),
          kind: 'guest',
          familyMemberId: null,
          name: guestName,
          included: true,
          addedBy: null,
          active: true,
          tokenVersion: 1,
          firstOpenedAt: null,
          issuedForDate: null,
          completedAt: null,
          dietaryRestrictions: guestDietary,
          dietaryRestrictionsFrom: null,
          dietaryRestrictionsUpdatedAt: guestDietary ? new Date().toISOString() : null,
        });
      }

      const activeOnDate = [...hostingOccasions.values()].find(
        (occ) => occ.supperDate === body.supperDate && occ.status !== 'cancelled'
      );
      if (activeOnDate || scheduleEntries.get(body.supperDate)?.plan?.kind === 'hosting') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'DATE_HAS_OCCASION',
            message: 'There is already a hosting occasion on this date.',
          },
        });
      }
      if (scheduleEntries.has(body.supperDate)) {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'DATE_OCCUPIED',
            message: 'This date already has a supper plan.',
          },
        });
      }

      const occasion: MockHostingOccasion = {
        id: allocateOccasionId(),
        supperDate: body.supperDate,
        status: 'open',
        version: 1,
        title: trimmedTitle,
        shortlist: [],
        participants,
        votes: {},
        chosenRecipeId: null,
        dishes: [],
        createdAt: new Date().toISOString(),
      };
      hostingOccasions.set(occasion.id, occasion);
      syncHostingScheduleEntry(occasion);
      syncOccasionPortions(occasion);
      scheduleRevision++;
      hostingMutationOutcomes.set(mutationKey, occasion.id);

      await fulfill(route, {
        status: 201,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 4. POST /api/hosting/{id}/candidates
    await page.route('**/api/hosting/*/candidates', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[4] !== 'candidates') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const body = route.request().postDataJSON() as {
        recipeId?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.recipeId !== 'string' ||
        !hostingUuidPattern.test(body.recipeId) ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_CANDIDATE',
            message: 'Valid recipeId and mutationId are required.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `candidate:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status !== 'open' && occasion.status !== 'chosen') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_LOCKED',
            message:
              'Shortlist is locked because the menu is already set or occasion was cancelled.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      if (!isKnownRecipe(body.recipeId)) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'RECIPE_NOT_FOUND',
            message: 'Recipe not found.',
          },
        });
      }

      const alreadyAdded = occasion.shortlist.some(
        (item) => item.recipeId.toLowerCase() === body.recipeId!.toString().toLowerCase()
      );
      let scheduleChanged = false;
      if (!alreadyAdded) {
        occasion.shortlist.push({
          recipeId: body.recipeId,
          addedAt: new Date().toISOString(),
          addedAfterChosen: occasion.status === 'chosen',
        });
        occasion.version++;
        scheduleRevision++;
        syncHostingScheduleEntry(occasion);
        scheduleChanged = true;
      }
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      if (scheduleChanged) {
        await emitHostingUpdated(occasion, true);
      }
    });

    // 5. POST /api/hosting/{id}/participants/{pid}/link
    await page.route('**/api/hosting/*/participants/*/link', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 7 || segments[4] !== 'participants' || segments[6] !== 'link') {
        return route.fallback();
      }
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const pid = segments[5] ?? '';
      const body = route.request().postDataJSON() as { mutationId?: unknown } | null;
      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }
      if (occasion.status === 'cancelled') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CANCELLED',
            message: 'Occasion is cancelled.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const participant = occasion.participants.find(
        (p) => p.id.toLowerCase() === pid.toLowerCase()
      );
      if (
        !participant ||
        !participant.active ||
        (participant.kind === 'household' && !participant.included)
      ) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'PARTICIPANT_NOT_FOUND',
            message: 'Occasion or active included participant not found.',
          },
        });
      }

      const mutationKey = `link:${id}:${participant.id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: hostingMutationOutcomes.get(mutationKey) as HostingParticipantLinkDto },
        });
      }

      const token = issueDeterministicToken(participant);
      hostingGuestTokens.set(token, {
        occasionId: occasion.id,
        participantId: participant.id,
        tokenVersion: participant.tokenVersion,
      });
      if (participant.issuedForDate == null) {
        participant.issuedForDate = occasion.supperDate;
      }
      const linkDto: HostingParticipantLinkDto = {
        participantId: participant.id as any,
        token,
        path: `/hosting/${token}`,
      };
      hostingMutationOutcomes.set(mutationKey, linkDto);
      await fulfill(route, {
        status: 200,
        json: { data: linkDto },
      });
    });

    // 5b. GET /api/hosting/past-guests
    await page.route('**/api/hosting/past-guests*', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 4 || segments[3] !== 'past-guests') return route.fallback();
      if (route.request().method() !== 'GET') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);

      const url = new URL(route.request().url());
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const excludeOccasionId = (url.searchParams.get('excludeOccasionId') ?? '')
        .trim()
        .toLowerCase();

      const matching: HostingPastOccasionDto[] = [...hostingOccasions.values()]
        .filter((occ) => {
          if (excludeOccasionId && occ.id.toLowerCase() === excludeOccasionId) return false;
          const isPastOrCancelled =
            occ.supperDate < scheduleCalendar.today || occ.status === 'cancelled';
          if (!isPastOrCancelled) return false;
          if (q && !hostingDisplayTitle(occ.title).toLowerCase().includes(q)) return false;
          return true;
        })
        .sort(
          (a, b) =>
            b.supperDate.localeCompare(a.supperDate) || b.createdAt.localeCompare(a.createdAt)
        )
        .slice(0, 50)
        .map((occ) => {
          const guests = occ.participants
            .filter((p) => {
              if (p.kind !== 'guest' || !p.active) return false;
              if (occ.status === 'cancelled' && p.addedBy != null) {
                const voteCount = Object.keys(occ.votes[p.id] ?? {}).length;
                if (voteCount === 0) return false;
              }
              return true;
            })
            .map((p) => ({
              name: p.name,
              dietaryRestrictions: p.dietaryRestrictions,
            }));
          return {
            occasionId: occ.id as any,
            title: hostingDisplayTitle(occ.title),
            supperDate: occ.supperDate as any,
            guestCount: guests.length,
            guests,
          };
        });

      const payload: HostingPastGuestsDto = { occasions: matching };
      return fulfill(route, { status: 200, json: { data: payload } });
    });

    // 5c. POST /api/hosting/{id}/participants
    await page.route('**/api/hosting/*/participants', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[4] !== 'participants') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const body = route.request().postDataJSON() as {
        name?: unknown;
        dietaryRestrictions?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      const rawName = typeof body.name === 'string' ? body.name.trim() : '';
      const nameLen = [...rawName].length;
      if (nameLen < 1 || nameLen > 60) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_GUEST_NAME',
            message: 'Enter a name (1-60 characters)',
          },
        });
      }

      if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DIETARY_RESTRICTIONS',
            message: 'Dietary restrictions must be a string.',
          },
        });
      }
      const dietary =
        typeof body.dietaryRestrictions === 'string'
          ? body.dietaryRestrictions.trim() || null
          : null;
      if (dietary && [...dietary].length > 200) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'DIETARY_TOO_LONG',
            message: 'Keep dietary restrictions under 200 characters.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `participant-add:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status === 'cancelled') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CANCELLED',
            message: 'Occasion is cancelled.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const lowered = rawName.toLowerCase();
      const duplicate = occasion.participants.find(
        (p) => p.active && liveParticipantName(p).trim().toLowerCase() === lowered
      );
      if (duplicate) {
        const dupName = liveParticipantName(duplicate).trim();
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'DUPLICATE_PARTICIPANT_NAME',
            message: `${dupName} is already on the list`,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const preferredGuestId =
        lowered === 'grandma'
          ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA
          : lowered === 'grandpa'
            ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA
            : null;
      occasion.participants.push({
        id: allocateParticipantId(preferredGuestId),
        kind: 'guest',
        familyMemberId: null,
        name: rawName,
        included: true,
        addedBy: null,
        active: true,
        tokenVersion: 1,
        firstOpenedAt: null,
        issuedForDate: null,
        completedAt: null,
        dietaryRestrictions: dietary,
        dietaryRestrictionsFrom: null,
        dietaryRestrictionsUpdatedAt: dietary ? new Date().toISOString() : null,
      });
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      syncOccasionPortions(occasion);
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5d. DELETE /api/hosting/{id}/participants/{pid}
    await page.route('**/api/hosting/*/participants/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 6 || segments[4] !== 'participants') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const pid = segments[5] ?? '';
      const headers = hostingRequestHeaders(route);
      const mutationId = headers['x-mutation-id'];
      if (mutationId !== undefined && !hostingUuidPattern.test(mutationId)) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'X-Mutation-Id must be a valid UUID.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      if (mutationId) {
        const mutationKey = `participant-del:${id}:${pid}:${mutationId}`;
        if (hostingMutationOutcomes.has(mutationKey)) {
          return fulfill(route, {
            status: 200,
            json: { data: buildHostingOverview(occasion, actingMemberId) },
          });
        }
      }

      if (occasion.status === 'cancelled') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CANCELLED',
            message: 'Occasion is cancelled.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const participant = occasion.participants.find(
        (p) => p.id.toLowerCase() === pid.toLowerCase() && p.active
      );
      if (!participant) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'PARTICIPANT_NOT_FOUND',
            message: 'Hosting occasion or guest participant not found.',
          },
        });
      }
      if (participant.kind !== 'guest') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'PARTICIPANT_NOT_REMOVABLE',
            message: 'Household members cannot be removed as guests.',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      participant.active = false;
      participant.dietaryRestrictions = null;
      participant.dietaryRestrictionsFrom = null;
      participant.dietaryRestrictionsUpdatedAt = null;
      delete occasion.votes[participant.id];
      for (const [tokenKey, tokenRec] of hostingGuestTokens.entries()) {
        if (tokenRec.occasionId === occasion.id && tokenRec.participantId === participant.id) {
          hostingGuestTokens.delete(tokenKey);
        }
      }
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      syncOccasionPortions(occasion);
      if (mutationId) {
        hostingMutationOutcomes.set(`participant-del:${id}:${pid}:${mutationId}`, true);
      }

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5e. DELETE /api/hosting/{id}/candidates/{recipeId}
    await page.route('**/api/hosting/*/candidates/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 6 || segments[4] !== 'candidates') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const recipeId = segments[5] ?? '';
      const headers = hostingRequestHeaders(route);
      const mutationId = headers['x-mutation-id'];
      if (mutationId !== undefined && !hostingUuidPattern.test(mutationId)) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'X-Mutation-Id must be a valid UUID.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      if (mutationId) {
        const mutationKey = `candidate-del:${id}:${recipeId}:${mutationId}`;
        if (hostingMutationOutcomes.has(mutationKey)) {
          return fulfill(route, {
            status: 200,
            json: { data: buildHostingOverview(occasion, actingMemberId) },
          });
        }
      }

      if (occasion.status !== 'open' && occasion.status !== 'chosen') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_LOCKED',
            message: 'Dishes for this occasion are locked.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      if (
        occasion.status === 'chosen' &&
        occasion.chosenRecipeId &&
        occasion.chosenRecipeId.toLowerCase() === recipeId.toLowerCase()
      ) {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_LOCKED',
            message: 'The active chosen dish cannot be removed. Change the dish first.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const idx = occasion.shortlist.findIndex(
        (item) => item.recipeId.toLowerCase() === recipeId.toLowerCase()
      );
      if (idx < 0) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'CANDIDATE_NOT_FOUND',
            message: 'Hosting occasion or shortlisted dish not found.',
          },
        });
      }

      const [removed] = occasion.shortlist.splice(idx, 1);
      if (removed) {
        for (const pVotes of Object.values(occasion.votes)) {
          delete pVotes[removed.recipeId];
        }
      }
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      if (mutationId) {
        hostingMutationOutcomes.set(`candidate-del:${id}:${recipeId}:${mutationId}`, true);
      }

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5f. PUT /api/hosting/{id}/participants/{pid}/dietary-restrictions
    await page.route('**/api/hosting/*/participants/*/dietary-restrictions', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (
        segments.length !== 7 ||
        segments[4] !== 'participants' ||
        segments[6] !== 'dietary-restrictions'
      ) {
        return route.fallback();
      }
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const pid = segments[5] ?? '';
      const body = route.request().postDataJSON() as {
        dietaryRestrictions?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DIETARY_RESTRICTIONS',
            message: 'Dietary restrictions must be a string.',
          },
        });
      }
      const note =
        typeof body.dietaryRestrictions === 'string'
          ? body.dietaryRestrictions.trim() || null
          : null;
      if (note && [...note].length > 200) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'DIETARY_TOO_LONG',
            message: 'Keep dietary restrictions under 200 characters.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `host-dietary:${id}:${pid}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status === 'cancelled') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CANCELLED',
            message: 'Occasion is cancelled.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const participant = occasion.participants.find(
        (p) => p.id.toLowerCase() === pid.toLowerCase() && p.active
      );
      if (!participant) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'PARTICIPANT_NOT_FOUND',
            message: 'Occasion or active participant not found.',
          },
        });
      }

      participant.dietaryRestrictions = note;
      participant.dietaryRestrictionsFrom = null;
      participant.dietaryRestrictionsUpdatedAt = note ? new Date().toISOString() : null;
      occasion.version++;
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, false);
    });

    // 5g. GET /api/hosting/{id}/votes?participantId= and POST /api/hosting/{id}/votes
    await page.route('**/api/hosting/*/votes*', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[4] !== 'votes') return route.fallback();
      const method = route.request().method();
      if (method !== 'GET' && method !== 'POST') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);

      const id = segments[3] ?? '';
      const occasion = hostingOccasions.get(id);

      if (method === 'GET') {
        const url = new URL(route.request().url());
        const participantId = url.searchParams.get('participantId') ?? '';
        if (!hostingUuidPattern.test(participantId)) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_PARTICIPANT_ID',
              message: 'Valid participantId is required.',
            },
          });
        }
        if (!occasion) {
          return fulfill(route, {
            status: 404,
            json: {
              status: 404,
              code: 'OCCASION_NOT_FOUND',
              message: 'Hosting occasion not found.',
            },
          });
        }
        const participant = occasion.participants.find(
          (p) =>
            p.id.toLowerCase() === participantId.toLowerCase() &&
            p.active &&
            p.kind === 'household' &&
            p.included &&
            isLiveHouseholdParticipant(p)
        );
        if (!participant) {
          return fulfill(route, {
            status: 404,
            json: {
              status: 404,
              code: 'PARTICIPANT_NOT_FOUND',
              message: 'Occasion or included household participant not found.',
            },
          });
        }
        const live = liveShortlistOf(occasion);
        const rawVotes = occasion.votes[participant.id] ?? {};
        const votes: Record<string, MockHostingVote> = {};
        for (const item of live) {
          const v = rawVotes[item.recipeId];
          if (v) votes[item.recipeId] = v;
        }
        const dto: HostingParticipantVotesDto = {
          participantId: participant.id as any,
          displayName: liveParticipantName(participant),
          votes: votes as any,
        };
        return fulfill(route, { status: 200, json: { data: dto } });
      }

      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);
      const body = route.request().postDataJSON() as {
        participantId?: unknown;
        recipeId?: unknown;
        vote?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.participantId !== 'string' ||
        !hostingUuidPattern.test(body.participantId) ||
        typeof body.recipeId !== 'string' ||
        !hostingUuidPattern.test(body.recipeId) ||
        (body.vote !== 'like' && body.vote !== 'pass') ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_VOTE',
            message: 'Valid participantId, recipeId, vote, and mutationId are required.',
          },
        });
      }

      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `household-vote:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status !== 'open') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: occasion.status === 'chosen' ? 'OCCASION_CHOSEN' : 'OCCASION_CANCELLED',
            message:
              occasion.status === 'chosen' ? 'The menu is already set.' : 'Occasion is cancelled.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const participant = occasion.participants.find(
        (p) =>
          p.id.toLowerCase() === (body.participantId as string).toLowerCase() &&
          p.active &&
          p.kind === 'household' &&
          p.included &&
          isLiveHouseholdParticipant(p)
      );
      if (!participant) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'PARTICIPANT_NOT_FOUND',
            message: 'Occasion or included household participant not found.',
          },
        });
      }

      const live = liveShortlistOf(occasion);
      const shortlistItem = live.find(
        (item) => item.recipeId.toLowerCase() === (body.recipeId as string).toLowerCase()
      );
      if (!shortlistItem) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'DISH_NOT_ON_SHORTLIST',
            message: 'Dish is not on the live shortlist.',
          },
        });
      }

      const participantVotes = (occasion.votes[participant.id] ??= {});
      participantVotes[shortlistItem.recipeId] = body.vote;
      if (
        live.length > 0 &&
        live.every((item) => participantVotes[item.recipeId] != null) &&
        participant.completedAt == null
      ) {
        participant.completedAt = new Date().toISOString();
      }
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5h. POST /api/hosting/{id}/choose
    await page.route('**/api/hosting/*/choose', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[4] !== 'choose') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const body = route.request().postDataJSON() as {
        recipeId?: unknown;
        expectedStatus?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.recipeId !== 'string' ||
        !hostingUuidPattern.test(body.recipeId) ||
        (body.expectedStatus !== 'open' &&
          body.expectedStatus !== 'chosen' &&
          body.expectedStatus !== 'cancelled') ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_CHOOSE',
            message: 'Valid recipeId, expectedStatus, and mutationId are required.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `choose:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status !== body.expectedStatus || occasion.status !== 'open') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code:
              occasion.status !== body.expectedStatus
                ? 'STATUS_MISMATCH'
                : occasion.status === 'chosen'
                  ? 'OCCASION_CHOSEN'
                  : 'OCCASION_CANCELLED',
            message:
              occasion.status === 'chosen'
                ? 'A winning dish was already chosen.'
                : occasion.status === 'cancelled'
                  ? 'This hosting occasion was cancelled.'
                  : 'Occasion status changed.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      if (!isKnownRecipe(body.recipeId)) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'RECIPE_NOT_FOUND',
            message: 'Recipe not found.',
          },
        });
      }

      occasion.status = 'chosen';
      occasion.chosenRecipeId = body.recipeId;
      occasion.dishes = [buildHostingSupperDish(body.recipeId)];
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      servingMock.calendarChanged([occasion.supperDate], scheduleCalendar.referenceWeekStartDate);
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5i. PUT /api/hosting/{id}/dish
    await page.route('**/api/hosting/*/dish', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[4] !== 'dish') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const body = route.request().postDataJSON() as {
        recipeId?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.recipeId !== 'string' ||
        !hostingUuidPattern.test(body.recipeId) ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DISH',
            message: 'Valid recipeId and mutationId are required.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `change-dish:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status !== 'chosen') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: occasion.status === 'cancelled' ? 'OCCASION_CANCELLED' : 'OCCASION_NOT_CHOSEN',
            message:
              occasion.status === 'cancelled'
                ? 'This hosting occasion was cancelled.'
                : 'Choose a winning dish before changing it.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      if (!isKnownRecipe(body.recipeId)) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'RECIPE_NOT_FOUND',
            message: 'Recipe not found.',
          },
        });
      }

      const targetId = body.recipeId;
      const existingIdx = occasion.dishes.findIndex(
        (d) => d.recipe?.id?.toLowerCase() === targetId.toLowerCase()
      );
      if (existingIdx > 0) {
        const promoted = occasion.dishes[existingIdx]!;
        const remaining = occasion.dishes.filter((_, i) => i !== existingIdx);
        occasion.dishes = [promoted, ...sortMockDishesByCourse(remaining)];
      } else if (existingIdx < 0) {
        const newHeadline = buildHostingSupperDish(targetId);
        const sides = occasion.dishes.slice(1);
        occasion.dishes = [newHeadline, ...sortMockDishesByCourse(sides)];
      }
      occasion.chosenRecipeId = occasion.dishes[0]?.recipe?.id ?? targetId;
      if (
        !occasion.shortlist.some((item) => item.recipeId.toLowerCase() === targetId.toLowerCase())
      ) {
        occasion.shortlist.push({
          recipeId: targetId,
          addedAt: new Date().toISOString(),
          addedAfterChosen: true,
        });
      }
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      servingMock.calendarChanged([occasion.supperDate], scheduleCalendar.referenceWeekStartDate);
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5j. POST /api/hosting/{id}/cancel
    await page.route('**/api/hosting/*/cancel', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[4] !== 'cancel') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const id = segments[3] ?? '';
      const body = route.request().postDataJSON() as {
        expectedStatus?: unknown;
        dishDisposition?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        (body.expectedStatus !== 'open' &&
          body.expectedStatus !== 'chosen' &&
          body.expectedStatus !== 'cancelled') ||
        (body.dishDisposition != null &&
          body.dishDisposition !== 'keep' &&
          body.dishDisposition !== 'clear') ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_CANCEL',
            message: 'Valid expectedStatus and mutationId are required.',
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `cancel:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: buildHostingOverview(occasion, actingMemberId) },
        });
      }

      if (occasion.status === 'cancelled' || occasion.status !== body.expectedStatus) {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: occasion.status === 'cancelled' ? 'OCCASION_CANCELLED' : 'STATUS_MISMATCH',
            message:
              occasion.status === 'cancelled'
                ? 'This hosting occasion was already cancelled.'
                : 'Occasion status changed.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      if (occasion.status === 'chosen') {
        if (body.dishDisposition !== 'keep' && body.dishDisposition !== 'clear') {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'MISSING_DISH_DISPOSITION',
              message: 'Choose whether to keep or clear the dish.',
            },
          });
        }
        if (body.dishDisposition === 'keep') {
          const existingEntry = scheduleEntries.get(occasion.supperDate);
          const keptDishes =
            occasion.dishes.length > 0
              ? occasion.dishes.map((d) => ({ ...d }))
              : occasion.chosenRecipeId
                ? [buildHostingSupperDish(occasion.chosenRecipeId)]
                : [];
          if (keptDishes.length > 0) {
            const mealPlanEntry: MealPlan = { kind: 'meal', dishes: keptDishes };
            if (existingEntry) {
              existingEntry.plan = mealPlanEntry as unknown as SupperPlanDto;
            } else {
              scheduleEntries.set(occasion.supperDate, {
                plan: mealPlanEntry as unknown as SupperPlanDto,
                status: 0,
              });
            }
          } else {
            scheduleEntries.delete(occasion.supperDate);
          }
        } else {
          scheduleEntries.delete(occasion.supperDate);
        }
      } else {
        scheduleEntries.delete(occasion.supperDate);
      }

      // Retain hostingGuestTokens rows so guest reads return expired/cancelled (not notActive).
      occasion.status = 'cancelled';
      occasion.chosenRecipeId = null;
      occasion.dishes = [];
      occasion.version++;
      scheduleRevision++;
      servingMock.syncHostingDate(occasion.supperDate, null);
      servingMock.calendarChanged([occasion.supperDate], scheduleCalendar.referenceWeekStartDate);
      hostingMutationOutcomes.set(mutationKey, true);

      await fulfill(route, {
        status: 200,
        json: { data: buildHostingOverview(occasion, actingMemberId) },
      });
      await emitHostingUpdated(occasion, true);
    });

    // 5k. POST /api/hosting/{id}/date
    await page.route('**/api/hosting/*/date*', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const url = new URL(route.request().url());
      const segments = hostingRelSegments(url.href);
      if (segments.length !== 5 || segments[4] !== 'date') return route.fallback();
      if (!(await hasHouseholdAuth(route))) return rejectUnauthorized(route);
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const hasExplicitRef = url.searchParams.has('referenceWeekStartDate');
      const refFromQuery = readReference(url);
      if (hasExplicitRef && !refFromQuery) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_REFERENCE_WEEK',
            message: 'referenceWeekStartDate must be a yyyy-MM-dd Monday.',
          },
        });
      }
      const refMonday = refFromQuery ?? scheduleCalendar.referenceWeekStartDate;

      const id = segments[3] ?? '';
      const body = route.request().postDataJSON() as {
        date?: unknown;
        displaced?: unknown;
        cookedDisposition?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      if (!isValidHostingDate(body.date) || body.date < scheduleCalendar.today) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_SUPPER_DATE',
            message: 'Choose today or a future date.',
          },
        });
      }

      let displacedInput: MoveHostingDisplacedDto | null = null;
      if (body.displaced !== undefined && body.displaced !== null) {
        if (typeof body.displaced !== 'object') {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_DISPLACED',
              message: 'Invalid displaced supper instruction.',
            },
          });
        }
        const rawDisplaced = body.displaced as Record<string, unknown>;
        if (
          rawDisplaced.action !== 'tomorrow' &&
          rawDisplaced.action !== 'next_week' &&
          rawDisplaced.action !== 'drop'
        ) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_DISPLACED',
              message: "Displaced action must be 'tomorrow', 'next_week', or 'drop'.",
            },
          });
        }
        if (
          rawDisplaced.expectedPlanToken !== undefined &&
          rawDisplaced.expectedPlanToken !== null &&
          (typeof rawDisplaced.expectedPlanToken !== 'string' ||
            !/^v1\.[A-Za-z0-9_-]{43}$/.test(rawDisplaced.expectedPlanToken))
        ) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_PLAN_TOKEN',
              message: 'Invalid expectedPlanToken.',
            },
          });
        }
        if (
          rawDisplaced.cookedDisposition !== undefined &&
          rawDisplaced.cookedDisposition !== null &&
          rawDisplaced.cookedDisposition !== 'reset' &&
          rawDisplaced.cookedDisposition !== 'preserve'
        ) {
          return fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'INVALID_COOKED_DISPOSITION',
              message: "cookedDisposition must be 'reset' or 'preserve'.",
            },
          });
        }
        displacedInput = {
          action: rawDisplaced.action,
          expectedPlanToken: (rawDisplaced.expectedPlanToken as string | null | undefined) ?? null,
          cookedDisposition:
            (rawDisplaced.cookedDisposition as
              MoveHostingDisplacedDto['cookedDisposition'] | undefined) ?? null,
        };
      }

      if (
        body.cookedDisposition !== undefined &&
        body.cookedDisposition !== null &&
        body.cookedDisposition !== 'reset' &&
        body.cookedDisposition !== 'preserve'
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_COOKED_DISPOSITION',
            message: "cookedDisposition must be 'reset' or 'preserve'.",
          },
        });
      }

      const occasion = hostingOccasions.get(id);
      if (!occasion) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }

      const actingMemberId = await resolveActingMemberId(route);
      const mutationKey = `move-date:${id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        const cached = hostingMutationOutcomes.get(mutationKey) as {
          displacedDestinationDate: string | null;
        };
        const replayResult: MoveHostingDateResultDto = {
          overview: buildHostingOverview(occasion, actingMemberId),
          displacedDestinationDate: cached.displacedDestinationDate as any,
        };
        return fulfill(route, { status: 200, json: { data: replayResult } });
      }

      if (occasion.status === 'cancelled') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CANCELLED',
            message: 'Cancelled hosting occasions cannot be moved.',
            currentStatus: 'cancelled',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const newDate = body.date;
      const oldDate = occasion.supperDate;
      if (newDate === oldDate) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'SAME_DATE',
            message: 'Choose a different date.',
          },
        });
      }

      const targetOccasion = [...hostingOccasions.values()].find(
        (occ) => occ.id !== occasion.id && occ.supperDate === newDate && occ.status !== 'cancelled'
      );
      if (targetOccasion || scheduleEntries.get(newDate)?.plan?.kind === 'hosting') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'TARGET_DATE_HAS_OCCASION',
            message: 'There is already a hosting occasion on that date.',
            occasionId: targetOccasion?.id ?? null,
            occasionTitle: targetOccasion ? hostingDisplayTitle(targetOccasion.title) : null,
          },
        });
      }

      const targetEntry = scheduleEntries.get(newDate);
      const targetOccupied = Boolean(targetEntry && targetEntry.plan?.kind !== 'empty');
      if (targetOccupied) {
        if (
          !displacedInput ||
          (displacedInput.expectedPlanToken != null &&
            removalToken(newDate, targetEntry!) !== displacedInput.expectedPlanToken)
        ) {
          return fulfill(route, {
            status: 409,
            json: {
              status: 409,
              code: 'TARGET_DATE_OCCUPIED',
              message: !displacedInput
                ? 'Target date already has a supper plan.'
                : 'Target date supper plan changed. Refresh and try again.',
            },
          });
        }
      } else if (displacedInput?.expectedPlanToken != null) {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'TARGET_DATE_OCCUPIED',
            message: 'Target date supper plan changed. Refresh and try again.',
          },
        });
      }

      const isAnchoredForDisplaced = (d: string): boolean => {
        if (d === oldDate) return false;
        if (d === newDate) return true;
        return isAnchoredScheduleDate(d);
      };
      const isOccupiedForDisplaced = (d: string): boolean => {
        if (d === oldDate) return false;
        if (d === newDate) return true;
        return scheduleEntries.has(d) || isActiveHostingDate(d);
      };

      let displacedDestinationDate: string | null = null;
      const changedDates = new Set<string>([oldDate, newDate]);
      let pendingTomorrow: {
        landingDate: string;
        movableChain: Array<{ fromDate: string; toDate: string; entry: MockScheduleEntry }>;
        displacedEntry: MockScheduleEntry;
      } | null = null;
      let pendingNextWeek: {
        destDate: string;
        movedEntry: MockScheduleEntry;
      } | null = null;

      if (targetOccupied && targetEntry && displacedInput) {
        if (displacedInput.action === 'tomorrow') {
          let cursor = addDays(newDate, 1);
          while (isAnchoredForDisplaced(cursor)) {
            cursor = addDays(cursor, 1);
          }
          const landingDate = cursor;
          const movableChain: Array<{
            fromDate: string;
            toDate: string;
            entry: MockScheduleEntry;
          }> = [];
          let scan = landingDate;
          while (scan !== oldDate && scheduleEntries.has(scan) && !isAnchoredForDisplaced(scan)) {
            const entry = scheduleEntries.get(scan)!;
            let nextSlot = addDays(scan, 1);
            while (isAnchoredForDisplaced(nextSlot)) {
              nextSlot = addDays(nextSlot, 1);
            }
            movableChain.push({ fromDate: scan, toDate: nextSlot, entry });
            scan = nextSlot;
          }
          const displacedHasRecipe = dayRecipe(targetEntry) != null;
          if (
            targetEntry.status === 4 ||
            (displacedHasRecipe && targetEntry.status === 2) ||
            movableChain.some((step) => step.entry.status === 2 || step.entry.status === 4)
          ) {
            return fulfill(route, {
              status: 409,
              json: {
                status: 409,
                code: 'DISPLACED_BLOCKED',
                message:
                  'A cooked or awaiting-consensus meal blocks moving the displaced supper to tomorrow.',
              },
            });
          }
          displacedDestinationDate = landingDate;
          pendingTomorrow = {
            landingDate,
            movableChain,
            displacedEntry: targetEntry,
          };
          changedDates.add(landingDate);
          for (const step of movableChain) {
            changedDates.add(step.fromDate);
            changedDates.add(step.toDate);
          }
        } else if (displacedInput.action === 'next_week') {
          if (targetEntry.status === 4) {
            return fulfill(route, {
              status: 409,
              json: {
                status: 409,
                code: 'DISPLACED_BLOCKED',
                message: 'Meals awaiting consensus cannot be deferred.',
              },
            });
          }
          let dest = addDays(mondayOf(newDate), 7);
          while (isOccupiedForDisplaced(dest)) {
            dest = addDays(dest, 1);
          }
          let movedEntry: MockScheduleEntry;
          if (targetEntry.plan?.kind === 'meal') {
            const wasCooked = targetEntry.status === 2;
            const sourceDishes: Array<{ role: string; recipe: any; preparation?: any }> =
              Array.isArray((targetEntry.plan as any).dishes)
                ? (targetEntry.plan as any).dishes
                : [];
            const hasAnyPrepared =
              wasCooked || sourceDishes.some((dish) => dish.preparation != null);
            const preservePrepared =
              hasAnyPrepared && displacedInput.cookedDisposition === 'preserve';
            const preserveCooked = wasCooked && preservePrepared;
            movedEntry = {
              plan: {
                kind: 'meal',
                dishes: sourceDishes.map((dish) => ({
                  ...dish,
                  preparation: preservePrepared ? (dish.preparation ?? null) : null,
                })),
              } as SupperPlanDto,
              status: preserveCooked ? 2 : 0,
              ...(preserveCooked && targetEntry.preparation
                ? { preparation: targetEntry.preparation }
                : {}),
            };
          } else {
            movedEntry = {
              plan: structuredClone(targetEntry.plan),
              status: targetEntry.status,
            };
          }
          if (entryIds.has(targetEntry)) {
            entryIds.set(movedEntry, entryIds.get(targetEntry)!);
          }
          displacedDestinationDate = dest;
          pendingNextWeek = { destDate: dest, movedEntry };
          changedDates.add(dest);
        } else if (displacedInput.action === 'drop') {
          displacedDestinationDate = null;
        }
      }

      // Apply all mutations atomically now that validation & conflict checks passed.
      const oldEntry = scheduleEntries.get(oldDate);
      scheduleEntries.delete(oldDate);
      scheduleEntries.delete(newDate);

      if (pendingTomorrow) {
        for (const step of [...pendingTomorrow.movableChain].reverse()) {
          scheduleEntries.set(step.toDate, step.entry);
          scheduleEntries.delete(step.fromDate);
        }
        scheduleEntries.set(pendingTomorrow.landingDate, pendingTomorrow.displacedEntry);
      } else if (pendingNextWeek) {
        scheduleEntries.set(pendingNextWeek.destDate, pendingNextWeek.movedEntry);
      }

      occasion.supperDate = newDate;
      occasion.version++;
      // Note: NEVER overwrite participant.issuedForDate here. Participants whose links were
      // issued/opened before the move keep their original issuedForDate and see dateChanged: true.

      const hostWasCooked = oldEntry?.status === 2;
      const hostHadPreparedDishes = occasion.dishes.some((dish) => dish.preparation != null);
      const hostHasAnyPrepared = hostWasCooked || hostHadPreparedDishes;
      const preserveHostPrepared = hostHasAnyPrepared && body.cookedDisposition === 'preserve';
      const preserveHostCooked = hostWasCooked && preserveHostPrepared;
      if (hostHasAnyPrepared && !preserveHostPrepared) {
        occasion.dishes = occasion.dishes.map((dish) => ({
          ...dish,
          preparation: null,
        }));
      }

      const movedHostingEntry: MockScheduleEntry = {
        plan: buildHostingPlan(occasion) as unknown as SupperPlanDto,
        status: preserveHostCooked ? 2 : 0,
        ...(preserveHostCooked && oldEntry?.preparation
          ? { preparation: oldEntry.preparation }
          : {}),
      };
      if (oldEntry && entryIds.has(oldEntry)) {
        entryIds.set(movedHostingEntry, entryIds.get(oldEntry)!);
      }
      scheduleEntries.set(newDate, movedHostingEntry);

      const headcount = Math.max(
        1,
        occasion.participants.filter((p) => p.active && p.included).length
      );
      servingMock.syncHostingDate(oldDate, null);
      servingMock.syncHostingDate(newDate, headcount);
      const changedDateList = [...changedDates];
      servingMock.calendarChanged(changedDateList, refMonday);

      scheduleRevision++;
      hostingMutationOutcomes.set(mutationKey, { displacedDestinationDate });

      const resultDto: MoveHostingDateResultDto = {
        overview: buildHostingOverview(occasion, actingMemberId),
        displacedDestinationDate: displacedDestinationDate as any,
      };
      await fulfill(route, {
        status: 200,
        json: { data: resultDto },
      });

      const affectedWeekOffsets = [
        ...new Set(
          changedDateList.map((d) =>
            Math.round(
              (Date.parse(`${mondayOf(d)}T00:00:00Z`) - Date.parse(`${refMonday}T00:00:00Z`)) /
                (7 * 86400000)
            )
          )
        ),
      ].sort((a, b) => a - b);
      const defaultNewWeekOffset = Math.round(
        (Date.parse(`${mondayOf(occasion.supperDate)}T00:00:00Z`) -
          Date.parse(`${scheduleCalendar.referenceWeekStartDate}T00:00:00Z`)) /
          (7 * 86400000)
      );
      await emitHostingUpdated(occasion, true);
      for (const offset of affectedWeekOffsets) {
        if (
          refMonday === scheduleCalendar.referenceWeekStartDate &&
          offset === defaultNewWeekOffset
        ) {
          continue;
        }
        await emitSchedule(offset, refMonday);
      }
    });

    // 6. GET /api/hosting/guest/{token}
    await page.route('**/api/hosting/guest/*', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 5 || segments[3] !== 'guest') return route.fallback();
      if (route.request().method() !== 'GET') return route.fallback();
      const headers = hostingRequestHeaders(route);
      if (headers['x-hosting-grant'] !== undefined) {
        return fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'GRANT_NOT_ALLOWED',
            message: 'Borrowed-turn grants cannot read guest invitations.',
          },
        });
      }

      const token = decodeURIComponent(segments[4] ?? '');
      const record = hostingGuestTokens.get(token);
      const occasion = record ? hostingOccasions.get(record.occasionId) : undefined;
      const participant =
        record && occasion
          ? occasion.participants.find((p) => p.id === record.participantId)
          : undefined;

      const isNotActive =
        !record ||
        !occasion ||
        !participant ||
        !participant.active ||
        !isLiveHouseholdParticipant(participant) ||
        participant.tokenVersion !== record.tokenVersion ||
        (participant.kind === 'household' && !participant.included);

      if (isNotActive) {
        const view: HostingGuestViewDto = {
          state: 'expired',
          expiredReason: 'notActive',
          occasion: {
            title: occasion ? hostingDisplayTitle(occasion.title) : "We're hosting",
            supperDate: (occasion ? occasion.supperDate : scheduleCalendar.today) as any,
            dateChanged: false,
          },
          me: {
            name: participant ? liveParticipantName(participant) : '',
            dietaryRestrictions: null,
            hasVoted: false,
            hasCompletedOnce: false,
          },
          dishes: [],
          newDishIds: [],
          otherGuests: [],
          menu: null,
        };
        return fulfill(route, { status: 200, json: { data: view } });
      }

      if (occasion.status === 'cancelled') {
        const view: HostingGuestViewDto = {
          state: 'expired',
          expiredReason: 'cancelled',
          occasion: {
            title: hostingDisplayTitle(occasion.title),
            supperDate: occasion.supperDate as any,
            dateChanged: Boolean(
              participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
            ),
          },
          me: {
            name: liveParticipantName(participant),
            dietaryRestrictions: participant.dietaryRestrictions,
            hasVoted: false,
            hasCompletedOnce: participant.completedAt != null,
          },
          dishes: [],
          newDishIds: [],
          otherGuests: [],
          menu: null,
        };
        return fulfill(route, { status: 200, json: { data: view } });
      }

      if (scheduleCalendar.today > occasion.supperDate) {
        const view: HostingGuestViewDto = {
          state: 'expired',
          expiredReason: 'supperPassed',
          occasion: {
            title: hostingDisplayTitle(occasion.title),
            supperDate: occasion.supperDate as any,
            dateChanged: Boolean(
              participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
            ),
          },
          me: {
            name: liveParticipantName(participant),
            dietaryRestrictions: participant.dietaryRestrictions,
            hasVoted: false,
            hasCompletedOnce: participant.completedAt != null,
          },
          dishes: [],
          newDishIds: [],
          otherGuests: [],
          menu: null,
        };
        return fulfill(route, { status: 200, json: { data: view } });
      }

      let openedNow = false;
      if (participant.firstOpenedAt == null) {
        participant.firstOpenedAt = new Date().toISOString();
        occasion.version++;
        openedNow = true;
      }
      if (participant.issuedForDate == null) {
        participant.issuedForDate = occasion.supperDate;
      }

      const live = liveShortlistOf(occasion);
      const participantVotes = occasion.votes[participant.id] ?? {};
      const hasVoted = live.some((item) => participantVotes[item.recipeId] != null);
      const newDishIds =
        participant.completedAt != null
          ? live
              .filter((item) => participantVotes[item.recipeId] == null)
              .map((item) => item.recipeId as any)
          : [];
      const otherGuests = occasion.participants
        .filter((p) => p.kind === 'guest' && p.active && p.id !== participant.id)
        .map((p) => ({
          participantId: p.id as any,
          name: p.name,
          voted: hostingParticipantStatus(occasion, p) === 'voted',
        }));

      if (occasion.status === 'chosen') {
        const rawDishes =
          occasion.dishes.length > 0
            ? occasion.dishes
            : occasion.chosenRecipeId
              ? [buildHostingSupperDish(occasion.chosenRecipeId)]
              : live[0]?.recipeId
                ? [buildHostingSupperDish(live[0].recipeId)]
                : [];
        const menuDishes: HostingGuestMenuDishDto[] = rawDishes
          .filter((d) => d.recipe?.id && isKnownRecipe(String(d.recipe.id)))
          .map((d) => {
            const recipe = resolveHostingRecipe(String(d.recipe!.id));
            return {
              recipeId: recipe.recipeId as any,
              role: (d.role ?? 'main') as HostingGuestMenuDishDto_role,
              title: recipe.title,
              description: recipe.description,
              heroUrl: recipe.heroUrl,
              ingredientLines: recipe.ingredientLines,
            };
          });
        const headlineMenuDish = menuDishes[0] ?? null;
        const view: HostingGuestViewDto = {
          state: 'menuReveal',
          expiredReason: null,
          occasion: {
            title: hostingDisplayTitle(occasion.title),
            supperDate: occasion.supperDate as any,
            dateChanged: Boolean(
              participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
            ),
          },
          me: {
            name: liveParticipantName(participant),
            dietaryRestrictions: participant.dietaryRestrictions,
            hasVoted,
            hasCompletedOnce: participant.completedAt != null,
          },
          dishes: [],
          newDishIds: [],
          otherGuests,
          menu: headlineMenuDish
            ? {
                recipeId: headlineMenuDish.recipeId,
                title: headlineMenuDish.title,
                description: headlineMenuDish.description,
                heroUrl: headlineMenuDish.heroUrl,
                ingredientLines: headlineMenuDish.ingredientLines,
                dishes: menuDishes,
              }
            : null,
        };
        await fulfill(route, { status: 200, json: { data: view } });
      } else {
        const dishes: HostingGuestDishDto[] = live.map((item) => {
          const recipe = resolveHostingRecipe(item.recipeId);
          return {
            recipeId: item.recipeId as any,
            title: recipe.title,
            description: recipe.description,
            heroUrl: recipe.heroUrl,
            ingredientLines: recipe.ingredientLines,
            myVote: (participantVotes[item.recipeId] ?? null) as any,
          };
        });
        const view: HostingGuestViewDto = {
          state: 'voting',
          expiredReason: null,
          occasion: {
            title: hostingDisplayTitle(occasion.title),
            supperDate: occasion.supperDate as any,
            dateChanged: Boolean(
              participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
            ),
          },
          me: {
            name: liveParticipantName(participant),
            dietaryRestrictions: participant.dietaryRestrictions,
            hasVoted,
            hasCompletedOnce: participant.completedAt != null,
          },
          dishes,
          newDishIds,
          otherGuests,
          menu: null,
        };
        await fulfill(route, { status: 200, json: { data: view } });
      }

      if (openedNow) {
        await emitHostingUpdated(occasion, false);
      }
    });

    // 7. PUT /api/hosting/guest/{token}/votes/{recipeId}
    await page.route('**/api/hosting/guest/*/votes/*', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 7 || segments[3] !== 'guest' || segments[5] !== 'votes') {
        return route.fallback();
      }
      if (route.request().method() !== 'PUT') return route.fallback();
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const token = decodeURIComponent(segments[4] ?? '');
      const recipeId = segments[6] ?? '';
      const body = route.request().postDataJSON() as {
        vote?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !hostingUuidPattern.test(recipeId) ||
        !body ||
        (body.vote !== 'like' && body.vote !== 'pass') ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_VOTE',
            message: 'Valid vote and mutationId are required.',
          },
        });
      }

      const ownerResolution = resolveGuestOwnerToken(token);
      if (!ownerResolution.ok) {
        return fulfill(route, { status: 410, json: ownerResolution.json });
      }
      const { occasion, owner } = ownerResolution;

      const headers = hostingRequestHeaders(route);
      const grantHeader = headers['x-hosting-grant'];
      const isBorrowedTurn = grantHeader !== undefined;
      let participant = owner;
      if (isBorrowedTurn) {
        const target = resolveHandoffGrant(occasion, owner, grantHeader);
        if (!target) {
          return fulfill(route, {
            status: 403,
            json: {
              status: 403,
              code: 'INVALID_HANDOFF_GRANT',
              message: 'Invalid or expired borrowed-turn grant.',
            },
          });
        }
        participant = target;
      }

      if (occasion.status === 'chosen') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CHOSEN',
            message: 'The menu is already set.',
            currentStatus: 'chosen',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const live = liveShortlistOf(occasion);
      const shortlistItem = live.find(
        (item) => item.recipeId.toLowerCase() === recipeId.toLowerCase()
      );
      if (!shortlistItem) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'DISH_NOT_ON_SHORTLIST',
            message: 'Dish is not on the shortlist.',
          },
        });
      }

      const mutationKey = `vote:${occasion.id}:${participant.id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: hostingMutationOutcomes.get(mutationKey) as HostingGuestVoteResultDto },
        });
      }

      if (!isBorrowedTurn) {
        if (participant.firstOpenedAt == null) {
          participant.firstOpenedAt = new Date().toISOString();
        }
        if (participant.issuedForDate == null) {
          participant.issuedForDate = occasion.supperDate;
        }
      }

      const participantVotes = (occasion.votes[participant.id] ??= {});
      const prevStatus = hostingParticipantStatus(occasion, participant);
      participantVotes[shortlistItem.recipeId] = body.vote;
      if (
        live.length > 0 &&
        live.every((item) => participantVotes[item.recipeId] != null) &&
        participant.completedAt == null
      ) {
        participant.completedAt = new Date().toISOString();
      }
      const nextStatus = hostingParticipantStatus(occasion, participant);
      const scheduleChanged = prevStatus !== nextStatus;
      occasion.version++;
      if (scheduleChanged) {
        scheduleRevision++;
        syncHostingScheduleEntry(occasion);
      }

      const resultDto: HostingGuestVoteResultDto = {
        recipeId: shortlistItem.recipeId as any,
        vote: body.vote as any,
        hasCompletedOnce: participant.completedAt != null,
      };
      hostingMutationOutcomes.set(mutationKey, resultDto);

      await fulfill(route, { status: 200, json: { data: resultDto } });
      await emitHostingUpdated(occasion, scheduleChanged);
    });

    // 8. PUT /api/hosting/guest/{token}/dietary-restrictions
    await page.route('**/api/hosting/guest/*/dietary-restrictions', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (
        segments.length !== 6 ||
        segments[3] !== 'guest' ||
        segments[5] !== 'dietary-restrictions'
      ) {
        return route.fallback();
      }
      if (route.request().method() !== 'PUT') return route.fallback();
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const token = decodeURIComponent(segments[4] ?? '');
      const body = route.request().postDataJSON() as {
        dietaryRestrictions?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DIETARY_RESTRICTIONS',
            message: 'Dietary restrictions must be a string.',
          },
        });
      }
      const note =
        typeof body.dietaryRestrictions === 'string'
          ? body.dietaryRestrictions.trim() || null
          : null;
      if (note && [...note].length > 200) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'DIETARY_TOO_LONG',
            message: 'Keep dietary restrictions under 200 characters.',
          },
        });
      }

      const ownerResolution = resolveGuestOwnerToken(token);
      if (!ownerResolution.ok) {
        return fulfill(route, { status: 410, json: ownerResolution.json });
      }
      const { occasion, owner } = ownerResolution;

      const headers = hostingRequestHeaders(route);
      const grantHeader = headers['x-hosting-grant'];
      const isBorrowedTurn = grantHeader !== undefined;
      let target = owner;
      if (isBorrowedTurn) {
        const resolvedTarget = resolveHandoffGrant(occasion, owner, grantHeader);
        if (!resolvedTarget) {
          return fulfill(route, {
            status: 403,
            json: {
              status: 403,
              code: 'INVALID_HANDOFF_GRANT',
              message: 'Invalid or expired borrowed-turn grant.',
            },
          });
        }
        if (occasion.status !== 'open') {
          return fulfill(route, {
            status: 409,
            json: {
              status: 409,
              code: 'OCCASION_CHOSEN',
              message: 'The menu is already set.',
              currentStatus: occasion.status,
              occasionId: occasion.id,
              occasionTitle: hostingDisplayTitle(occasion.title),
            },
          });
        }
        target = resolvedTarget;
      }

      const mutationKey = `guest-dietary:${occasion.id}:${target.id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: {
            data: hostingMutationOutcomes.get(mutationKey) as HostingGuestDietaryResultDto,
          },
        });
      }

      if (
        isBorrowedTurn &&
        target.dietaryRestrictions != null &&
        target.dietaryRestrictions !== ''
      ) {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'DIETARY_ALREADY_RECORDED',
            message: 'Dietary restrictions are already recorded for this guest.',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      target.dietaryRestrictions = note;
      target.dietaryRestrictionsFrom = null;
      target.dietaryRestrictionsUpdatedAt = note ? new Date().toISOString() : null;
      occasion.version++;

      const resultDto: HostingGuestDietaryResultDto = {
        dietaryRestrictions: target.dietaryRestrictions,
      };
      hostingMutationOutcomes.set(mutationKey, resultDto);

      await fulfill(route, { status: 200, json: { data: resultDto } });
      await emitHostingUpdated(occasion, false);
    });

    // 9. POST /api/hosting/guest/{token}/handoff
    await page.route('**/api/hosting/guest/*/handoff', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 6 || segments[3] !== 'guest' || segments[5] !== 'handoff') {
        return route.fallback();
      }
      if (route.request().method() !== 'POST') return route.fallback();
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const headers = hostingRequestHeaders(route);
      if (headers['x-hosting-grant'] !== undefined) {
        return fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'HANDOFF_FORBIDDEN_WITH_GRANT',
            message: 'Handoff cannot be initiated from a borrowed-turn grant.',
          },
        });
      }

      const token = decodeURIComponent(segments[4] ?? '');
      const body = route.request().postDataJSON() as {
        participantId?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.participantId !== 'string' ||
        !hostingUuidPattern.test(body.participantId) ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_HANDOFF',
            message: 'Valid participantId and mutationId are required.',
          },
        });
      }

      const ownerResolution = resolveGuestOwnerToken(token);
      if (!ownerResolution.ok) {
        return fulfill(route, { status: 410, json: ownerResolution.json });
      }
      const { occasion, owner } = ownerResolution;

      if (occasion.status !== 'open') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CHOSEN',
            message: 'The menu is already set.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const mutationKey = `handoff:${occasion.id}:${owner.id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 200,
          json: { data: hostingMutationOutcomes.get(mutationKey) as HostingHandoffGrantDto },
        });
      }

      const target = occasion.participants.find(
        (p) => p.id.toLowerCase() === (body.participantId as string).toLowerCase() && p.active
      );
      if (!target) {
        return fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'PARTICIPANT_NOT_FOUND',
            message: 'Target guest not found.',
          },
        });
      }
      if (target.kind === 'household') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'HANDOFF_HOUSEHOLD_MEMBER',
            message: 'Cannot pass the phone to a household member.',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }
      if (target.id === owner.id) {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'HANDOFF_SELF',
            message: 'You are already voting as this guest.',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }
      if (hostingParticipantStatus(occasion, target) === 'voted') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'TARGET_ALREADY_VOTED',
            message: 'This guest has already voted on all dishes.',
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const grantDto = issueHandoffGrantForTarget(occasion, owner, target);
      hostingMutationOutcomes.set(mutationKey, grantDto);
      return fulfill(route, { status: 200, json: { data: grantDto } });
    });

    // 10. POST /api/hosting/guest/{token}/plus-ones
    await page.route('**/api/hosting/guest/*/plus-ones', async (route) => {
      const segments = hostingRelSegments(route.request().url());
      if (segments.length !== 6 || segments[3] !== 'guest' || segments[5] !== 'plus-ones') {
        return route.fallback();
      }
      if (route.request().method() !== 'POST') return route.fallback();
      if (!checkHostingDemoGeneration(route)) return rejectStaleDemoGeneration(route);

      const headers = hostingRequestHeaders(route);
      if (headers['x-hosting-grant'] !== undefined) {
        return fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'PLUS_ONE_FORBIDDEN_WITH_GRANT',
            message: 'Plus-ones cannot be created from a borrowed-turn grant.',
          },
        });
      }

      const token = decodeURIComponent(segments[4] ?? '');
      const body = route.request().postDataJSON() as {
        name?: unknown;
        dietaryRestrictions?: unknown;
        mutationId?: unknown;
      } | null;

      if (
        !body ||
        typeof body.mutationId !== 'string' ||
        !hostingUuidPattern.test(body.mutationId)
      ) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_MUTATION_ID',
            message: 'Valid mutationId is required.',
          },
        });
      }

      const rawName = typeof body.name === 'string' ? body.name.trim() : '';
      const nameLen = [...rawName].length;
      if (nameLen < 1 || nameLen > 60) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_GUEST_NAME',
            message: 'Enter a name (1-60 characters)',
          },
        });
      }

      if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DIETARY_RESTRICTIONS',
            message: 'Dietary restrictions must be a string.',
          },
        });
      }
      const note =
        typeof body.dietaryRestrictions === 'string'
          ? body.dietaryRestrictions.trim() || null
          : null;
      if (note && [...note].length > 200) {
        return fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'DIETARY_TOO_LONG',
            message: 'Keep dietary restrictions under 200 characters.',
          },
        });
      }

      const ownerResolution = resolveGuestOwnerToken(token);
      if (!ownerResolution.ok) {
        return fulfill(route, { status: 410, json: ownerResolution.json });
      }
      const { occasion, owner } = ownerResolution;

      if (occasion.status !== 'open') {
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CHOSEN',
            message: 'The menu is already set.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const mutationKey = `plus-one:${occasion.id}:${owner.id}:${body.mutationId}`;
      if (hostingMutationOutcomes.has(mutationKey)) {
        return fulfill(route, {
          status: 201,
          json: { data: hostingMutationOutcomes.get(mutationKey) as HostingHandoffGrantDto },
        });
      }

      const lowered = rawName.toLowerCase();
      const duplicate = occasion.participants.find(
        (p) => p.active && liveParticipantName(p).trim().toLowerCase() === lowered
      );
      if (duplicate) {
        const dupName = liveParticipantName(duplicate).trim();
        return fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'DUPLICATE_PARTICIPANT_NAME',
            message: `${dupName} is already on the list`,
            occasionId: occasion.id,
            occasionTitle: hostingDisplayTitle(occasion.title),
          },
        });
      }

      const now = Date.now();
      const throttleKey = `${occasion.id}:${owner.id}`;
      const timestamps = (plusOneCreationTimes.get(throttleKey) ?? []).filter(
        (t) => t > now - PLUS_ONE_THROTTLE_WINDOW_MS
      );
      if (timestamps.length >= PLUS_ONE_THROTTLE_LIMIT) {
        plusOneCreationTimes.set(throttleKey, timestamps);
        const retryAfter = Math.max(
          1,
          Math.ceil((timestamps[0]! + PLUS_ONE_THROTTLE_WINDOW_MS - now) / 1000)
        );
        return fulfill(route, {
          status: 429,
          headers: { 'Retry-After': String(retryAfter) },
          json: {
            status: 429,
            code: 'PLUS_ONE_THROTTLED',
            message: 'Slow down — try again in a moment',
          },
        });
      }
      timestamps.push(now);
      plusOneCreationTimes.set(throttleKey, timestamps);

      const plusOne: MockHostingParticipant = {
        id: allocateParticipantId(
          usedParticipantIds.has(MOCK_IDS.HOSTING_PARTICIPANT_PLUS_ONE)
            ? null
            : MOCK_IDS.HOSTING_PARTICIPANT_PLUS_ONE
        ),
        kind: 'guest',
        familyMemberId: null,
        name: rawName,
        included: true,
        addedBy: owner.id,
        active: true,
        tokenVersion: 1,
        firstOpenedAt: null,
        issuedForDate: null,
        completedAt: null,
        dietaryRestrictions: note,
        dietaryRestrictionsFrom: null,
        dietaryRestrictionsUpdatedAt: note ? new Date().toISOString() : null,
      };
      occasion.participants.push(plusOne);
      occasion.version++;
      scheduleRevision++;
      syncHostingScheduleEntry(occasion);
      syncOccasionPortions(occasion);

      const grantDto = issueHandoffGrantForTarget(occasion, owner, plusOne);
      hostingMutationOutcomes.set(mutationKey, grantDto);

      await fulfill(route, { status: 201, json: { data: grantDto } });
      await emitHostingUpdated(occasion, true);
    });

    // Register last so demo POST refusal precedes ordinary stateful mutations.
    if (recoveryOptions.demoMode) {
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
          return fulfill(route, {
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
    if (recoveryOptions.demoMode) {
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
          request.headers()['x-demo-generation'] !== generation()
        )
          return fulfill(route, {
            status: 412,
            json: {
              status: 412,
              code: 'DEMO_RESET_REQUIRED',
              message: 'The demo has reset. Refresh before continuing.',
              generation: generation(),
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
      if (recoveryOptions.bootstrapStatus === 401 || !hasAccess) {
        return fulfill(route, {
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Household authorization required.' }),
        });
      }

      if (recoveryOptions.bootstrapBusy || recoveryOptions.bootstrapStatus === 503) {
        return fulfill(route, {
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

      let resolvedMembers: any[] = familyMembers;
      let resolvedFlags: any[] = [];
      let resolvedDemoMode = Boolean(recoveryOptions.demoMode);
      let resolvedWeek0: any = null;
      let resolvedSession: any = readSession();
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
          return fulfill(route, {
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
              ...scheduleCalendar,
              referenceWeekStartDate: scheduleCalendar.referenceWeekStartDate,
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
          const fallbackWeek0 = makeSchedule(0, scheduleCalendar.referenceWeekStartDate);
          servingMock.decorateSchedule(fallbackWeek0);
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
            resolvedActiveGoto = gotoItems.find((i) => i.status === 'ready') ?? null;
          }
        }
      } else {
        const fallbackWeek0 = makeSchedule(0, scheduleCalendar.referenceWeekStartDate);
        servingMock.decorateSchedule(fallbackWeek0);
        resolvedWeek0 = fallbackWeek0;
        const currentMemberIdPreview = requestedMemberId
          ? (resolvedMembers.find(
              (m) => String(m?.id ?? '').toLowerCase() === requestedMemberId.toLowerCase()
            )?.id ?? null)
          : null;
        if (currentMemberIdPreview && shouldLoadActiveGoto(resolvedWeek0)) {
          resolvedActiveGoto = gotoItems.find((i) => i.status === 'ready') ?? null;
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

      return fulfill(route, {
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

    return { ...servingMock, readFamilyCount, groceryRows, seedHostingOccasion };
  });
}

// ---------------------------------------------------------------------------
// SSE mock helpers — exported for per-test overrides
// ---------------------------------------------------------------------------
//
// All helpers override the /api/stream route for the given page. They always
// emit the `connected` event first (with the default 7-day empty schedule),
// then the target event, in a single body string. This satisfies the
// EventSource contract: the client receives the snapshot before any push.
//
// BS-10 REMINDER: route.fulfill() closes the connection. EventSource will
// reconnect automatically. Tests must assert on DOM state (via waitFor),
// not on connection state. The reconnect loop is harmless — every reconnect
// receives the same `connected` event.

/**
 * Mocks the SSE stream to emit a `slot_updated` event after the initial
 * `connected` snapshot. Use this to simulate a recipe being assigned or
 * removed from a specific day slot.
 *
 * @param page - Playwright Page instance
 * @param slotUpdate - The slot update payload: date (YYYY-MM-DD), recipe (or null), status
 */
export async function mockSseWithSlotUpdate(
  page: Page,
  slotUpdate: {
    date: string;
    plan?: SupperPlanDto;
    recipe?: ScheduleRecipeDto | null;
    status: number;
    nonCooking?: { kind?: string | null; customLabel?: string | null } | null;
    occurrenceId?: string | null;
    preparation?: unknown;
    revision?: number;
  }
): Promise<void> {
  const { recipe: legacyRecipe, nonCooking: legacyNonCooking, ...wireFields } = slotUpdate;
  const plan =
    slotUpdate.plan ??
    deriveSupperPlan({
      recipe: legacyRecipe ?? planHeadlineRecipe(slotUpdate.plan),
      status: slotUpdate.status,
      nonCooking: legacyNonCooking,
    });
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(),
        buildSseFrame('slot_updated', {
          type: 'slot_updated',
          revision: slotUpdate.revision ?? 1,
          ...wireFields,
          plan,
        }),
      ]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `week_updated` event after the initial
 * `connected` snapshot. Use this to simulate a full week snapshot push
 * (e.g. after lock, voting open, or move).
 *
 * Returns a `triggerWeekUpdated` function. Call it *after* `page.goto()`
 * and after a stable element is visible — this guarantees useScheduleStream
 * is mounted and `window.__sseSource` is set before the event fires,
 * eliminating the mount-race that caused flaky failures on CI.
 *
 * @param page - Playwright Page instance
 * @param schedule - The full ScheduleDays snapshot to push
 * @returns triggerWeekUpdated - call after page navigation to fire the event
 */
export async function mockSseWithWeekUpdate(
  page: Page,
  schedule: ScheduleDays
): Promise<{ triggerWeekUpdated: () => Promise<void> }> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([buildConnectedEvent()]),
    });
  });

  const triggerWeekUpdated = async () => {
    const payloadSchedule = syncSchedulePlans({
      ...schedule,
      revision: schedule.revision ?? 1,
      days: schedule.days?.map((day) => syncDayPlan({ ...day })),
    });
    await page.evaluate(
      (sched) => {
        const source = (window as unknown as Record<string, EventSource>).__sseSource;
        if (!source) throw new Error('__sseSource not found — useScheduleStream not mounted yet');
        const event = new MessageEvent('week_updated', {
          data: JSON.stringify({ type: 'week_updated', schedule: sched }),
        });
        source.dispatchEvent(event);
      },
      payloadSchedule as unknown as Record<string, unknown>
    );
  };

  return { triggerWeekUpdated };
}

/**
 * Mocks the SSE stream to emit a `fill_the_gap_invalidated` event after the
 * initial `connected` snapshot. Use this to simulate a recipe being assigned
 * or removed, invalidating any open Quick Find modal's suggestion list.
 *
 * @param page - Playwright Page instance
 * @param weekOffset - The week offset that was invalidated (defaults to 0)
 */
export async function mockSseWithFillTheGapInvalidated(page: Page, weekOffset = 0): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(),
        buildSseFrame('fill_the_gap_invalidated', {
          type: 'fill_the_gap_invalidated',
          weekOffset,
          weekStartDate: builders.scheduleDays(weekOffset).weekStartDate,
        }),
      ]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `recipe_ready` event after the initial
 * `connected` snapshot. Use this to simulate a GOTO recipe synthesis
 * completing — replaces the polling-based GOTO status check.
 *
 * The `connected` event is emitted first so the store is seeded before the
 * `recipe_ready` event arrives. Both frames are sent in a single body string
 * (BS-10: route.fulfill() closes the connection; EventSource reconnects, but
 * the UI state is already set from the first connection's events).
 *
 * @param page     - Playwright Page instance
 * @param recipeId - The recipe ID that has finished synthesis
 * @param readSchedule - Reads current saved state for each connection, including reconnects
 */
export async function mockSseWithRecipeReady(
  page: Page,
  recipeId: string,
  readSchedule: () => ScheduleDays = buildDefaultConnectedSchedule
): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(readSchedule()),
        buildSseFrame('recipe_ready', { type: 'recipe_ready', recipeId }),
      ]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `vote_updated` event after the initial
 * `connected` snapshot. Use this to simulate a family member voting on a
 * discovery recipe — triggers `hasFamilyInterest` update and re-ranking in
 * `discoveryStore.applyVoteUpdate`.
 *
 * @param page      - Playwright Page instance
 * @param recipeId  - The recipe ID that received the vote
 * @param voteCount - The new total vote count for the recipe
 */
export async function mockSseWithVoteUpdated(
  page: Page,
  recipeId: string,
  voteCount: number
): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(),
        buildSseFrame('vote_updated', { type: 'vote_updated', recipeId, voteCount }),
      ]),
    });
  });
}

/**
 * Hold a native SSE response until the caller has observed the loaded checklist.
 * The schedule GET owns initial state in this fixture; an unrelated empty
 * connected snapshot would overwrite its rows. Deliver one grocery frame only,
 * then answer reconnects with 204 so the finite response cannot replay state.
 */
export async function mockSseWithGroceryUpdated(
  page: Page,
  weekOffset: number,
  groceryState: Record<string, boolean>,
  groceryItems: import('../src/lib/api/generated/models').GroceryLineItemDto[]
): Promise<{ triggerGroceryUpdated: () => Promise<void> }> {
  let requested!: (route: Route) => void;
  const streamRequested = new Promise<Route>((resolve) => {
    requested = resolve;
  });
  let claimed = false;
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    if (claimed) return route.fulfill({ status: 204 });
    claimed = true;
    requested(route);
  });
  return {
    triggerGroceryUpdated: async () => {
      const route = await streamRequested;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body: buildSseFrame('grocery_updated', {
          type: 'grocery_updated',
          weekOffset,
          weekStartDate: builders.scheduleDays(weekOffset).weekStartDate,
          groceryState,
          groceryListVersion: '2',
          groceryItems,
        }),
      });
    },
  };
}

/** Stateful schedule boundary for non-cooking planner acceptance. */
export async function mockNonCookingSchedule(
  page: Page,
  schedule: import('../src/lib/api/generated/models').ScheduleDays
) {
  const occurrences = new Map<string, number>();
  let occurrenceSequence = 0;
  let nonCookingRevision = schedule.revision ?? 0;
  schedule.revision = nonCookingRevision;
  const refreshTokens = () => {
    for (const day of schedule.days ?? []) {
      if (!day.date) continue;
      Object.assign(day, syncDayPlan(day));
      delete (day as any).recipe;
      delete (day as any).nonCooking;
      const recipe = dayRecipe(day);
      if (recipe || day.status !== 0 || (day.plan && day.plan.kind !== 'empty')) {
        if (!occurrences.has(day.date)) occurrences.set(day.date, ++occurrenceSequence);
        day.occurrenceId ??=
          `${MOCK_IDS.SUPPER_OCCURRENCE.slice(0, -6)}${String(occurrences.get(day.date)).padStart(6, '0')}` as any;
        day.removalToken =
          'v1.' +
          createHash('sha256')
            .update(
              JSON.stringify({
                occurrence: occurrences.get(day.date),
                date: day.date,
                plan: day.plan,
                status: day.status,
              })
            )
            .digest('base64url');
      } else {
        day.removalToken = null;
        day.occurrenceId = null;
      }
    }
  };
  refreshTokens();
  await mockSseWithConnectedSchedule(page, schedule);
  await page.route('**/api/schedule**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const days = schedule.days ?? [];
    const date = url.pathname.match(/\/day\/([^/]+)\//)?.[1];
    const day = days.find((item) => item.date === date);
    if (url.pathname === '/api/schedule' && method === 'GET') {
      refreshTokens();
      await route.fulfill({ json: { data: schedule } });
      return;
    }
    if (url.pathname.endsWith('/smart-defaults')) {
      await route.fulfill({
        json: {
          data: {
            weekOffset: schedule.weekOffset,
            familySize: 3,
            consensusThreshold: 2,
            preSelectedRecipes: [],
            openSlots: days.flatMap((item, dayIndex) =>
              item.status !== 3 &&
              !dayRecipe(item) &&
              item.plan?.kind !== 'notCooking' &&
              item.plan?.kind !== 'mystery'
                ? [{ dayIndex }]
                : []
            ),
            consensusRecipesCount: 0,
          },
        },
      });
      return;
    }
    if (url.pathname.endsWith('/validate') && method === 'POST' && day) {
      if (dayRecipe(day)) {
        await route.fulfill({ status: 409, json: { status: 409, message: 'Day occupied' } });
        return;
      }
      const body = route.request().postDataJSON();
      day.status = body.status;
      const nextNonCooking = body.nonCooking ??
        planNonCooking(day.plan) ?? { kind: 'order_in', customLabel: null };
      day.plan = deriveSupperPlan({ recipe: null, status: day.status, nonCooking: nextNonCooking });
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({
        json: { data: { message: 'Day validated', mealMarkedCooked: false } },
      });
      return;
    }
    if (url.pathname.endsWith('/remove') && method === 'DELETE' && day) {
      refreshTokens();
      if (url.searchParams.has('expectedPlanToken')) {
        const expected = url.searchParams.get('expectedPlanToken')!;
        if (!/^v1\.[A-Za-z0-9_-]{43}$/.test(expected))
          return route.fulfill({ status: 400, json: { message: 'Invalid expectedPlanToken.' } });
        if (!day.removalToken || day.removalToken !== expected)
          return route.fulfill({ status: 409, json: { message: 'That supper plan changed.' } });
      }
      occurrences.delete(day.date!);
      day.occurrenceId = null;
      day.removalToken = null;
      day.status = 0;
      day.plan = { kind: 'empty' };
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({ status: 204 });
      return;
    }
    if (url.pathname.endsWith('/voting/open') && method === 'POST') {
      schedule.status = 1;
      schedule.locked = false;
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({ json: { data: { message: 'Voting opened' } } });
      return;
    }
    if (url.pathname.endsWith('/lock') && method === 'POST') {
      schedule.status = 2;
      schedule.locked = true;
      for (const item of days) if (item.status !== 3) item.status = 1;
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({ json: { data: { message: 'Schedule locked' } } });
      return;
    }
    if (url.pathname.endsWith('/move') && method === 'POST') {
      const body = route.request().postDataJSON();
      const source = days[body.fromIndex],
        target = days[body.toIndex];
      if (source && target) {
        Object.assign(source, syncDayPlan(source));
        Object.assign(target, syncDayPlan(target));
        delete (source as any).recipe;
        delete (source as any).nonCooking;
        delete (target as any).recipe;
        delete (target as any).nonCooking;
        for (const field of ['plan', 'status', 'occurrenceId'] as const) {
          const value = source[field];
          (source as any)[field] = target[field];
          (target as any)[field] = value;
        }
        schedule.revision = ++nonCookingRevision;
      }
      await route.fulfill({ json: { data: { message: 'Recipe moved' } } });
      return;
    }
    if (url.pathname.endsWith('/assign') && method === 'POST') {
      const body = route.request().postDataJSON();
      const target = days[body.dayIndex];
      if (target) {
        const assigned = builders.scheduleRecipe({ id: body.recipeId });
        target.status = 0;
        target.plan = deriveSupperPlan({ recipe: assigned, status: 0 });
        schedule.revision = ++nonCookingRevision;
      }
      await route.fulfill({
        json: { data: { message: 'Recipe assigned', displacedRecipe: null } },
      });
      return;
    }
    await route.fallback();
  });
  return schedule;
}

async function refuseDemoManagement(route: import('@playwright/test').Route) {
  return route.fulfill({
    status: 403,
    json: {
      status: 403,
      code: 'DEMO_MANAGEMENT_UNAVAILABLE',
      message:
        'Baseline capture and manual household restores are unavailable in Demo Mode. Demo resets run on the automatic schedule.',
    },
  });
}

/** Stateful serving boundary. Explicit refresh controls let tests model durable work without timers. */
export async function mockSupperServings(
  page: Page,
  scheduleFor: (offset: number, reference: string) => any,
  options: {
    delayed?: boolean;
    failRefresh?: boolean;
    knownRecipe?: {
      id: string;
      basis: number;
      quantity: number;
      ingredient: string;
      unit: string;
      source?: {
        ingredients: string[];
        supplies: { name: string; quantity: number; unitText: string | null }[];
      };
    };
    readFamilyCount: () => number;
    readRecipe?: (id: string) => RecipeDto;
    bumpRevision?: () => number;
    rowState?: ReturnType<typeof createGroceryRowState>;
    checkState?: {
      read: (week: string) => Record<string, boolean>;
      write: (week: string, checks: Record<string, boolean>) => void;
    };
  }
) {
  const overrides = new Map<string, number>();
  const inherited = new Map<string, number | null>();
  const schedules = new Map<string, any>();
  const saved = new Map<string, any>();
  const projected = new Map<string, { groceryItems: any }>();
  const groceryRows = options.rowState ?? createGroceryRowState();
  const decorateGrocery = (schedule: any) => {
    const week = String(schedule.weekStartDate);
    const state = saved.get(week);
    if (state) schedule.groceryRefresh = state.groceryRefresh;
    const projection = projected.get(week);
    if (projection) schedule.groceryItems = projection.groceryItems;
    groceryRows.decorate(schedule);
  };

  const known = options.knownRecipe;
  const sourceText = known ? `${known.quantity} ${known.unit} ${known.ingredient}` : '';
  const sourceTexts = known?.source?.ingredients ?? (known ? [sourceText] : []);
  let currentTexts = [...sourceTexts];
  const knownLines = (target: number | null) => {
    const canonical = options.readRecipe?.(known!.id);
    if (canonical?.contentSchemaVersion === 2) return structuredIngredientLines(canonical, target);
    const supplies =
      known?.source?.supplies ??
      (known ? [{ name: known.ingredient, quantity: known.quantity, unitText: known.unit }] : []);
    const coherent =
      JSON.stringify(currentTexts.map((text) => text.trim())) ===
      JSON.stringify(sourceTexts.map((text) => text.trim()));
    const normalize = (text: string) =>
      text.normalize('NFC').toUpperCase().replace(/\s+/gu, ' ').trim();
    const candidates = supplies.map((supply) => {
      const name = normalize(supply.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])${name}($|[^\\p{L}\\p{M}\\p{N}])`, 'u');
      return currentTexts.flatMap((text, index) => (pattern.test(normalize(text)) ? [index] : []));
    });
    return currentTexts.map((text, index) => {
      const bound = coherent
        ? supplies.find((_, i) => {
            const matches = candidates[i];
            return (
              matches?.length === 1 &&
              matches[0] === index &&
              candidates.filter((other) => other.includes(index)).length === 1
            );
          })
        : undefined;
      const unquantified = !bound && /to taste|for frying|au goût|pour frire/i.test(text);
      return {
        originalText: text,
        name: bound ? bound.name : text,
        quantity: bound ? bound.quantity * ((target ?? known!.basis) / known!.basis) : null,
        unitText: bound?.unitText ?? null,
        status: unquantified
          ? 'unquantified'
          : bound
            ? target == null
              ? 'original'
              : 'scaled'
            : 'unresolved',
        issues: bound || unquantified ? [] : [coherent ? 'unreliable_amount' : 'stale_source'],
      };
    });
  };
  // Generic sources share recipe GET/PATCH state. Text without coherent supply is never parsed into amounts.
  const recipeSource = (id: string) => options.readRecipe?.(id) ?? builders.recipe({ id });
  const basisFor = (id: string) =>
    id === known?.id ? known.basis : (recipeSource(id).servings ?? null);
  const linesFor = (id: string, target: number | null) =>
    recipeSource(id).contentSchemaVersion === 2
      ? structuredIngredientLines(recipeSource(id), target)
      : id === known?.id
        ? knownLines(target)
        : (recipeSource(id).ingredients ?? []).map((text) => {
            const unquantified =
              /to taste|for frying|au goût|au gout|pour la friture|pour frire/i.test(text);
            return {
              originalText: text,
              name: text,
              quantity: null,
              unitText: null,
              status: unquantified ? 'unquantified' : 'unresolved',
              issues: unquantified
                ? []
                : target != null && !(basisFor(id)! > 0)
                  ? ['missing_basis']
                  : ['unreliable_amount'],
            };
          });
  // Keep the stored choice separate from the effective automatic count for recovery and provenance.
  let savedUsual: number | null = null;
  const usual = () => {
    if (savedUsual !== null) return savedUsual;
    const count = options.readFamilyCount();
    return count > 0 ? count : null;
  };
  let sequence = 0;
  let loseSaveReply = false;
  const referenceDefault = toDateStr(currentMonday());
  const dateString = (value: unknown) => String(value ?? '');
  const add = (date: string, count: number) =>
    toDateStr(new Date(Date.parse(date + 'T00:00:00Z') + count * 86400000));
  const read = (offset: number, reference: string): any => {
    const schedule = scheduleFor(offset, reference);
    const monday = dateString(schedule.weekStartDate);
    const previous = saved.get(monday);
    schedules.set(monday, schedule);
    return {
      referenceWeekStartDate: reference,
      weekOffset: offset,
      weekStartDate: monday,
      defaultServings: usual(),
      defaultServingsSource: savedUsual === null ? 'family' : 'explicit',
      version: `${sequence}|${savedUsual === null ? `family:${usual()}` : `explicit:${savedUsual}`}|${JSON.stringify(
        schedule.days
          .filter(
            (day: any) =>
              day.preparation ||
              day.status === 2 ||
              day.status === 3 ||
              day.plan?.kind === 'hosting'
          )
          .map((day: any) => [
            dateString(day.date),
            day.status,
            day.id ?? null,
            dayRecipe(day)?.id ?? null,
            day.preparation?.preparedAtUtc ?? null,
            day.preparation?.servings ?? null,
            day.plan?.kind === 'hosting' ? day.plan.occasionId : null,
            day.plan?.kind === 'hosting' ? day.plan.headcount : null,
          ])
      )}`,
      days: schedule.days.map((day: any) => ({
        date: dateString(day.date),
        servings: day.preparation
          ? day.preparation.servings
          : day.plan?.kind === 'hosting'
            ? day.plan.headcount
            : (overrides.get(dateString(day.date)) ??
              (day.status === 2 || dateString(day.date) < dateString(schedule.calendar.today)
                ? (inherited.get(dateString(day.date)) ?? null)
                : usual())),
        overrideServings:
          day.plan?.kind === 'hosting'
            ? day.plan.headcount
            : (overrides.get(dateString(day.date)) ?? null),
        editable:
          day.plan?.kind !== 'hosting' &&
          (day.status !== 2 || dateString(day.date) === dateString(schedule.calendar.today)) &&
          day.status !== 3 &&
          !day.preparation &&
          dateString(day.date) >= dateString(schedule.calendar.today),
      })),
      groceryRefresh: previous?.groceryRefresh ?? {
        status: 'current',
        version: String(sequence),
        appliedVersion: String(sequence),
        resetSummaryVersion: null,
      },
    };
  };
  const groceryInputVersion = (schedule: any, state: any) =>
    JSON.stringify(
      schedule.days
        .filter((day: any) => dayAllRecipes(day).length > 0)
        .map((day: any) => {
          const target =
            day.status === 3
              ? null
              : (state.days.find((item: any) => item.date === String(day.date))?.servings ?? null);
          return [
            String(day.date),
            day.occurrenceId,
            day.status === 3 ? null : known?.basis,
            target,
            dayAllRecipes(day).map((recipe) => [
              recipe.id,
              recipe.id === known?.id
                ? knownLines(target)
                : recipe.id && recipeSource(recipe.id).contentSchemaVersion === 2
                  ? structuredIngredientLines(recipeSource(recipe.id), target)
                  : (recipe.ingredients ?? null),
            ]),
          ];
        })
    );
  const complete = (state: any, fail = false) => {
    const schedule = scheduleFor(state.weekOffset, state.referenceWeekStartDate);
    const previousProjection = projected.get(state.weekStartDate);
    const known = options.knownRecipe;
    if (previousProjection && fail) schedule.groceryItems = previousProjection.groceryItems;
    if (!fail) {
      const current = read(state.weekOffset, state.referenceWeekStartDate);
      const dayServings = (day: any) =>
        day.status === 3
          ? null
          : (current.days.find((item: any) => item.date === dateString(day.date))?.servings ??
            null);
      if (known) {
        const occurrences = schedule.days.filter((day: any) =>
          dayAllRecipes(day).some((r) => r.id === known.id)
        );
        const quantity = occurrences.reduce(
          (sum: number, day: any) => sum + (knownLines(dayServings(day))[0]?.quantity ?? 0),
          0
        );
        // The fixture's known unit is canonical; absent units share the unitless bucket.
        const unrelated = (schedule.groceryItems ?? []).flatMap((item: any) => {
          if (!item.recipeIds?.includes(known.id)) return [item];
          const recipeIds = item.recipeIds.filter((id: string) => id !== known.id);
          return recipeIds.length ? [{ ...item, recipeIds }] : [];
        });
        schedule.groceryItems = [
          ...unrelated,
          ...(occurrences.length === 0
            ? []
            : recipeSource(known.id).contentSchemaVersion === 2
              ? declaredPackageGroceryRows(
                  knownLines(null).map((line, index) => ({
                    displayName: line.name,
                    normalizedKey: line.name,
                    section: 'Pantry',
                    quantity: occurrences.reduce(
                      (sum: number, day: any) =>
                        sum + (knownLines(dayServings(day))[index]?.quantity ?? 0),
                      0
                    ),
                    quantityComplete: occurrences.every(
                      (day: any) => knownLines(dayServings(day))[index]?.quantity != null
                    ),
                    unitText: line.unitText,
                    recipeIds: [known.id],
                  })),
                  recipeSource(known.id).ingredientLines ?? [],
                  occurrences.map(dayServings),
                  recipeSource(known.id).servings ?? null
                )
              : currentTexts.length !== 1 || currentTexts[0] !== sourceText
                ? knownLines(null).map((line) => ({
                    displayName: line.name,
                    normalizedKey: line.name,
                    section: 'Pantry',
                    quantity: null,
                    quantityComplete: line.status !== 'unresolved',
                    unitText: null,
                    recipeIds: [known.id],
                  }))
                : [
                    {
                      displayName: known.ingredient,
                      normalizedKey: known.ingredient,
                      section: 'Pantry',
                      quantity,
                      quantityComplete: true,
                      unitText: known.unit,
                      recipeIds: [known.id],
                    },
                  ]),
        ];
      }
      const structuredIds: string[] = [
        ...new Set(
          (schedule.days as any[]).flatMap((day) =>
            dayAllRecipes(day)
              .map((r) => r.id)
              .filter(
                (id): id is string =>
                  typeof id === 'string' &&
                  id.length > 0 &&
                  id !== known?.id &&
                  recipeSource(id).contentSchemaVersion === 2
              )
          )
        ),
      ];
      for (const sid of structuredIds) {
        const source = recipeSource(sid);
        const sidOccurrences = schedule.days.filter((day: any) =>
          dayAllRecipes(day).some((r) => r.id === sid)
        );
        const baseLines = structuredIngredientLines(source, null);
        const unrelated = (schedule.groceryItems ?? []).flatMap((item: any) => {
          if (!item.recipeIds?.includes(sid)) return [item];
          const recipeIds = item.recipeIds.filter((id: string) => id !== sid);
          return recipeIds.length ? [{ ...item, recipeIds }] : [];
        });
        schedule.groceryItems = [
          ...unrelated,
          ...declaredPackageGroceryRows(
            baseLines.map((line, index) => ({
              displayName: line.name,
              normalizedKey: line.name,
              section: 'Pantry',
              quantity: sidOccurrences.reduce(
                (sum: number, day: any) =>
                  sum + (structuredIngredientLines(source, dayServings(day))[index]?.quantity ?? 0),
                0
              ),
              quantityComplete: sidOccurrences.every(
                (day: any) =>
                  structuredIngredientLines(source, dayServings(day))[index]?.quantity != null
              ),
              unitText: line.unitText,
              recipeIds: [sid],
              source: 'recipe',
              weekStartDate: state.weekStartDate,
              demandIdentity: `fixture:${line.name}`,
            })),
            source.ingredientLines ?? [],
            sidOccurrences.map(dayServings),
            source.servings ?? null
          ),
        ];
      }
    }
    state.groceryRefresh.status = fail ? 'failed' : 'current';
    if (!fail) {
      if (state.groceryRefresh.appliedVersion !== state.groceryRefresh.version)
        state.groceryRefresh.resetSummaryVersion = null;
      state.groceryRefresh.appliedVersion = state.groceryRefresh.version;
    }
    schedule.groceryRefresh = state.groceryRefresh;
    projected.set(state.weekStartDate, {
      groceryItems: schedule.groceryItems,
    });
  };
  const materialize = (schedule: any) => {
    let changed = false;
    for (const day of schedule.days) {
      const date = dateString(day.date);
      if (
        day.plan?.kind === 'hosting' ||
        (!dayRecipe(day) && !day.removalToken) ||
        day.preparation ||
        overrides.has(date) ||
        day.status === 2 ||
        day.status === 3 ||
        date < dateString(schedule.calendar.today)
      )
        continue;
      if (!inherited.has(date) || inherited.get(date) !== usual()) {
        inherited.set(date, usual());
        changed = true;
      }
    }
    if (changed) sequence++;
  };
  // Calendar handlers own movement policy. This owner only applies dated projection consequences.
  const calendarChanged = (
    dates: string[],
    reference: string,
    refreshNow = true,
    fail = options.failRefresh
  ) => {
    const weeks = [
      ...new Set(
        dates.map((date) => add(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7)))
      ),
    ];
    for (const monday of weeks) {
      const offset = Math.round((Date.parse(monday) - Date.parse(reference)) / 604800000);
      const schedule = scheduleFor(offset, reference);
      materialize(schedule);
      const state = read(offset, reference);
      const version = groceryInputVersion(schedule, state);
      if (state.groceryRefresh.version === version) continue;
      state.groceryRefresh = {
        ...state.groceryRefresh,
        status: 'updating',
        version,
        workflowId: randomUUID(),
      };
      saved.set(monday, state);
      if (refreshNow && !options.delayed) complete(state, fail);
    }
    return weeks.every((week) => saved.get(week)?.groceryRefresh.status === 'current');
  };
  const membershipChanged = async () => {
    if (savedUsual !== null) return;
    sequence++;
    const nextRev = options.bumpRevision?.();
    for (const schedule of schedules.values()) {
      const reference = dateString(schedule.calendar.referenceWeekStartDate);
      calendarChanged([dateString(schedule.weekStartDate)], reference, false);
      const current = syncSchedulePlans(scheduleFor(schedule.weekOffset, reference));
      if (nextRev !== undefined) current.revision = nextRev;
      decorateGrocery(current);
      await page
        .evaluate(
          (snapshot) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('week_updated', {
                data: JSON.stringify({ type: 'week_updated', schedule: snapshot }),
              })
            ),
          current
        )
        .catch(() => {});
    }
    if (!options.delayed) for (const state of saved.values()) complete(state, options.failRefresh);
  };
  const handleServings = async (route: Route) => {
    const method = route.request().method();
    const url = new URL(route.request().url());
    const body = method === 'GET' ? null : route.request().postDataJSON();
    if (url.pathname.endsWith('/refresh') && method === 'POST') {
      if (
        !Array.isArray(body?.weekStartDates) ||
        body.weekStartDates.some((day: string) => new Date(day + 'T00:00:00Z').getUTCDay() !== 1)
      )
        return route.fulfill({ status: 400, json: { message: 'Choose Monday weeks.' } });
      const refreshed: any[] = [];
      for (const day of body.weekStartDates) {
        const state = saved.get(day);
        if (state) {
          state.groceryRefresh = {
            ...state.groceryRefresh,
            status: 'updating',
            workflowId: randomUUID(),
          };
          refreshed.push(state);
        }
      }
      await route.fulfill({ status: 202 });
      if (!options.delayed) for (const state of refreshed) complete(state, options.failRefresh);
      return;
    }
    if (method !== 'GET' && method !== 'PUT') return route.fulfill({ status: 405 });
    const reference =
      body?.referenceWeekStartDate ??
      url.searchParams.get('referenceWeekStartDate') ??
      referenceDefault;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(reference) ||
      new Date(reference + 'T00:00:00Z').getUTCDay() !== 1
    )
      return route.fulfill({ status: 400 });
    const offset = body?.weekOffset ?? Number(url.searchParams.get('weekOffset') ?? 0);
    const state = read(offset, reference);
    if (method === 'GET') return route.fulfill({ json: { data: state } });
    if (body.expectedVersion !== state.version)
      return route.fulfill({ status: 409, json: { message: 'Portions changed.' } });
    const countValid = (value: unknown) =>
      value === null ||
      (Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 2147483647);
    if (
      !Array.isArray(body.days) ||
      new Set(body.days.map((day: any) => day.date)).size !== body.days.length ||
      body.days.some(
        (day: any) =>
          !countValid(day.servings) ||
          !state.days.find((savedDay: any) => savedDay.date === day.date)?.editable
      ) ||
      ('defaultServings' in body && !countValid(body.defaultServings))
    )
      return route.fulfill({ status: 400 });
    if ('defaultServings' in body) savedUsual = body.defaultServings;
    for (const day of body.days) {
      if (day.servings === null) overrides.delete(day.date);
      else overrides.set(day.date, day.servings);
      inherited.set(day.date, usual());
    }
    sequence++;
    const nextRev = options.bumpRevision?.();
    for (const schedule of schedules.values())
      materialize(scheduleFor(schedule.weekOffset, schedule.calendar.referenceWeekStartDate));
    const result = read(offset, reference);
    result.affectedWeekStartDates = [result.weekStartDate];
    result.groceryRefresh = {
      ...result.groceryRefresh,
      status: 'updating',
      version: groceryInputVersion(scheduleFor(offset, reference), result),
      workflowId: randomUUID(),
    };
    saved.set(result.weekStartDate, result);
    const affected = new Set([result.weekStartDate]);
    if ('defaultServings' in body) {
      for (const schedule of [...schedules.values()]) {
        calendarChanged([String(schedule.weekStartDate)], reference, false);
        if (saved.get(String(schedule.weekStartDate))?.groceryRefresh.status === 'updating')
          affected.add(String(schedule.weekStartDate));
      }
    }
    result.affectedWeekStartDates = [...affected];
    scheduleFor(offset, reference).groceryRefresh = result.groceryRefresh;
    if (loseSaveReply) {
      loseSaveReply = false;
      if (!options.delayed)
        for (const week of affected) complete(saved.get(week), options.failRefresh);
      await route.abort('connectionreset');
      return;
    }
    await route.fulfill({ json: { data: result } });
    for (const changedWeek of saved.keys()) {
      const changedOffset = Math.round(
        (Date.parse(changedWeek) - Date.parse(referenceDefault)) / 604800000
      );
      const schedule = syncSchedulePlans(scheduleFor(changedOffset, referenceDefault));
      if (nextRev !== undefined) schedule.revision = nextRev;
      await page
        .evaluate(
          (schedule) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('week_updated', {
                data: JSON.stringify({ type: 'week_updated', schedule }),
              })
            ),
          schedule
        )
        .catch(() => {});
    }
    if (!options.delayed)
      for (const week of affected) complete(saved.get(week), options.failRefresh);
  };
  const recipeChanged = async (id: string, changes: Partial<RecipeDto>) => {
    if (
      !known ||
      known.id !== id ||
      (!Object.hasOwn(changes, 'servings') && !Array.isArray(changes.ingredients))
    )
      return;
    if (Object.hasOwn(changes, 'servings')) known.basis = changes.servings!;
    if (Array.isArray(changes.ingredients)) currentTexts = changes.ingredients;
    for (const previous of [...schedules.values()]) {
      if (
        !previous.days.some(
          (day: any) =>
            dayRecipe(day)?.id === id && String(day.date) >= String(previous.calendar.today)
        )
      )
        continue;
      const reference = previous.calendar.referenceWeekStartDate;
      calendarChanged([String(previous.weekStartDate)], reference);
      const schedule = syncSchedulePlans(scheduleFor(previous.weekOffset, reference));
      const nextRev = options.bumpRevision?.();
      if (nextRev !== undefined) schedule.revision = nextRev;
      const state = saved.get(String(previous.weekStartDate));
      if (state) schedule.groceryRefresh = state.groceryRefresh;
      const projection = projected.get(String(previous.weekStartDate));
      if (projection) schedule.groceryItems = projection.groceryItems;
      await page
        .evaluate(
          (snapshot) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('week_updated', {
                data: JSON.stringify({ type: 'week_updated', schedule: snapshot }),
              })
            ),
          schedule
        )
        .catch(() => {});
    }
  };
  await page.route('**/api/recipes/*', async (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3];
    if (request.method() !== 'PATCH' || !known || known.id !== id) return route.fallback();
    const changes = request.postDataJSON();
    // Let the common handler reject before publishing a mock projection update.
    if (Object.hasOwn(changes, 'ingredientLines') || Object.hasOwn(changes, 'instructionSections'))
      return route.fallback();
    if (
      Object.hasOwn(changes, 'servings') &&
      (!Number.isInteger(changes.servings) || changes.servings < 1 || changes.servings > 2147483647)
    )
      return route.fulfill({
        status: 400,
        json: { message: 'Servings must be a positive whole number.' },
      });
    await route.fallback();
    await recipeChanged(id, changes);
  });
  const preparationContext = (date: string, id: string) => {
    const index = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const monday = add(date, -index);
    const offset = Math.round((Date.parse(monday) - Date.parse(referenceDefault)) / 604800000);
    const occurrence = scheduleFor(offset, referenceDefault).days.find(
      (day: any) => day.date === date
    );
    const day = read(offset, referenceDefault).days.find((day: any) => day.date === date);
    const version = createHash('sha256')
      .update(
        JSON.stringify([
          id,
          date,
          occurrence?.occurrenceId,
          basisFor(id),
          linesFor(id, day.servings),
          day.servings,
        ])
      )
      .digest('hex')
      .toUpperCase();
    const matchingDish =
      occurrence?.plan?.kind === 'meal' || occurrence?.plan?.kind === 'hosting'
        ? occurrence.plan.dishes?.find((dish: any) => dish.recipe?.id === id)
        : null;
    const dishPreparation =
      matchingDish?.preparation ??
      (occurrence?.preparation
        ? {
            preparedOn: occurrence.preparation.preparedOn,
            preparedAtUtc: occurrence.preparation.preparedAtUtc,
          }
        : null);
    return {
      preparationPlanToken: occurrence?.removalToken ?? null,
      preparationServingVersion: version,
      preparation: occurrence?.preparation ?? null,
      dishPreparation,
      targetServings: day.servings,
      baseServings: basisFor(id),
    };
  };
  const ingredientPreview = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const id = url.pathname.split('/')[3] ?? '';
    const target = Number(url.searchParams.get('targetServings'));
    if (![2, 4, 6].includes(target))
      return route.fulfill({ status: 400, json: { message: 'Choose two, four or six portions.' } });
    if (!Object.values(MOCK_IDS).includes(id as any))
      return route.fulfill({ status: 404, json: { message: 'Recipe not found.' } });
    const lines = linesFor(id, target);
    const unresolved = !(basisFor(id)! > 0) || lines.some((line) => line.status === 'unresolved');
    return route.fulfill({
      json: {
        contentRevision: recipeSource(id).contentRevision ?? 'legacy.mock',
        contextKey: JSON.stringify([
          id,
          recipeSource(id).contentRevision,
          route.request().url(),
          basisFor(id),
          target,
          linesFor(id, target),
        ]),
        instructionProjection: cookingProjection(recipeSource(id), target),
        recipeId: id,
        baseServings: basisFor(id),
        targetServings: target,
        factor: basisFor(id)! > 0 ? target / basisFor(id)! : null,
        version: JSON.stringify([id, basisFor(id), target, lines]),
        status: unresolved
          ? lines.some((line) => line.status === 'scaled')
            ? 'partial'
            : 'unresolved'
          : 'scaled',
        lines,
      },
    });
  };
  await page.route('**/api/recipes/*/ingredient-preview*', ingredientPreview);
  const ingredientProjection = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const id = url.pathname.split('/')[3] ?? '';
    const date = url.searchParams.get('supperDate');
    if (
      !date ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !['proposed', 'assigned'].includes(url.searchParams.get('context') ?? '') ||
      url.searchParams.has('targetServings')
    )
      return route.fulfill({ status: 400, json: { message: 'Capture a proposed supper date.' } });
    const instant = new Date(`${date}T00:00:00Z`);
    const index = (instant.getUTCDay() + 6) % 7;
    const monday = add(date, -index);
    const offset = Math.round((Date.parse(monday) - Date.parse(referenceDefault)) / 604800000);
    const state = read(offset, referenceDefault);
    const day = state.days.find((item: any) => item.date === date);
    if (!day) return route.fulfill({ status: 400, json: { message: 'Date unavailable.' } });
    const context = url.searchParams.get('context');
    const occurrence = scheduleFor(offset, referenceDefault).days?.find(
      (item: any) => item.date === date
    );
    const hasAssignedDish =
      occurrence?.plan?.kind === 'meal' || occurrence?.plan?.kind === 'hosting'
        ? Boolean(occurrence.plan.dishes?.some((dish: any) => dish.recipe?.id === id))
        : dayRecipe(occurrence)?.id === id;
    if (
      context === 'assigned' &&
      (!url.searchParams.get('occurrenceId') ||
        occurrence?.occurrenceId !== url.searchParams.get('occurrenceId') ||
        !hasAssignedDish)
    )
      return route.fulfill({ status: 409, json: { message: 'That supper plan changed.' } });
    const target = context === 'assigned' && occurrence?.status === 3 ? null : day.servings;
    return route.fulfill({
      json: {
        ...(context === 'assigned'
          ? preparationContext(date, id)
          : {
              preparationPlanToken: null,
              preparationServingVersion: null,
              preparation: null,
              dishPreparation: null,
            }),
        contentRevision: recipeSource(id).contentRevision ?? 'legacy.mock',
        contextKey: JSON.stringify([
          id,
          recipeSource(id).contentRevision,
          route.request().url(),
          basisFor(id),
          target,
          linesFor(id, target),
        ]),
        instructionProjection: cookingProjection(recipeSource(id), target),
        recipeId: id,
        supperDate: date,
        context,
        occurrenceId: context === 'assigned' ? occurrence?.occurrenceId : null,
        baseServings: basisFor(id),
        targetServings: target,
        factor: target == null || !(basisFor(id)! > 0) ? null : target / basisFor(id)!,
        servingVersion: state.version,
        version: JSON.stringify([
          id,
          date,
          context,
          context === 'assigned' ? occurrence?.occurrenceId : null,
          basisFor(id),
          linesFor(id, target),
          target,
        ]),
        editable: day.editable,
        status:
          target == null
            ? 'original'
            : linesFor(id, target).some((line) => line.status === 'unresolved')
              ? linesFor(id, target).some((line) => line.status === 'scaled')
                ? 'partial'
                : 'unresolved'
              : 'scaled',
        lines: linesFor(id, target),
      },
    });
  };
  await page.route('**/api/recipes/*/ingredient-projection*', ingredientProjection);
  for (const suffix of ['grocery/item', 'grocery']) {
    await page.route(
      (url) => new RegExp(`^/api/schedule/[^/]+/${suffix}$`).test(url.pathname),
      async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        const url = new URL(route.request().url());
        const offset = Number(url.pathname.split('/')[3]);
        const reference = url.searchParams.get('referenceWeekStartDate') ?? referenceDefault;
        const date = new Date(`${reference}T00:00:00Z`);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(reference) ||
          !Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0, 10) !== reference ||
          date.getUTCDay() !== 1
        )
          return route.fulfill({ status: 400, json: { message: 'Invalid reference Monday.' } });
        const schedule = scheduleFor(offset, reference);
        decorateGrocery(schedule);
        const body = route.request().postDataJSON();
        const result = groceryRows.mutate(
          String(schedule.weekStartDate),
          suffix.endsWith('/item') ? 'item' : 'bulk',
          body
        );
        if (result.status === 200) {
          options.bumpRevision?.();
          options.checkState?.write(
            String(schedule.weekStartDate),
            groceryRows.snapshot(String(schedule.weekStartDate)).groceryState
          );
        }
        await route.fulfill(result);
      }
    );
  }
  await page.route('**/api/schedule/servings*', handleServings);
  await page.route('**/api/schedule/servings/refresh*', handleServings);
  return {
    captureSnapshot: () =>
      structuredClone({
        savedUsual,
        sequence,
        overrides: [...overrides],
        inherited: [...inherited],
        saved: [...saved],
        projected: [...projected],
      }),
    restoreSnapshot: (snapshot: {
      savedUsual: number | null;
      sequence: number;
      overrides: [string, number][];
      inherited: [string, number | null][];
      saved: [string, any][];
      projected: [string, { groceryItems: any }][];
    }) => {
      savedUsual = snapshot.savedUsual;
      sequence = snapshot.sequence;
      overrides.clear();
      snapshot.overrides.forEach(([date, value]) => overrides.set(date, value));
      inherited.clear();
      snapshot.inherited.forEach(([date, value]) => inherited.set(date, value));
      saved.clear();
      snapshot.saved.forEach(([week, value]) => saved.set(week, value));
      projected.clear();
      snapshot.projected.forEach(([week, value]) => projected.set(week, value));
      schedules.clear();
    },
    membershipChanged,
    preparationContext,
    recipeChanged,
    ingredientProjection,
    ingredientPreview,
    calendarChanged,
    loseNextSaveReply: () => {
      loseSaveReply = true;
    },
    finishRefresh: (fail = false) => {
      for (const state of saved.values()) complete(state, fail);
    },
    decorateSchedule: decorateGrocery,
    syncHostingDate: (date: string, headcount: number | null) => {
      if (headcount === null) overrides.delete(date);
      else overrides.set(date, headcount);
      sequence++;
    },
  };
}
