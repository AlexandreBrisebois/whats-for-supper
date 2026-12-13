import { builders, toDateStr } from '../../../src/testing/builders';
import { deriveMockDishRole } from '../schedule/plans';
import type { MockHostingVote, MockHostingParticipant, MockHostingOccasion } from './types';
import type { MockCommonContext } from '../context';
import type {
  HostingOverviewDto,
  HostingPlanDto,
  SupperDishDto,
} from '../../../src/lib/api/generated/models/index';

export function createHostingViews(ctx: MockCommonContext) {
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

  return {
    hostingUuidPattern,
    isValidHostingDate,
    hostingDisplayTitle,
    formatHostingShortDate,
    buildHostingSupperDish,
    isLiveHouseholdParticipant,
    resolveHostingRecipe,
    liveShortlistOf,
    liveParticipantName,
    hostingParticipantStatus,
    buildHostingPlan,
    buildHostingOverview,
  };
}

export type HostingViews = ReturnType<typeof createHostingViews>;
