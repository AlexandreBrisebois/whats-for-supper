import type { HostingGuestViewDto } from '../../lib/api/generated/models/index';

export const hostingBuilders = {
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
