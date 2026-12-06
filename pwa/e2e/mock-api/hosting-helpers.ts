import type { Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  HostingHandoffGrantDto,
  HostingOverviewDto,
  HostingPlanDto,
  SupperDishDto,
  SupperPlanDto,
} from '../../src/lib/api/generated/models/index';
import { builders, toDateStr } from '../../src/testing/builders';
import { MOCK_IDS } from '../../src/testing/mock-ids';
import {
  HANDOFF_GRANT_TTL_MS,
  type MockCommonContext,
  type MockHostingOccasion,
  type MockHostingParticipant,
  type MockHostingVote,
} from './context';
import { deriveMockDishRole, FIXED_E2E_TIMESTAMP } from './plan-helpers';

export function createHostingHelpers(ctx: MockCommonContext) {
  const { page } = ctx;
  const hostingUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isValidHostingDate = (value: unknown): value is string => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && toDateStr(parsed) === value;
  };
  const hostingDisplayTitle = (rawTitle: string) =>
    rawTitle.trim() ? rawTitle.trim() : "We're hosting";
  const formatHostingShortDate = (isoDate: string): string => {
    const d = new Date(`${isoDate}T00:00:00Z`);
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return `${weekdays[d.getUTCDay()]}, ${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
  };
  const buildHostingSupperDish = (recipeId: string): SupperDishDto => {
    const baseBrowse = ctx.browseRecipes.find((r) => r.id === recipeId);
    const full = builders.recipe({
      ...(baseBrowse ?? {}),
      id: recipeId,
      ...ctx.recipeUpdates.get(recipeId),
    });
    return {
      role: deriveMockDishRole(full.mealTypes),
      recipe: builders.scheduleRecipe({
        id: recipeId,
        name: full.name ?? 'Planned recipe',
        image: full.imageUrl ?? `/api/recipes/${recipeId}/hero`,
        description: full.description ?? null,
        ingredients: full.ingredients ?? [],
        totalTime: full.totalTime ?? null,
      }),
      preparation: null,
    };
  };
  const isLiveHouseholdParticipant = (p: MockHostingParticipant): boolean =>
    p.kind !== 'household' ||
    (p.familyMemberId != null &&
      ctx.familyMembers.some((m) => m.id?.toLowerCase() === p.familyMemberId!.toLowerCase()));
  const hostingRelSegments = (urlString: string) => {
    const pathname = new URL(urlString).pathname;
    const idx = pathname.indexOf('/api/hosting');
    const rel = idx >= 0 ? pathname.slice(idx) : pathname;
    return rel.split('/');
  };
  const hostingRequestHeaders = (route: Route): Record<string, string> => {
    const req = route.request() as { headers?: () => Record<string, string> };
    const raw = typeof req.headers === 'function' ? req.headers() : {};
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      normalized[k.toLowerCase()] = v;
    }
    return normalized;
  };
  const isGuestTokenAuthHeader = (headers: Record<string, string>): boolean => {
    const secret = headers['x-hearth-secret'];
    if (secret && (secret.startsWith('t_') || ctx.hostingGuestTokens.has(secret))) return true;
    const auth = headers['authorization'];
    if (auth) {
      const bearer = auth.replace(/^Bearer\s+/i, '').trim();
      if (bearer.startsWith('t_') || ctx.hostingGuestTokens.has(bearer)) return true;
    }
    return false;
  };
  const hasHouseholdAuth = async (route: Route): Promise<boolean> => {
    const headers = hostingRequestHeaders(route);
    if (isGuestTokenAuthHeader(headers)) return false;
    if (typeof page.context !== 'function') return true;
    const cookies = await page.context().cookies();
    return (
      cookies.some((c) => c.name === 'h_access' && Boolean(c.value) && !c.value.startsWith('t_')) ||
      Boolean(headers['x-hearth-secret']) ||
      Boolean(headers['authorization'])
    );
  };
  const checkHostingDemoGeneration = (route: Route): boolean => {
    if (!ctx.recoveryOptions.demoMode) return true;
    const headers = hostingRequestHeaders(route);
    return headers['x-demo-generation'] === ctx.generation();
  };
  const rejectUnauthorized = (route: Route) =>
    ctx.fulfill(route, {
      status: 401,
      json: {
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Household authorization required.',
      },
    });
  const rejectStaleDemoGeneration = (route: Route) =>
    ctx.fulfill(route, {
      status: 412,
      json: {
        status: 412,
        code: 'DEMO_RESET_REQUIRED',
        message: 'The demo has reset. Refresh before continuing.',
        generation: ctx.generation(),
      },
    });
  const resolveHostingRecipe = (recipeId: string) => {
    const baseBrowse = ctx.browseRecipes.find((r) => r.id === recipeId);
    const full = builders.recipe({
      ...(baseBrowse ?? {}),
      id: recipeId,
      ...ctx.recipeUpdates.get(recipeId),
    });
    const ingredientLines =
      Array.isArray(full.ingredientLines) && full.ingredientLines.length > 0
        ? full.ingredientLines.map((line) => line.description ?? '').filter(Boolean)
        : (full.ingredients ?? []);
    return {
      recipeId,
      title: full.name ?? 'Mock Recipe',
      description: full.description ?? null,
      heroUrl: `/api/recipes/${recipeId}/hero`,
      ingredientLines,
    };
  };
  const liveShortlistOf = (occasion: MockHostingOccasion) =>
    occasion.shortlist.filter((item) => ctx.isKnownRecipe(item.recipeId));
  const liveParticipantName = (p: MockHostingParticipant): string => {
    if (p.kind === 'household' && p.familyMemberId) {
      const member = ctx.familyMembers.find(
        (m) => m.id?.toLowerCase() === p.familyMemberId!.toLowerCase()
      );
      if (member?.name) return member.name;
    }
    return p.name;
  };
  const hostingParticipantStatus = (
    occasion: MockHostingOccasion,
    p: MockHostingParticipant
  ): 'notYet' | 'opened' | 'voted' => {
    const live = liveShortlistOf(occasion);
    const votingShortlist =
      occasion.status === 'chosen' ? live.filter((item) => !item.addedAfterChosen) : live;
    const participantVotes = occasion.votes[p.id] ?? {};
    if (
      votingShortlist.length > 0 &&
      votingShortlist.every((item) => participantVotes[item.recipeId] != null)
    ) {
      return 'voted';
    }
    if (p.firstOpenedAt != null) return 'opened';
    return 'notYet';
  };
  const buildHostingPlan = (occasion: MockHostingOccasion): HostingPlanDto => {
    const activeIncluded = occasion.participants.filter(
      (p) => p.active && p.included && isLiveHouseholdParticipant(p)
    );
    const headcount = Math.max(1, activeIncluded.length);
    const voterCount = activeIncluded.length;
    const votedCount = activeIncluded.filter(
      (p) => hostingParticipantStatus(occasion, p) === 'voted'
    ).length;
    const live = liveShortlistOf(occasion);
    return {
      kind: 'hosting',
      occasionId: occasion.id as any,
      title: hostingDisplayTitle(occasion.title),
      status: occasion.status === 'chosen' ? 'chosen' : 'open',
      canShare: live.length >= 2,
      votedCount,
      voterCount,
      headcount,
      dishes: occasion.status === 'chosen' ? occasion.dishes.map((d) => ({ ...d })) : null,
    };
  };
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
  const buildHostingOverview = (
    occasion: MockHostingOccasion,
    actingMemberId?: string | null
  ): HostingOverviewDto => {
    const live = liveShortlistOf(occasion);
    const activeParticipants = occasion.participants.filter(
      (p) => p.active && isLiveHouseholdParticipant(p)
    );
    const activeIncluded = activeParticipants.filter((p) => p.included);
    const headcount = Math.max(1, activeIncluded.length);
    const shortlist = live.map((item) => {
      const recipe = resolveHostingRecipe(item.recipeId);
      const voteCount = activeIncluded.filter(
        (p) => occasion.votes[p.id]?.[item.recipeId] != null
      ).length;
      return {
        recipeId: item.recipeId as any,
        title: recipe.title,
        description: recipe.description,
        heroUrl: recipe.heroUrl,
        ingredientLines: recipe.ingredientLines,
        voteCount,
      };
    });
    const tally = live
      .map((item, idx) => {
        const recipe = resolveHostingRecipe(item.recipeId);
        let likes = 0;
        let passes = 0;
        for (const p of activeIncluded) {
          const v = occasion.votes[p.id]?.[item.recipeId];
          if (v === 'like') likes++;
          else if (v === 'pass') passes++;
        }
        return {
          idx,
          recipeId: item.recipeId as any,
          title: recipe.title,
          likes,
          passes,
        };
      })
      .sort((a, b) => b.likes - a.likes || a.idx - b.idx)
      .map(({ idx: _idx, ...row }) => row);
    const actingParticipant = actingMemberId
      ? activeIncluded.find(
          (p) =>
            p.kind === 'household' &&
            p.familyMemberId?.toLowerCase() === actingMemberId.toLowerCase()
        )
      : undefined;
    const myVotes: Record<string, MockHostingVote> = {};
    if (actingParticipant) {
      const rawVotes = occasion.votes[actingParticipant.id] ?? {};
      for (const item of live) {
        const v = rawVotes[item.recipeId];
        if (v) myVotes[item.recipeId] = v;
      }
    }
    const statusRank = { notYet: 0, opened: 1, voted: 2 } as const;
    const participants = activeParticipants
      .map((p, index) => {
        const status = hostingParticipantStatus(occasion, p);
        const addedByName = p.addedBy
          ? (() => {
              const owner = occasion.participants.find((o) => o.id === p.addedBy);
              return owner ? liveParticipantName(owner) : null;
            })()
          : null;
        return {
          index,
          status,
          dto: {
            id: p.id as any,
            kind: p.kind as any,
            familyMemberId: p.familyMemberId as any,
            displayName: liveParticipantName(p),
            status: status as any,
            addedByName,
            included: p.included,
            dietaryRestrictions: p.dietaryRestrictions,
            dietaryRestrictionsFrom: p.dietaryRestrictionsFrom,
          },
        };
      })
      .sort((a, b) => {
        const aRank = statusRank[a.status] < 2 ? 0 : 1;
        const bRank = statusRank[b.status] < 2 ? 0 : 1;
        return aRank - bRank || a.index - b.index;
      })
      .map((entry) => entry.dto);
    return {
      id: occasion.id as any,
      status: occasion.status as any,
      version: occasion.version,
      title: hostingDisplayTitle(occasion.title),
      supperDate: occasion.supperDate as any,
      canShare: live.length >= 2,
      shortlist,
      tally,
      myVotes: myVotes as any,
      participants,
      headcount,
      portions: headcount,
      chosenRecipeId: (occasion.status === 'chosen' ? occasion.chosenRecipeId : null) as any,
    };
  };
  const resolveActingMemberId = async (route: Route): Promise<string | null> => {
    const headers = hostingRequestHeaders(route);
    if (headers['x-family-member-id']) return headers['x-family-member-id'];
    if (typeof page.context === 'function') {
      const cookies = await page.context().cookies();
      const found = cookies.find((c) => c.name === 'x-family-member-id');
      if (found?.value) return found.value;
    }
    return null;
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
    if (typeof page.evaluate === 'function') {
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
    }
    if (scheduleChanged) {
      await ctx.emitSchedule(weekOffset, ctx.scheduleCalendar.referenceWeekStartDate);
    }
  };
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

  for (const seed of ctx.recoveryOptions.hostingOccasions ?? []) {
    seedHostingOccasion(seed);
  }
  return {
    hostingUuidPattern,
    isValidHostingDate,
    hostingDisplayTitle,
    formatHostingShortDate,
    buildHostingSupperDish,
    isLiveHouseholdParticipant,
    hostingRelSegments,
    hostingRequestHeaders,
    isGuestTokenAuthHeader,
    hasHouseholdAuth,
    checkHostingDemoGeneration,
    rejectUnauthorized,
    rejectStaleDemoGeneration,
    resolveHostingRecipe,
    liveShortlistOf,
    liveParticipantName,
    hostingParticipantStatus,
    buildHostingPlan,
    syncHostingScheduleEntry,
    buildHostingOverview,
    resolveActingMemberId,
    emitHostingUpdated,
    allocateOccasionId,
    allocateParticipantId,
    issueDeterministicToken,
    resolveGuestOwnerToken,
    resolveHandoffGrant,
    issueHandoffGrantForTarget,
    syncOccasionPortions,
    seedHostingOccasion,
  };
}

export type HostingHelpers = ReturnType<typeof createHostingHelpers>;
