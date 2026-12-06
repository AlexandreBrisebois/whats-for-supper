import { DateOnly, type Guid } from '@microsoft/kiota-abstractions';
import { apiClient } from './api-client';
import type {
  CancelHostingOccasionDto_dishDisposition,
  CreateHostingOccasionDto,
  HostingOverviewDto,
  HostingParticipantDto,
  HostingParticipantLinkDto,
  HostingParticipantVotesDto,
  HostingPastGuestItemDto,
  HostingPastGuestsDto,
  HostingPastOccasionDto,
  HostingSetupDefaultsDto,
  HostingShortlistItemDto,
  HostingTallyItemDto,
  MoveHostingDateDto,
  MoveHostingDateDto_cookedDisposition,
  MoveHostingDisplacedDto_action,
  MoveHostingDisplacedDto_cookedDisposition,
  PatchHostingOccasionDto,
} from './generated/models';
import { civilDate } from '@/lib/deployment-calendar';
import { formatShortSupperPlanDate } from '@/lib/planner/nonCooking';
import { t, tWithVars } from '@/locales';

export type {
  CancelHostingOccasionDto_dishDisposition,
  HostingOverviewDto,
  HostingParticipantDto,
  HostingParticipantLinkDto,
  HostingParticipantVotesDto,
  HostingPastGuestItemDto,
  HostingPastGuestsDto,
  HostingPastOccasionDto,
  HostingSetupDefaultsDto,
  HostingShortlistItemDto,
  HostingTallyItemDto,
};

export interface HostingUpdatedPayload {
  type: 'hosting_updated';
  occasionId: string;
  supperDate: string;
  weekStartDate: string;
  revision: number | null;
  occasionVersion: number;
}

type HostingUpdatedListener = (event: HostingUpdatedPayload) => void;
const hostingUpdatedListeners = new Set<HostingUpdatedListener>();

export function subscribeHostingUpdated(listener: HostingUpdatedListener): () => void {
  hostingUpdatedListeners.add(listener);
  return () => {
    hostingUpdatedListeners.delete(listener);
  };
}

export function publishHostingUpdated(event: HostingUpdatedPayload): void {
  for (const listener of hostingUpdatedListeners) {
    try {
      listener(event);
    } catch {
      // Listener failures must not disrupt SSE stream processing.
    }
  }
}

export function newHostingMutationId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : '00000000-0000-4000-8000-000000000000';
}

export function unicodeScalarLength(value: string): number {
  return [...value].length;
}

export function displayHostingTitle(title: string | null | undefined): string {
  const trimmed = title?.trim();
  return trimmed ? trimmed : t('hostingHost.wereHosting', "We're hosting");
}

export function validateHostingTitle(
  raw: string
): { ok: true; title: string | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, title: null };
  }
  if (unicodeScalarLength(trimmed) > 80) {
    return {
      ok: false,
      error: t('hostingHost.nameTooLong', 'Keep the name under 80 characters'),
    };
  }
  return { ok: true, title: trimmed };
}

export function validateGuestName(
  raw: string,
  existingNames: readonly string[]
): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const len = unicodeScalarLength(trimmed);
  if (len < 1 || len > 60) {
    return {
      ok: false,
      error: t('hostingHost.guestNameInvalid', 'Enter a name (1-60 characters)'),
    };
  }
  const lowered = trimmed.toLowerCase();
  const existingMatch = existingNames.find((item) => item.trim().toLowerCase() === lowered);
  if (existingMatch) {
    return {
      ok: false,
      error: tWithVars('hostingHost.guestNameDuplicate', '{{name}} is already on the list', {
        name: existingMatch.trim(),
      }),
    };
  }
  return { ok: true, name: trimmed };
}

export function formatHostingShortDate(value: unknown): string {
  const dateStr = civilDate(value);
  return dateStr ? formatShortSupperPlanDate(dateStr) : '';
}

export function getApiErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as { responseStatusCode?: number; status?: number };
  return candidate.responseStatusCode ?? candidate.status;
}

export function getHostingErrorMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as { messageEscaped?: string | null; message?: string | null };
  if (candidate.messageEscaped?.trim()) return candidate.messageEscaped.trim();
  if (candidate.message?.trim() && candidate.message.trim().toLowerCase() !== 'unexpected error') {
    return candidate.message.trim();
  }
  return null;
}

export async function getHostingSetupDefaults(): Promise<HostingSetupDefaultsDto> {
  const response = await apiClient.api.hosting.setupDefaults.get();
  return response?.data ?? { members: [] };
}

