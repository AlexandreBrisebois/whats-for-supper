import type {
  HostingGuestViewDto,
  HostingOverviewDto,
  HostingParticipantLinkDto,
  HostingPlanDto,
  HostingSetupDefaultsDto,
} from '../../lib/api/generated/models/index';
import { MOCK_IDS } from '../mock-ids';

export const hostingBuilders = {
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
