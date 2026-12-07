import { fixtureGroceryId } from './grocery-fixtures';
import {
  type EmptyPlan,
  type HostingGuestViewDto,
  type HostingOverviewDto,
  type HostingParticipantLinkDto,
  type HostingPlanDto,
  type HostingSetupDefaultsDto,
  type MealPlan,
  type MysteryPlan,
  type NotCookingPlan,
  type RecipeDto,
  type RecipeShareBundleDto,
  RecipeDto_sourceTypeObject,
  type ScheduleRecipeDto,
  type SupperPlanDto,
  type GroceryExtraDto,
  type GroceryLineItemDto,
  type VotingSessionSnapshot,
} from '../lib/api/generated/models/index';
import { type FamilyGetResponse_data } from '../lib/api/generated/api/family/index';
import { MOCK_IDS } from './mock-ids';
import type { CalendarContext } from '../lib/deployment-calendar';
import { REALISTIC_RECIPES, REALISTIC_SCHEDULE_RECIPES } from './realistic-recipes';

/**
 * Common date utilities for schedule mocking.
 */
/** Pins the test environment to a fixed Monday (May 4th, 2026) to prevent test drift. */
export const currentMonday = () => {
  const d = new Date('2026-05-04T12:00:00Z');
  return d;
};

export const toDateStr = (d: Date): string => d.toISOString().slice(0, 10);

type NotCookingKind = 'order_in' | 'eating_out' | 'custom';

function normalizeNotCookingKind(kind: unknown): NotCookingKind {
  if (kind === 'eating_out' || kind === 'custom' || kind === 'order_in') return kind;
  return 'order_in';
}

/**
 * Derives an explicit SupperPlanDto following Decision 3 of unify-supper-plan-model.
 */
export function deriveSupperPlan(input: {
  recipe?: ScheduleRecipeDto | null;
  status?: number | null;
  nonCooking?: { kind?: string | null; customLabel?: string | null } | null;
}): EmptyPlan | MealPlan | NotCookingPlan | MysteryPlan {
  if (input.recipe) {
    return {
      kind: 'meal',
      dishes: [{ role: 'main', recipe: input.recipe }],
    };
  }
  if (input.status === 3) {
    if (input.nonCooking?.kind === 'mystery') {
      return { kind: 'mystery' };
    }
    return {
      kind: 'notCooking',
      notCooking: {
        kind: normalizeNotCookingKind(input.nonCooking?.kind),
        customLabel: input.nonCooking?.customLabel ?? null,
      },
    };
  }
  return { kind: 'empty' };
}

/**
 * Schema-compliant builders for mock data.
 * These ensure that mock objects match the generated API client models.
 */
const deploymentCalendar = (overrides: Partial<CalendarContext> = {}): CalendarContext => ({
  timeZone: 'UTC',
  capturedAtUtc: '2026-05-04T12:00:00Z',
  today: '2026-05-04',
  currentWeekStartDate: '2026-05-04',
  referenceWeekStartDate: '2026-05-04',
  nextDayAtUtc: '2026-05-05T00:00:00Z',
  ...overrides,
});

