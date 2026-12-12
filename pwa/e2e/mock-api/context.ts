import type { Page, Route } from '@playwright/test';
import { createHash } from 'node:crypto';
import type { CalendarContext } from '../../src/lib/deployment-calendar';
import type {
  RecipeDto,
  RecipeImportIssueDto,
  RecipeShareBundleDto,
  ScheduleDays,
  SmartDefaultsDto,
  SupperDishDto,
  SupperPlanDto,
  VotingSessionSnapshot,
} from '../../src/lib/api/generated/models/index';
import { builders, toDateStr } from '../../src/testing/builders';
import { MOCK_IDS } from '../../src/testing/mock-ids';
import { REALISTIC_RECIPES } from '../../src/testing/realistic-recipes';
import { createGroceryRowState } from '../grocery-row-state';
import { dayAllRecipes, dayRecipe } from './plan-helpers';
import { mockSupperServings } from './supper-servings';

export type SetupCommonRecoveryOptions = {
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
  schedulePostCommitFailure?: (
    operation: 'assign' | 'defer' | 'move' | 'remove' | 'prepare'
  ) => boolean;
  scheduleRemovalReplyLost?: () => boolean;
  schedulePreparationReplyLost?: () => boolean;
  supperServings?: Omit<Parameters<typeof mockSupperServings>[2], 'readFamilyCount'>;
  demoMode?: boolean;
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
  discoveryStatus?: {
    inDiscoveryCount?: number;
    inCooldownCount?: number;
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
};

export type MockScheduleEntry = {
  plan: SupperPlanDto;
  status: number;
  preparation?: any;
};

export type MockExtra = {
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

export type MockHostingVote = 'like' | 'pass';

export type MockHostingParticipant = {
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

export type MockHostingOccasion = {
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

export const PLUS_ONE_THROTTLE_LIMIT = 12;
export const PLUS_ONE_THROTTLE_WINDOW_MS = 60_000;
export const HANDOFF_GRANT_TTL_MS = 30 * 60_000;

export interface MockCommonContext {
  page: Page;
  calendarContext: CalendarContext | undefined;
  recoveryOptions: SetupCommonRecoveryOptions;
  scheduleCalendar: CalendarContext;
  familyMembers: ReturnType<typeof builders.familyMember>[];
  createdMemberCount: number;
  browseRecipes: RecipeDto[];
  searchContinuations: Map<
    string,
    { fingerprint: string; ids: string[]; filters: any; searchMode: string }
  >;
  searchSequence: number;
  searchStatusState: {
    totalReadyRecipes: number;
    searchableRecipes: number;
    enrichedRecipes: number;
    activeIndexingJobs: number;
    demoMode: boolean;
  };
  discoveryStatusState: {
    inDiscoveryCount: number;
    inCooldownCount: number;
  };
  gotoItems: any[];
  scheduleEntries: Map<string, MockScheduleEntry>;
  entryIds: WeakMap<object, number>;
  entrySequence: number;
  weekStatuses: Map<string, number>;
  roundSequence: number;
  historyGeneration: number;
  recipeUpdates: Map<string, Partial<RecipeDto>>;
  importedShares: Map<string, RecipeShareBundleDto>;
  activeRoundId: string;
  activeRoundWeek: string | null;
  roundIds: Map<string, string>;
  closeReceipts: Map<string, string>;
  requiresIdentity: Set<string>;
  liveVotes: Map<string, { recipeId: string; vote: number }>;
  history: Map<string, { recipeId: string; week: string; count: number; selected: boolean }>;
  groceryChecks: Map<string, Record<string, boolean>>;
  groceryRows: ReturnType<typeof createGroceryRowState>;
  groceryExtras: Map<string, MockExtra>;
  extraSubmissions: Map<string, { id: string; name: string; week: string }>;
  extraHistory: string[];
  scheduleRevision: number;
  sessionRevision: number;
  convergedRoundId: string | null;
  activeImportIssue: RecipeImportIssueDto | null;
  activeImportId: string | null;
  importStatusReads: number;
  hostingOccasions: Map<string, MockHostingOccasion>;
  hostingGuestTokens: Map<
    string,
    { occasionId: string; participantId: string; tokenVersion: number }
  >;
  hostingHandoffGrants: Map<
    string,
    {
      occasionId: string;
      ownerParticipantId: string;
      targetParticipantId: string;
      targetTokenVersion: number;
      expiresAtMs: number;
    }
  >;
  plusOneCreationTimes: Map<string, number[]>;
  hostingMutationOutcomes: Map<string, unknown>;
  usedParticipantIds: Set<string>;
  generation: () => string | undefined;
  fulfill: (route: Route, options: Parameters<Route['fulfill']>[0]) => ReturnType<Route['fulfill']>;
  entryOccurrenceId: (entry: object) => string;
  removalToken: (date: string, entry: object) => string;
  readReference: (url: URL) => string | null;
  addDays: (date: string, days: number) => string;
  mondayOf: (date: string) => string;
  isActiveHostingDate: (date: string) => boolean;
  isAnchoredScheduleDate: (date: string) => boolean;
  isKnownRecipe: (recipeId: string) => boolean;
  makeSchedule: (
    weekOffset: number,
    reference: string
  ) => ReturnType<typeof builders.scheduleDays> &
    Pick<ScheduleDays, 'groceryRefresh' | 'groceryItems'>;
  readSmartDefaults: (
    offset: number,
    reference: string
  ) => Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string };
  computePendingDiscoveryMemberIds: (phase: string) => string[];
  readSession: () => Omit<VotingSessionSnapshot, 'weekStartDate' | 'smartDefaults'> & {
    weekStartDate: string | null;
    smartDefaults: (Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string }) | null;
    pendingDiscoveryMemberIds: string[];
  };
  droppedNotification: (error: unknown) => boolean;
  emitSession: () => Promise<void>;
  emitSchedule: (weekOffset: number, reference: string) => Promise<void>;
  emitExtras: () => Promise<void>;
  processGroceryWrite: (operation: () => Promise<void>) => Promise<void>;
  readFamilyCount: () => number;
  servingMock: Awaited<ReturnType<typeof mockSupperServings>>;
}

export async function createMockCommonContext(
  page: Page,
  calendarContext: CalendarContext | undefined,
  recoveryOptions: SetupCommonRecoveryOptions
): Promise<MockCommonContext> {
  const familyMembers = [
    builders.familyMember({ name: 'Alex' }),
    builders.familyMember({ id: MOCK_IDS.MEMBER_JORDAN, name: 'Jordan' }),
  ];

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

  const scheduleEntries = new Map<string, MockScheduleEntry>();
  const entryIds = new WeakMap<object, number>();
  const weekStatuses = new Map<string, number>();
  const recipeUpdates = new Map<string, Partial<RecipeDto>>();
  const importedShares = new Map<string, RecipeShareBundleDto>();

  if (recoveryOptions.structuredEditor?.id) {
    recipeUpdates.set(
      String(recoveryOptions.structuredEditor.id),
      structuredClone(recoveryOptions.structuredEditor)
    );
  }
  const knownServingRecipe = recoveryOptions.supperServings?.knownRecipe;
  if (knownServingRecipe) {
    recipeUpdates.set(knownServingRecipe.id, {
      ...recipeUpdates.get(knownServingRecipe.id),
      servings: knownServingRecipe.basis,
      ingredients: knownServingRecipe.source?.ingredients ?? [
        `${knownServingRecipe.quantity} ${knownServingRecipe.unit} ${knownServingRecipe.ingredient}`,
      ],
    });
  }

  const roundIds = new Map<string, string>();
  const closeReceipts = new Map<string, string>();
  const requiresIdentity = new Set<string>();
  const liveVotes = new Map<string, { recipeId: string; vote: number }>();
  const history = new Map<
    string,
    { recipeId: string; week: string; count: number; selected: boolean }
  >();
  const scheduleCalendar = calendarContext ?? builders.deploymentCalendar();
  const groceryChecks = new Map<string, Record<string, boolean>>();
  const groceryRows = createGroceryRowState(groceryChecks);
  const groceryExtras = new Map<string, MockExtra>();
  const extraSubmissions = new Map<string, { id: string; name: string; week: string }>();
  const extraHistory: string[] = [];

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
  const hostingMutationOutcomes = new Map<string, unknown>();
  const usedParticipantIds = new Set<string>();

  const knownMockRecipeIds = new Set<string>(
    Object.entries(MOCK_IDS)
      .filter(([key]) => key.startsWith('RECIPE_') && key !== 'RECIPE_IN_TRASH')
      .map(([, value]) => value)
  );

  let groceryWrites = Promise.resolve();

  const ctx: MockCommonContext = {
    page,
    calendarContext,
    recoveryOptions,
    scheduleCalendar,
    familyMembers,
    createdMemberCount: 0,
    browseRecipes,
    searchContinuations,
    searchSequence: 0,
    searchStatusState: {
      totalReadyRecipes: recoveryOptions.searchStatus?.totalReadyRecipes ?? 145,
      searchableRecipes: recoveryOptions.searchStatus?.searchableRecipes ?? 142,
      enrichedRecipes: recoveryOptions.searchStatus?.enrichedRecipes ?? 139,
      activeIndexingJobs: recoveryOptions.searchStatus?.activeIndexingJobs ?? 0,
      demoMode: recoveryOptions.searchStatus?.demoMode ?? Boolean(recoveryOptions.demoMode),
    },
    discoveryStatusState: {
      inDiscoveryCount: recoveryOptions.discoveryStatus?.inDiscoveryCount ?? 98,
      inCooldownCount: recoveryOptions.discoveryStatus?.inCooldownCount ?? 14,
    },
    gotoItems: [] as any[],
    scheduleEntries,
    entryIds,
    entrySequence: 0,
    weekStatuses,
    roundSequence: 1,
    historyGeneration: 1,
    recipeUpdates,
    importedShares,
    activeRoundId: MOCK_IDS.VOTING_ROUND as string,
    activeRoundWeek: null as string | null,
    roundIds,
    closeReceipts,
    requiresIdentity,
    liveVotes,
    history,
    groceryChecks,
    groceryRows,
    groceryExtras,
    extraSubmissions,
    extraHistory,
    scheduleRevision: 0,
    sessionRevision: 0,
    convergedRoundId: null as string | null,
    activeImportIssue: (recoveryOptions.structuredEditor?.importIssue ??
      null) as RecipeImportIssueDto | null,
    activeImportId: null as string | null,
    importStatusReads: 0,
    hostingOccasions,
    hostingGuestTokens,
    hostingHandoffGrants,
    plusOneCreationTimes,
    hostingMutationOutcomes,
    usedParticipantIds,

    generation: () =>
      recoveryOptions.demoMode
        ? (recoveryOptions.demoGeneration?.() ?? '00000000-0000-0000-0000-000000000000')
        : undefined,

    fulfill: (route: Route, options: Parameters<Route['fulfill']>[0]) => {
      const gen = ctx.generation();
      return route.fulfill({
        ...options,
        headers: {
          ...options?.headers,
          ...(gen ? { 'X-Demo-Generation': gen } : {}),
        },
      });
    },

    entryOccurrenceId: (entry: object) => {
      if (!entryIds.has(entry)) entryIds.set(entry, ++ctx.entrySequence);
      return `${MOCK_IDS.SUPPER_OCCURRENCE.slice(0, -6)}${String(entryIds.get(entry)).padStart(6, '0')}`;
    },

    removalToken: (date: string, entry: object) => {
      if (!entryIds.has(entry)) entryIds.set(entry, ++ctx.entrySequence);
      return (
        'v1.' +
        createHash('sha256')
          .update(JSON.stringify({ date, id: entryIds.get(entry), entry }))
          .digest('base64url')
      );
    },

    readReference: (url: URL): string | null => {
      const reference =
        url.searchParams.get('referenceWeekStartDate') ?? scheduleCalendar.referenceWeekStartDate;
      const date = new Date(`${reference}T00:00:00Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(reference) &&
        Number.isFinite(date.getTime()) &&
        toDateStr(date) === reference &&
        date.getUTCDay() === 1
        ? reference
        : null;
    },

    addDays: (date: string, days: number) =>
      toDateStr(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)),

    mondayOf: (date: string): string => {
      const d = new Date(`${date}T00:00:00Z`);
      const dayOfWeek = (d.getUTCDay() + 6) % 7;
      return ctx.addDays(date, -dayOfWeek);
    },

    isActiveHostingDate: (date: string): boolean => {
      const entry = scheduleEntries.get(date);
      if (entry?.plan?.kind === 'hosting') return true;
      return [...hostingOccasions.values()].some(
        (occ) => occ.supperDate === date && occ.status !== 'cancelled'
      );
    },

    isAnchoredScheduleDate: (date: string): boolean => {
      if (ctx.isActiveHostingDate(date)) return true;
      const entry = scheduleEntries.get(date);
      if (!entry) return false;
      if (entry.plan?.kind === 'notCooking' || entry.plan?.kind === 'mystery') return true;
      if (entry.status === 3 && !dayRecipe(entry)) return true;
      return false;
    },

    isKnownRecipe: (recipeId: string): boolean => {
      const updated = recipeUpdates.get(recipeId);
      if (updated?.deletedAt) return false;
      if (updated) return true;
      if (browseRecipes.some((r) => r.id === recipeId && !r.deletedAt)) return true;
      if (REALISTIC_RECIPES[recipeId]) return true;
      return knownMockRecipeIds.has(recipeId);
    },

    makeSchedule: (weekOffset: number, reference: string) => {
      const schedule: ReturnType<typeof builders.scheduleDays> &
        Pick<ScheduleDays, 'groceryRefresh' | 'groceryItems'> = builders.scheduleDays(
        weekOffset,
        {
          ...scheduleCalendar,
          referenceWeekStartDate: reference,
        },
        ctx.scheduleRevision
      );
      schedule.groceryState = { ...(groceryChecks.get(schedule.weekStartDate) ?? {}) };
      schedule.status = weekStatuses.get(schedule.weekStartDate) ?? 0;
      schedule.locked = schedule.status === 2;
      schedule.votingRoundId =
        roundIds.get(schedule.weekStartDate) ??
        closeReceipts.get(schedule.weekStartDate) ??
        (!ctx.activeRoundWeek || ctx.activeRoundWeek === schedule.weekStartDate
          ? ctx.activeRoundId
          : null);
      for (const day of schedule.days) {
        const entry = scheduleEntries.get(day.date);
        if (entry)
          Object.assign(day, {
            plan: entry.plan,
            status: entry.status,
            preparation: entry.preparation ?? null,
            removalToken: ctx.removalToken(day.date, entry),
            occurrenceId: ctx.entryOccurrenceId(entry),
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
      const selectedMonday = ctx.addDays(reference, weekOffset * 7);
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
    },

    readSmartDefaults: (
      offset: number,
      reference: string
    ): Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string } => {
      const schedule = ctx.makeSchedule(offset, reference);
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
    },

    computePendingDiscoveryMemberIds: (phase: string): string[] => {
      if (phase !== 'collecting') return [];
      const weekStart = scheduleCalendar.currentWeekStartDate;
      const weekEnd = ctx.addDays(weekStart, 6);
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
    },

    readSession: (): Omit<VotingSessionSnapshot, 'weekStartDate' | 'smartDefaults'> & {
      weekStartDate: string | null;
      smartDefaults: ReturnType<typeof ctx.readSmartDefaults> | null;
      pendingDiscoveryMemberIds: string[];
    } => {
      const consensusThreshold = Math.floor(familyMembers.length / 2) + 1;
      if (!ctx.activeRoundWeek)
        return {
          incarnationId: MOCK_IDS.MEMBER_TEST,
          revision: ctx.sessionRevision,
          roundId: ctx.activeRoundId,
          weekStartDate: null,
          phase: 'unowned',
          requiredSlots: null,
          coveredSlots: null,
          candidateCount: null,
          smartDefaults: null,
          pendingDiscoveryMemberIds: [],
          consensusThreshold,
        };
      const offset = Math.round(
        (Date.parse(ctx.activeRoundWeek) - Date.parse(scheduleCalendar.referenceWeekStartDate)) /
          (7 * 86400000)
      );
      const smartDefaults = ctx.readSmartDefaults(offset, scheduleCalendar.referenceWeekStartDate);
      const requiredSlots = ctx
        .makeSchedule(offset, scheduleCalendar.referenceWeekStartDate)
        .days.filter((day) => !scheduleEntries.has(day.date)).length;
      const candidateCount = smartDefaults.consensusRecipesCount ?? 0;
      if (candidateCount >= requiredSlots) ctx.convergedRoundId = ctx.activeRoundId;
      const phase = ctx.convergedRoundId === ctx.activeRoundId ? 'converged' : 'collecting';
      return {
        incarnationId: MOCK_IDS.MEMBER_TEST,
        revision: ctx.sessionRevision,
        roundId: ctx.activeRoundId,
        weekStartDate: ctx.activeRoundWeek,
        phase,
        requiredSlots,
        coveredSlots: Math.min(requiredSlots, candidateCount),
        candidateCount,
        smartDefaults,
        pendingDiscoveryMemberIds: ctx.computePendingDiscoveryMemberIds(phase),
        consensusThreshold,
      };
    },

    droppedNotification: (error: unknown) => {
      const message =
        error instanceof Error ? (error.message.split('\n', 1)[0] ?? '').replace(/\.$/, '') : '';
      return (
        message ===
          'page.evaluate: Execution context was destroyed, most likely because of a navigation' ||
        message === 'page.evaluate: Target page, context or browser has been closed'
      );
    },

    emitSession: async () => {
      ctx.sessionRevision++;
      const session = ctx.readSession();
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
        if (!ctx.droppedNotification(error)) throw error;
      }
    },

    emitSchedule: async (weekOffset: number, reference: string) => {
      const schedule = ctx.makeSchedule(weekOffset, reference);
      ctx.servingMock.decorateSchedule(schedule);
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
        if (!ctx.droppedNotification(error)) throw error;
      }
      if (!ctx.activeRoundWeek || ctx.activeRoundWeek === ctx.addDays(reference, weekOffset * 7))
        await ctx.emitSession();
    },

    emitExtras: async () => {
      const weekStartDate = scheduleCalendar.currentWeekStartDate;
      const visible = [...groceryExtras.values()].filter((extra) => !extra.removed);
      try {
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
      } catch (error) {
        if (!ctx.droppedNotification(error)) throw error;
      }
    },

    processGroceryWrite: (operation: () => Promise<void>) => {
      const next = groceryWrites.then(operation);
      groceryWrites = next.catch(() => {});
      return next;
    },

    readFamilyCount: () => familyMembers.length,
    servingMock: null as unknown as Awaited<ReturnType<typeof mockSupperServings>>,
  };

  ctx.servingMock = await mockSupperServings(page, ctx.makeSchedule, {
    rowState: groceryRows,
    bumpRevision: () => ++ctx.scheduleRevision,
    ...recoveryOptions.supperServings,
    get delayed() {
      return recoveryOptions.supperServings?.delayed;
    },
    get failRefresh() {
      return recoveryOptions.supperServings?.failRefresh;
    },
    readFamilyCount: ctx.readFamilyCount,
    readRecipe: (id) => builders.recipe({ id, ...recipeUpdates.get(id) }),
    checkState: {
      read: (week) => ({ ...(groceryChecks.get(week) ?? {}) }),
      write: (week, checks) => {
        groceryChecks.set(week, checks);
      },
    },
  });

  return ctx;
}
