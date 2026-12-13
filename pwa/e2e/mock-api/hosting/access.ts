import { randomUUID } from 'node:crypto';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import {
  type MockHostingParticipant,
  type MockHostingOccasion,
  HANDOFF_GRANT_TTL_MS,
} from './types';
import type { MockCommonContext } from '../context';
import type { HostingViews } from './views';
import type { HostingHandoffGrantDto } from '../../../src/lib/api/generated/models/index';

export function createHostingAccess(ctx: MockCommonContext, views: HostingViews) {
  const { hostingDisplayTitle, isLiveHouseholdParticipant, liveShortlistOf, liveParticipantName } =
    views;
  const allocateOccasionId = (): string => {
    if (!ctx.hostingOccasions.has(MOCK_IDS.HOSTING_OCCASION)) return MOCK_IDS.HOSTING_OCCASION;
    if (!ctx.hostingOccasions.has(MOCK_IDS.HOSTING_OCCASION_SECOND))
      return MOCK_IDS.HOSTING_OCCASION_SECOND;
    return randomUUID();
  };
  const allocateParticipantId = (preferred?: string | null): string => {
    if (preferred && !ctx.usedParticipantIds.has(preferred)) {
      ctx.usedParticipantIds.add(preferred);
      return preferred;
    }
    const next = randomUUID();
    ctx.usedParticipantIds.add(next);
    return next;
  };
  const issueDeterministicToken = (participant: MockHostingParticipant): string =>
    participant.tokenVersion === 1
      ? `t_mock_${participant.id}`
      : `t_mock_${participant.id}_v${participant.tokenVersion}`;
  const resolveGuestOwnerToken = (
    token: string
  ):
    | {
        ok: true;
        occasion: MockHostingOccasion;
        owner: MockHostingParticipant;
      }
    | {
        ok: false;
        status: 410;
        json: Record<string, unknown>;
      } => {
    const record = ctx.hostingGuestTokens.get(token);
    const occasion = record ? ctx.hostingOccasions.get(record.occasionId) : undefined;
    const owner =
      record && occasion
        ? occasion.participants.find((p) => p.id === record.participantId)
        : undefined;
    if (
      !record ||
      !occasion ||
      !owner ||
      !owner.active ||
      !isLiveHouseholdParticipant(owner) ||
      owner.tokenVersion !== record.tokenVersion ||
      (owner.kind === 'household' && !owner.included)
    ) {
      return {
        ok: false,
        status: 410,
        json: {
          status: 410,
          code: 'LINK_NOT_ACTIVE',
          message: 'This invite link is no longer active.',
        },
      };
    }
    if (occasion.status === 'cancelled') {
      return {
        ok: false,
        status: 410,
        json: {
          status: 410,
          code: 'OCCASION_CANCELLED',
          message: 'This hosting occasion was cancelled.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hostingDisplayTitle(occasion.title),
        },
      };
    }
    if (ctx.scheduleCalendar.today > occasion.supperDate) {
      return {
        ok: false,
        status: 410,
        json: {
          status: 410,
          code: 'SUPPER_PASSED',
          message: 'This supper date has passed.',
          occasionId: occasion.id,
          occasionTitle: hostingDisplayTitle(occasion.title),
        },
      };
    }
    return { ok: true, occasion, owner };
  };
  const resolveHandoffGrant = (
    occasion: MockHostingOccasion,
    owner: MockHostingParticipant,
    grantHeader: string
  ): MockHostingParticipant | null => {
    const grantRecord = ctx.hostingHandoffGrants.get(grantHeader);
    if (
      !grantRecord ||
      grantRecord.occasionId !== occasion.id ||
      grantRecord.ownerParticipantId !== owner.id ||
      grantRecord.expiresAtMs <= Date.now()
    ) {
      return null;
    }
    const target = occasion.participants.find((p) => p.id === grantRecord.targetParticipantId);
    if (
      !target ||
      !target.active ||
      target.kind !== 'guest' ||
      target.tokenVersion !== grantRecord.targetTokenVersion
    ) {
      return null;
    }
    return target;
  };
  const issueHandoffGrantForTarget = (
    occasion: MockHostingOccasion,
    owner: MockHostingParticipant,
    target: MockHostingParticipant
  ): HostingHandoffGrantDto => {
    const expiresAtMs = Date.now() + HANDOFF_GRANT_TTL_MS;
    const grant = `h_mock_${randomUUID()}`;
    ctx.hostingHandoffGrants.set(grant, {
      occasionId: occasion.id,
      ownerParticipantId: owner.id,
      targetParticipantId: target.id,
      targetTokenVersion: target.tokenVersion,
      expiresAtMs,
    });
    const targetVotes = occasion.votes[target.id] ?? {};
    const unvotedRecipeIds = liveShortlistOf(occasion)
      .filter((item) => targetVotes[item.recipeId] == null)
      .map((item) => item.recipeId as any);
    return {
      grant,
      expiresAtUtc: new Date(expiresAtMs).toISOString() as any,
      targetParticipantId: target.id as any,
      targetName: liveParticipantName(target),
      hasDietaryRestrictions: Boolean(target.dietaryRestrictions?.trim()),
      unvotedRecipeIds,
    };
  };

  return {
    allocateOccasionId,
    allocateParticipantId,
    issueDeterministicToken,
    resolveGuestOwnerToken,
    resolveHandoffGrant,
    issueHandoffGrantForTarget,
  };
}

export type HostingAccess = ReturnType<typeof createHostingAccess>;
