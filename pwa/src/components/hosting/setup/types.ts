import type { HostingOverviewDto } from '@/lib/api/hosting';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';

export interface SetupMemberRow {
  participantId?: string;
  familyMemberId: string;
  displayName: string;
  included: boolean;
  dietaryRestrictions: string;
  savedDietaryRestrictions: string;
  dietaryRestrictionsFrom: string | null;
  dietaryError: string | null;
}

export interface SetupGuestRow {
  localId: string;
  participantId?: string;
  name: string;
  hasVoted?: boolean;
  dietaryRestrictions: string;
  savedDietaryRestrictions: string;
  dietaryRestrictionsFrom: string | null;
  dietaryError: string | null;
}

export interface HostingSetupSheetProps {
  isOpen: boolean;
  occasionId?: string | null;
  supperDate?: string | null;
  displacedSlot?: PlannerSlot | null;
  weekOffset: number;
  referenceWeekStartDate?: string | null;
  onClose: () => void;
  onSaved: (overview: HostingOverviewDto) => void;
}

export function buildHostingAddDishUrl(params: {
  occasionId: string;
  returnTo: 'setup' | 'overview';
  weekOffset: number;
  referenceWeekStartDate?: string | null;
}): string {
  const query = new URLSearchParams({
    hostingOccasion: params.occasionId,
    intent: 'addDish',
    returnTo: params.returnTo,
    weekOffset: String(params.weekOffset),
  });
  if (params.referenceWeekStartDate) {
    query.set('referenceWeekStartDate', params.referenceWeekStartDate);
  }
  return `/recipes?${query.toString()}`;
}
