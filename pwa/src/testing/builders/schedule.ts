import type {
  ScheduleRecipeDto,
  SupperPlanDto,
  VotingSessionSnapshot,
} from '../../lib/api/generated/models/index';
import { MOCK_IDS } from '../mock-ids';
import { REALISTIC_SCHEDULE_RECIPES } from '../realistic-recipes';
import { deploymentCalendar, deriveSupperPlan, toDateStr } from './common';

export const scheduleBuilders = {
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
    consensusThreshold: 2,
    ...overrides,
  }),
};
