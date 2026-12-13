import type { MockHostingOccasion } from './types';

export interface MockHostingState {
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
}

export function createHostingState(): MockHostingState {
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

  return {
    hostingOccasions,
    hostingGuestTokens,
    hostingHandoffGrants,
    plusOneCreationTimes,
    hostingMutationOutcomes,
    usedParticipantIds,
  };
}