export interface CreateHostingOccasionInput {
  supperDate: string;
  title?: string | null;
  excludedFamilyMemberIds?: string[];
  guests?: Array<{ name: string; dietaryRestrictions?: string | null }>;
  memberDietaryRestrictions?: Array<{
    familyMemberId: string;
    dietaryRestrictions?: string | null;
  }>;
  mutationId?: string;
}

export async function createHostingOccasion(
  input: CreateHostingOccasionInput
): Promise<HostingOverviewDto> {
  const parsedDate = DateOnly.parse(input.supperDate);
  if (!parsedDate) {
    throw new Error('Invalid supper date');
  }
  const body: CreateHostingOccasionDto = {
    supperDate: parsedDate,
    title: input.title ?? null,
    excludedFamilyMemberIds:
      input.excludedFamilyMemberIds && input.excludedFamilyMemberIds.length > 0
        ? (input.excludedFamilyMemberIds as Guid[])
        : null,
    guests:
      input.guests && input.guests.length > 0
        ? input.guests.map((g) => ({
            name: g.name,
            dietaryRestrictions: g.dietaryRestrictions ?? null,
          }))
        : null,
    memberDietaryRestrictions:
      input.memberDietaryRestrictions && input.memberDietaryRestrictions.length > 0
        ? input.memberDietaryRestrictions.map((m) => ({
            familyMemberId: m.familyMemberId as Guid,
            dietaryRestrictions: m.dietaryRestrictions ?? null,
          }))
        : null,
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  };
  const response = await apiClient.api.hosting.post(body);
  if (!response?.data) {
    throw new Error('Empty hosting create response');
  }
  return response.data;
}

export async function getHostingOverview(occasionId: string): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).get();
  if (!response?.data) {
    throw new Error('Empty hosting overview response');
  }
  return response.data;
}

export async function addHostingCandidate(
  occasionId: string,
  recipeId: string,
  mutationId?: string
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).candidates.post({
    recipeId: recipeId as Guid,
    mutationId: (mutationId ?? newHostingMutationId()) as Guid,
  });
  if (!response?.data) {
    throw new Error('Empty hosting candidate response');
  }
  return response.data;
}

export async function issueHostingParticipantLink(
  occasionId: string,
  participantId: string,
  mutationId?: string
): Promise<HostingParticipantLinkDto> {
  const response = await apiClient.api.hosting
    .byId(occasionId as Guid)
    .participants.byPid(participantId as Guid)
    .link.post({
      mutationId: (mutationId ?? newHostingMutationId()) as Guid,
    });
  if (!response?.data) {
    throw new Error('Empty hosting link response');
  }
  return response.data;
}

export interface PatchHostingOccasionInput {
  title?: string | null;
  toggleFamilyMemberId?: string | null;
  included?: boolean | null;
  mutationId?: string;
}

export async function patchHostingOccasion(
  occasionId: string,
  input: PatchHostingOccasionInput
): Promise<HostingOverviewDto> {
  const body: PatchHostingOccasionDto = {
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.toggleFamilyMemberId !== undefined
      ? { toggleFamilyMemberId: input.toggleFamilyMemberId as Guid | null }
      : {}),
    ...(input.included !== undefined ? { included: input.included } : {}),
  };
  const response = await apiClient.api.hosting.byId(occasionId as Guid).patch(body);
  if (!response?.data) {
    throw new Error('Empty hosting patch response');
  }
  return response.data;
}

export interface AddHostingParticipantInput {
  name: string;
  dietaryRestrictions?: string | null;
  mutationId?: string;
}

export async function addHostingParticipant(
  occasionId: string,
  input: AddHostingParticipantInput
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).participants.post({
    name: input.name,
    dietaryRestrictions: input.dietaryRestrictions ?? null,
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  });
  if (!response?.data) {
    throw new Error('Empty hosting add participant response');
  }
  return response.data;
}

export async function removeHostingParticipant(
  occasionId: string,
  participantId: string,
  mutationId?: string
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting
    .byId(occasionId as Guid)
    .participants.byPid(participantId as Guid)
    .delete({
      headers: {
        'X-Mutation-Id': mutationId ?? newHostingMutationId(),
      },
    });
  if (!response?.data) {
    throw new Error('Empty hosting remove participant response');
  }
  return response.data;
}

export async function removeHostingCandidate(
  occasionId: string,
  recipeId: string,
  mutationId?: string
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting
    .byId(occasionId as Guid)
    .candidates.byRecipeId(recipeId as Guid)
    .delete({
      headers: {
        'X-Mutation-Id': mutationId ?? newHostingMutationId(),
      },
    });
  if (!response?.data) {
    throw new Error('Empty hosting remove candidate response');
  }
  return response.data;
}