export const builders = {
  groceryExtra: (overrides: Partial<GroceryExtraDto> = {}): GroceryExtraDto => ({
    id: MOCK_IDS.GROCERY_EXTRA as any,
    lineageId: MOCK_IDS.GROCERY_EXTRA as any,
    name: 'Coffee',
    normalizedKey: 'coffee',
    grocerySection: 'Grocery' as any,
    checked: false,
    occurrenceWeekStartDate: '2026-05-04' as any,
    readOnly: false,
    source: 'extra',
    version: 1,
    ...overrides,
  }),
  tomorrowMoveResult: (
    sourceDate: string,
    destinationDate: string,
    affectedWeekStartDates: string[],
    refreshComplete = true
  ) => ({
    message: 'Recipe moved',
    moved: true,
    sourceDate,
    destinationDate,
    affectedWeekStartDates,
    refreshComplete,
  }),

  deploymentCalendar,
  supperPlan: deriveSupperPlan,
  scheduleDays: (weekOffset = 0, calendar = deploymentCalendar(), revision = 0) => {
    const monday = new Date(`${calendar.referenceWeekStartDate}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() + 7 * weekOffset);
    return {
      weekOffset,
      revision,
      calendar,
      weekStartDate: toDateStr(monday),
      locked: false,
      votingRoundId: null as string | null,
      status: 0,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => {
        const date = new Date(monday);
        date.setUTCDate(date.getUTCDate() + index);
        return {
          day,
          date: toDateStr(date),
          plan: { kind: 'empty' } as SupperPlanDto,
          status: 0,
          removalToken: null as string | null,
          occurrenceId: null as any,
        };
      }),
      groceryState: {} as Record<string, boolean>,
      groceryListVersion: '1',
    };
  },
  recipe: (overrides: Partial<RecipeDto> = {}): RecipeDto => {
    const base =
      overrides.id && REALISTIC_RECIPES[overrides.id]
        ? REALISTIC_RECIPES[overrides.id]
        : {
            id: MOCK_IDS.RECIPE_LASAGNA,
            name: 'Mock Recipe',
            description: 'A delicious mock recipe for testing.',
            imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
            totalTime: 'PT30M',
            servings: 4,
            rating: 0,
            isVegetarian: false,
            isDiscoverable: false,
            inCooldown: false,
            lastCookedDate: null,
            sourceType: RecipeDto_sourceTypeObject.Url,
            canReimport: true,
            imageCount: 0,
            finishedDishIndex: -1,
            sourceUrl: 'https://example.com/recipe',
            ingredients: ['Ingredient 1', 'Ingredient 2'],
            recipeInstructions: [
              {
                '@type': 'HowToSection',
                name: 'Instructions',
                itemListElement: [
                  { '@type': 'HowToStep', text: 'Step 1' },
                  { '@type': 'HowToStep', text: 'Step 2' },
                ],
              },
            ] as any,
            isReady: true,
            createdAt: new Date(),
          };
    return {
      servings: null,
      contentSchemaVersion: null,
      contentRevision: null,
      ingredientLines: null,
      instructionSections: null,
      ...base,
      ...overrides,
    };
  },

  scheduleRecipe: (overrides: Partial<ScheduleRecipeDto> = {}): ScheduleRecipeDto => {
    const base =
      overrides.id && REALISTIC_SCHEDULE_RECIPES[overrides.id]
        ? REALISTIC_SCHEDULE_RECIPES[overrides.id]
        : {
            id: MOCK_IDS.RECIPE_LASAGNA,
            name: 'Mock Schedule Recipe',
            image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
            voteCount: 0,
            ingredients: [],
          };
    return { ...base, ...overrides };
  },

  familyMember: (overrides: Partial<FamilyGetResponse_data> = {}): FamilyGetResponse_data => ({
    id: MOCK_IDS.MEMBER_ALEX,
    name: 'Alex',
    browseViewMode: 'stack',
    browseSortMode: 'alphabetical',
    cookingViewMode: null,
    preferredLanguage: 'en' as any,
    contrastMode: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }),

  /**
   * Converts a list of ingredient display names into GroceryLineItemDto objects.
   * Each ingredient defaults to the 'Pantry' section unless a section map is provided.
   * Use this to populate `groceryItems` on mock schedule responses.
   */
  groceryItems: (
    names: string[],
    sectionMap: Record<string, string> = {}
  ): Array<GroceryLineItemDto & { displayName: string; section: string }> =>
    names.map((name) => ({
      rowId: fixtureGroceryId(name),
      rowVersion: '1',
      weekStartDate: toDateStr(currentMonday()) as any,
      source: 'recipe',
      demandIdentity: `fixture:${name}`,
      displayName: name,
      normalizedKey: name.toLowerCase().replace(/\s+/g, '_'),
      section: sectionMap[name] ?? 'Pantry',
      quantity: null,
      unitText: null,
      recipeIds: [],
    })),

  recipeShareBundle: (overrides: Partial<RecipeShareBundleDto> = {}): RecipeShareBundleDto => ({
    version: '1.0',
    recipe: {
      name: 'Mock Recipe',
      description: 'A delicious mock recipe for testing.',
      ingredients: ['Ingredient 1', 'Ingredient 2'],
      instructions: [
        {
          name: 'Instructions',
          itemListElement: [{ text: 'Step 1' }, { text: 'Step 2' }],
        },
      ],
      totalTimeMinutes: 30,
      servings: 4,
      sourceUrl: 'https://example.com/recipe',
      sourceName: 'Example Kitchen',
      isSynthesized: false,
      notes: null,
      rating: null,
    },
    info: {
      exportedAtUtc: new Date('2026-05-14T16:00:00Z'),
      bundleSource: 'wfs-share' as any,
      appVersion: '0.1.0',
    },
    hero: {
      mimeType: 'image/jpeg',
      base64: 'ZmFrZS1oZXJv',
    },
    originals: [
      {
        mimeType: 'image/jpeg',
        base64: 'ZmFrZS1vcmlnaW5hbC0x',
      },
    ],
    ...overrides,
  }),

  votingSession: (overrides: Partial<VotingSessionSnapshot> = {}): VotingSessionSnapshot => ({
    incarnationId: MOCK_IDS.MEMBER_TEST as any,
    revision: 0,
    roundId: MOCK_IDS.VOTING_ROUND as any,
    weekStartDate: null,
    phase: 'unowned',
    requiredSlots: null,
    coveredSlots: null,
    candidateCount: null,
    smartDefaults: null,
    pendingDiscoveryMemberIds: [],
    ...overrides,
  }),

  hostingPlan: (overrides: Partial<HostingPlanDto> = {}): HostingPlanDto => ({
    kind: 'hosting',
    occasionId: MOCK_IDS.HOSTING_OCCASION as any,
    title: "Grandma's Birthday",
    status: 'open',
    canShare: false,
    votedCount: 0,
    voterCount: 2,
    headcount: 2,
    ...overrides,
  }),

  hostingSetupDefaults: (
    overrides: Partial<HostingSetupDefaultsDto> = {}
  ): HostingSetupDefaultsDto => ({
    members: [
      {
        familyMemberId: MOCK_IDS.MEMBER_ALEX as any,
        displayName: 'Alex',
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
      {
        familyMemberId: MOCK_IDS.MEMBER_JORDAN as any,
        displayName: 'Jordan',
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
    ],
    ...overrides,
  }),

  hostingOverview: (overrides: Partial<HostingOverviewDto> = {}): HostingOverviewDto => ({
    id: MOCK_IDS.HOSTING_OCCASION as any,
    status: 'open',
    version: 1,
    title: "Grandma's Birthday",
    supperDate: '2026-05-09' as any,
    canShare: false,
    shortlist: [],
    tally: [],
    myVotes: {} as any,
    participants: [
      {
        id: MOCK_IDS.HOSTING_PARTICIPANT_ALEX as any,
        kind: 'household',
        familyMemberId: MOCK_IDS.MEMBER_ALEX as any,
        displayName: 'Alex',
        status: 'notYet',
        addedByName: null,
        included: true,
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
      {
        id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA as any,
        kind: 'guest',
        familyMemberId: null,
        displayName: 'Grandma',
        status: 'notYet',
        addedByName: null,
        included: true,
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
    ],
    headcount: 2,
    portions: 2,
    chosenRecipeId: null,
    ...overrides,
  }),

  hostingParticipantLink: (
    overrides: Partial<HostingParticipantLinkDto> = {}
  ): HostingParticipantLinkDto => ({
    participantId: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA as any,
    token: 't_mock_grandma_token',
    path: '/hosting/t_mock_grandma_token',
    ...overrides,
  }),

  hostingGuestView: (overrides: Partial<HostingGuestViewDto> = {}): HostingGuestViewDto => ({
    state: 'voting',
    expiredReason: null,
    occasion: {
      title: "Grandma's Birthday",
      supperDate: '2026-05-09' as any,
      dateChanged: false,
    },
    me: {
      name: 'Grandma',
      dietaryRestrictions: null,
      hasVoted: false,
      hasCompletedOnce: false,
    },
    dishes: [],
    newDishIds: [],
    otherGuests: [],
    menu: null,
    ...overrides,
  }),
};
