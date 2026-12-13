import type { SupperDishDto } from '../../../src/lib/api/generated/models/index';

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
