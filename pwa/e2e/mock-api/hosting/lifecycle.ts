import { FIXED_E2E_TIMESTAMP } from '../schedule/plans';
import type { MockHostingVote, MockHostingParticipant, MockHostingOccasion } from './types';
import type { MockCommonContext } from '../context';
import type { HostingViews } from './views';
import type { HostingAccess } from './access';
import type { SupperPlanDto } from '../../../src/lib/api/generated/models/index';

export function createHostingLifecycle(
  ctx: MockCommonContext,
  views: HostingViews,
  access: HostingAccess
) {
  const { page } = ctx;
  const { buildHostingSupperDish, buildHostingPlan } = views;
  const { allocateOccasionId, allocateParticipantId, issueDeterministicToken } = access;
  const syncHostingScheduleEntry = (occasion: MockHostingOccasion) => {
    if (occasion.status === 'cancelled') return;
    const existing = ctx.scheduleEntries.get(occasion.supperDate);
    const plan = buildHostingPlan(occasion);
    if (existing) {
      existing.plan = plan as unknown as SupperPlanDto;
      existing.status = 0;
    } else {
      ctx.scheduleEntries.set(occasion.supperDate, {
        plan: plan as unknown as SupperPlanDto,
        status: 0,
      });
    }
  };
  const emitHostingUpdated = async (occasion: MockHostingOccasion, scheduleChanged: boolean) => {
    const d = new Date(`${occasion.supperDate}T00:00:00Z`);
    const dayOfWeek = (d.getUTCDay() + 6) % 7;
    const weekStartDate = ctx.addDays(occasion.supperDate, -dayOfWeek);
    const weekOffset = Math.round(
      (Date.parse(`${weekStartDate}T00:00:00Z`) -
        Date.parse(`${ctx.scheduleCalendar.referenceWeekStartDate}T00:00:00Z`)) /
        (7 * 86400000)
    );
    try {
      await page.evaluate(
        (payload) => {
          const source = (window as any).__sseSource as EventSource | undefined;
          source?.dispatchEvent(
            new MessageEvent('hosting_updated', {
              data: JSON.stringify(payload),
            })
          );
        },
        {
          type: 'hosting_updated',
          occasionId: occasion.id,
          supperDate: occasion.supperDate,
          weekStartDate,
          revision: scheduleChanged ? ctx.scheduleRevision : null,
          occasionVersion: occasion.version,
        }
      );
    } catch (error) {
      if (!ctx.droppedNotification(error)) throw error;
    }
    if (scheduleChanged) {
      await ctx.emitSchedule(weekOffset, ctx.scheduleCalendar.referenceWeekStartDate);
    }
  };
  const syncOccasionPortions = (occasion: MockHostingOccasion) => {
    if (occasion.status === 'cancelled') return;
    const headcount = Math.max(
      1,
      occasion.participants.filter((p) => p.active && p.included).length
    );
    ctx.servingMock.syncHostingDate(occasion.supperDate, headcount);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
  };
  const seedHostingOccasion = (seed: {
    id?: string;
    supperDate: string;
    status?: 'open' | 'chosen' | 'cancelled';
    title?: string;
    shortlist?: string[];
    chosenRecipeId?: string | null;
    dishes?: string[];
    createdAt?: string;
    issueLinks?: boolean;
    participants?: Array<{
      id?: string;
      kind?: 'household' | 'guest';
      familyMemberId?: string | null;
      name: string;
      included?: boolean;
      addedBy?: string | null;
      active?: boolean;
      dietaryRestrictions?: string | null;
      votes?: Record<string, 'like' | 'pass'>;
      firstOpenedAt?: string | null;
      issuedForDate?: string | null;
      completedAt?: string | null;
    }>;
  }): MockHostingOccasion => {
    const id = seed.id ?? allocateOccasionId();
    const votes: Record<string, Record<string, MockHostingVote>> = {};
    const participants: MockHostingParticipant[] = (seed.participants ?? []).map((p) => {
      const pid = allocateParticipantId(p.id ?? null);
      if (p.votes && Object.keys(p.votes).length > 0) {
        votes[pid] = { ...p.votes };
      }
      return {
        id: pid,
        kind: p.kind ?? (p.familyMemberId ? 'household' : 'guest'),
        familyMemberId: p.familyMemberId ?? null,
        name: p.name,
        included: p.included ?? true,
        addedBy: p.addedBy ?? null,
        active: p.active ?? true,
        tokenVersion: 1,
        firstOpenedAt: p.firstOpenedAt ?? null,
        issuedForDate: p.issuedForDate ?? null,
        completedAt: p.completedAt ?? null,
        dietaryRestrictions: p.dietaryRestrictions ?? null,
        dietaryRestrictionsFrom: null,
        dietaryRestrictionsUpdatedAt: p.dietaryRestrictions
          ? (seed.createdAt ?? FIXED_E2E_TIMESTAMP)
          : null,
      };
    });
    const seededStatus = seed.status ?? 'open';
    const seededChosenId =
      seededStatus === 'chosen'
        ? (seed.chosenRecipeId ?? seed.dishes?.[0] ?? seed.shortlist?.[0] ?? null)
        : null;
    const seededDishIds =
      seededStatus === 'chosen'
        ? seed.dishes && seed.dishes.length > 0
          ? seed.dishes
          : seededChosenId
            ? [seededChosenId]
            : []
        : [];
    const occasion: MockHostingOccasion = {
      id,
      supperDate: seed.supperDate,
      status: seededStatus,
      version: 1,
      title: (seed.title ?? '').trim(),
      shortlist: (seed.shortlist ?? []).map((recipeId) => ({
        recipeId,
        addedAt: seed.createdAt ?? FIXED_E2E_TIMESTAMP,
      })),
      participants,
      votes,
      chosenRecipeId: seededChosenId,
      dishes: seededDishIds.map(buildHostingSupperDish),
      createdAt: seed.createdAt ?? FIXED_E2E_TIMESTAMP,
    };
    ctx.hostingOccasions.set(occasion.id, occasion);
    if (occasion.status !== 'cancelled') {
      syncHostingScheduleEntry(occasion);
      syncOccasionPortions(occasion);
    }
    if (seed.issueLinks) {
      for (const p of occasion.participants) {
        if (p.active && p.included) {
          const token = issueDeterministicToken(p);
          ctx.hostingGuestTokens.set(token, {
            occasionId: occasion.id,
            participantId: p.id,
            tokenVersion: p.tokenVersion,
          });
          if (p.issuedForDate == null) p.issuedForDate = occasion.supperDate;
        }
      }
    }
    return occasion;
  };

  return {
    syncHostingScheduleEntry,
    emitHostingUpdated,
    syncOccasionPortions,
    seedHostingOccasion,
  };
}