export async function updateParticipantDietaryRestrictions(
  occasionId: string,
  participantId: string,
  dietaryRestrictions: string | null,
  mutationId?: string
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting
    .byId(occasionId as Guid)
    .participants.byPid(participantId as Guid)
    .dietaryRestrictions.put({
      dietaryRestrictions,
      mutationId: (mutationId ?? newHostingMutationId()) as Guid,
    });
  if (!response?.data) {
    throw new Error('Empty hosting dietary update response');
  }
  return response.data;
}

export async function getPastHostingGuests(params?: {
  q?: string;
  excludeOccasionId?: string | null;
}): Promise<HostingPastGuestsDto> {
  const response = await apiClient.api.hosting.pastGuests.get({
    queryParameters: {
      ...(params?.q !== undefined && params.q !== '' ? { q: params.q } : {}),
      ...(params?.excludeOccasionId ? { excludeOccasionId: params.excludeOccasionId as Guid } : {}),
    },
  });
  return response?.data ?? { occasions: [] };
}

export function normalizeHostingVoteMap(
  rawVotes:
    { additionalData?: Record<string, unknown> } | Record<string, unknown> | null | undefined
): Record<string, 'like' | 'pass'> {
  if (!rawVotes || typeof rawVotes !== 'object') return {};
  const record = rawVotes as Record<string, unknown> & {
    additionalData?: Record<string, unknown>;
  };
  const source =
    record.additionalData && typeof record.additionalData === 'object'
      ? record.additionalData
      : record;
  const out: Record<string, 'like' | 'pass'> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === 'additionalData') continue;
    if (value === 'like' || value === 'pass') {
      out[key] = value;
    }
  }
  return out;
}

export function getHostingConflictDetails(error: unknown): {
  statusCode: number | null;
  code: string | null;
  currentStatus: string | null;
  occasionId: string | null;
  occasionTitle: string | null;
} {
  const err = error as {
    responseStatusCode?: number;
    status?: number;
    code?: string | null;
    body?: {
      code?: string | null;
      currentStatus?: string | null;
      occasionId?: string | null;
      occasionTitle?: string | null;
    };
    currentStatus?: string | null;
    occasionId?: string | null;
    occasionTitle?: string | null;
  } | null;
  const statusCode =
    typeof err?.responseStatusCode === 'number'
      ? err.responseStatusCode
      : typeof err?.status === 'number'
        ? err.status
        : null;
  const code = err?.code ?? err?.body?.code ?? null;
  const currentStatus = err?.body?.currentStatus ?? err?.currentStatus ?? null;
  const occasionId = err?.body?.occasionId ?? err?.occasionId ?? null;
  const occasionTitle = err?.body?.occasionTitle ?? err?.occasionTitle ?? null;
  return { statusCode, code, currentStatus, occasionId, occasionTitle };
}

export type HostingDateConflictCode = 'TARGET_DATE_OCCUPIED' | 'TARGET_DATE_HAS_OCCASION';

export class HostingDateConflictError extends Error {
  override name = 'HostingDateConflictError';
  readonly responseStatusCode: number;
  readonly status: number;
  readonly code: string | null;
  readonly currentStatus: string | null;
  readonly occasionId: string | null;
  readonly occasionTitle: string | null;

  constructor(
    message: string,
    statusCode = 409,
    code: string | null = null,
    details?: {
      currentStatus?: string | null;
      occasionId?: string | null;
      occasionTitle?: string | null;
    }
  ) {
    super(message);
    this.responseStatusCode = statusCode;
    this.status = statusCode;
    this.code = code;
    this.currentStatus = details?.currentStatus ?? null;
    this.occasionId = details?.occasionId ?? null;
    this.occasionTitle = details?.occasionTitle ?? null;
  }
}

export function isHostingDateConflict(
  error: unknown,
  expectedCode?: HostingDateConflictCode
): error is HostingDateConflictError {
  const details = getHostingConflictDetails(error);
  if (details.statusCode !== 409) return false;
  return expectedCode ? details.code === expectedCode : true;
}

export async function getHouseholdParticipantVotes(
  occasionId: string,
  participantId: string
): Promise<{ participantId: string; votes: Record<string, 'like' | 'pass'> }> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).votes.get({
    queryParameters: { participantId: participantId as Guid },
  });
  const data = response?.data;
  return {
    participantId: String(data?.participantId ?? participantId),
    votes: normalizeHostingVoteMap(data?.votes),
  };
}

