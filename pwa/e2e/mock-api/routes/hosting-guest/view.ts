import type { MockHostingParticipant, MockHostingOccasion } from '../../hosting/types';
import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting/helpers';
import type {
  HostingGuestDishDto,
  HostingGuestViewDto,
} from '../../../../src/lib/api/generated/models/index';

export function buildGuestView(
  ctx: MockCommonContext,
  hosting: HostingHelpers,
  params: {
    state: HostingGuestViewDto['state'];
    expiredReason?: HostingGuestViewDto['expiredReason'];
    occasion?: MockHostingOccasion;
    participant?: MockHostingParticipant;
    hasVoted?: boolean;
    dishes?: HostingGuestDishDto[];
    newDishIds?: string[];
    otherGuests?: HostingGuestViewDto['otherGuests'];
    menu?: HostingGuestViewDto['menu'];
  }
): HostingGuestViewDto {
  const { occasion: occ, participant: part } = params;
  const isNotActiveView = params.expiredReason === 'notActive';
  return {
    state: params.state,
    expiredReason: params.expiredReason ?? null,
    occasion: {
      title: occ ? hosting.hostingDisplayTitle(occ.title) : "We're hosting",
      supperDate: (occ ? occ.supperDate : ctx.scheduleCalendar.today) as any,
      dateChanged:
        !isNotActiveView &&
        Boolean(occ && part && part.issuedForDate && part.issuedForDate !== occ.supperDate),
    },
    me: {
      name: part ? hosting.liveParticipantName(part) : '',
      dietaryRestrictions: isNotActiveView ? null : (part?.dietaryRestrictions ?? null),
      hasVoted: params.hasVoted ?? false,
      hasCompletedOnce: isNotActiveView ? false : part?.completedAt != null,
    },
    dishes: params.dishes ?? [],
    newDishIds: (params.newDishIds ?? []) as any,
    otherGuests: params.otherGuests ?? [],
    menu: params.menu ?? null,
  };
}