export async function castHouseholdVote(
  occasionId: string,
  input: {
    participantId: string;
    recipeId: string;
    vote: 'like' | 'pass';
    mutationId?: string;
  }
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).votes.post({
    participantId: input.participantId as Guid,
    recipeId: input.recipeId as Guid,
    vote: input.vote,
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  });
  if (!response?.data) {
    throw new Error('Empty hosting cast vote response');
  }
  return response.data;
}

export async function chooseHostingWinner(
  occasionId: string,
  input: {
    recipeId: string;
    expectedStatus?: 'open' | 'chosen' | 'cancelled';
    mutationId?: string;
  }
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).choose.post({
    recipeId: input.recipeId as Guid,
    expectedStatus: input.expectedStatus ?? 'open',
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  });
  if (!response?.data) {
    throw new Error('Empty hosting choose winner response');
  }
  return response.data;
}

export async function changeHostingDish(
  occasionId: string,
  input: {
    recipeId: string;
    mutationId?: string;
  }
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).dish.put({
    recipeId: input.recipeId as Guid,
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  });
  if (!response?.data) {
    throw new Error('Empty hosting change dish response');
  }
  return response.data;
}

export async function cancelHostingOccasion(
  occasionId: string,
  input: {
    expectedStatus: 'open' | 'chosen' | 'cancelled';
    dishDisposition?: CancelHostingOccasionDto_dishDisposition;
    mutationId?: string;
  }
): Promise<HostingOverviewDto> {
  const response = await apiClient.api.hosting.byId(occasionId as Guid).cancel.post({
    expectedStatus: input.expectedStatus,
    ...(input.dishDisposition ? { dishDisposition: input.dishDisposition } : {}),
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  });
  if (!response?.data) {
    throw new Error('Empty hosting cancel response');
  }
  return response.data;
}

export type HostingDisplacedAction = MoveHostingDisplacedDto_action;

export interface MoveHostingDateDisplacedInput {
  action: HostingDisplacedAction;
  expectedPlanToken?: string | null;
  cookedDisposition?: Exclude<
    MoveHostingDisplacedDto_cookedDisposition,
    'openapi-json-null-sentinel-value-2BF93600-0FE4-4250-987A-E5DDB203E464'
  > | null;
}

export interface MoveHostingDateInput {
  date: string;
  cookedDisposition?: Exclude<
    MoveHostingDateDto_cookedDisposition,
    'openapi-json-null-sentinel-value-2BF93600-0FE4-4250-987A-E5DDB203E464'
  > | null;
  displaced?: MoveHostingDateDisplacedInput | null;
  mutationId?: string;
}

export interface MoveHostingDateResult {
  overview: HostingOverviewDto;
  displacedDestinationDate: string | null;
}

export async function moveHostingDate(
  occasionId: string,
  input: MoveHostingDateInput,
  referenceWeekStartDate?: string | null
): Promise<MoveHostingDateResult> {
  const parsedDate = DateOnly.parse(input.date);
  if (!parsedDate) {
    throw new Error('Invalid target date');
  }

  const body: MoveHostingDateDto = {
    date: parsedDate,
    ...(input.cookedDisposition !== undefined
      ? { cookedDisposition: input.cookedDisposition }
      : {}),
    ...(input.displaced
      ? {
          displaced: {
            action: input.displaced.action,
            ...(input.displaced.expectedPlanToken !== undefined
              ? { expectedPlanToken: input.displaced.expectedPlanToken }
              : {}),
            ...(input.displaced.cookedDisposition !== undefined
              ? { cookedDisposition: input.displaced.cookedDisposition }
              : {}),
          },
        }
      : {}),
    mutationId: (input.mutationId ?? newHostingMutationId()) as Guid,
  };

  const parsedReference = referenceWeekStartDate
    ? DateOnly.parse(referenceWeekStartDate)
    : undefined;

  try {
    const response = await apiClient.api.hosting
      .byId(occasionId as Guid)
      .date.post(
        body,
        parsedReference
          ? { queryParameters: { referenceWeekStartDate: parsedReference } }
          : undefined
      );
    if (!response?.data?.overview) {
      throw new Error('Empty hosting move date response');
    }
    return {
      overview: response.data.overview,
      displacedDestinationDate: civilDate(response.data.displacedDestinationDate),
    };
  } catch (error) {
    const details = getHostingConflictDetails(error);
    if (details.statusCode === 409) {
      throw new HostingDateConflictError(
        getHostingErrorMessage(error) ?? 'Target date conflict.',
        409,
        details.code,
        {
          currentStatus: details.currentStatus,
          occasionId: details.occasionId,
          occasionTitle: details.occasionTitle,
        }
      );
    }
    throw error;
  }
}
