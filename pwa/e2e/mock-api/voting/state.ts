import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import { REALISTIC_RECIPES } from '../../../src/testing/realistic-recipes';
import { dayAllRecipes } from '../schedule/plans';
import type { MockCommonContext } from '../context';
import type {
  SmartDefaultsDto,
  VotingSessionSnapshot,
} from '../../../src/lib/api/generated/models/index';

export interface MockVotingState {
  roundSequence: number;
  historyGeneration: number;
  activeRoundId: string;
  activeRoundWeek: string | null;
  roundIds: Map<string, string>;
  closeReceipts: Map<string, string>;
  requiresIdentity: Set<string>;
  liveVotes: Map<string, { recipeId: string; vote: number }>;
  history: Map<string, { recipeId: string; week: string; count: number; selected: boolean }>;
  sessionRevision: number;
  convergedRoundId: string | null;
  readSmartDefaults: (
    offset: number,
    reference: string
  ) => Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string };
  computePendingDiscoveryMemberIds: (phase: string) => string[];
  readSession: () => Omit<VotingSessionSnapshot, 'weekStartDate' | 'smartDefaults'> & {
    weekStartDate: string | null;
    smartDefaults: (Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string }) | null;
    pendingDiscoveryMemberIds: string[];
  };
  emitSession: () => Promise<void>;
}

export function createVotingState(ctx: MockCommonContext): MockVotingState {
  const { page } = ctx;
  const roundIds = new Map<string, string>();
  const closeReceipts = new Map<string, string>();
  const requiresIdentity = new Set<string>();
  const liveVotes = new Map<string, { recipeId: string; vote: number }>();

  const history = new Map<
    string,
    { recipeId: string; week: string; count: number; selected: boolean }
  >();

  return {
    roundSequence: 1,
    historyGeneration: 1,
    activeRoundId: MOCK_IDS.VOTING_ROUND as string,
    activeRoundWeek: null as string | null,
    roundIds,
    closeReceipts,
    requiresIdentity,
    liveVotes,
    history,
    sessionRevision: 0,
    convergedRoundId: null as string | null,

    readSmartDefaults: (
      offset: number,
      reference: string
    ): Omit<SmartDefaultsDto, 'weekStartDate'> & { weekStartDate: string } => {
      const schedule = ctx.makeSchedule(offset, reference);
      const selected = new Set(
        schedule.days.flatMap((day) => dayAllRecipes(day).flatMap((r) => (r.id ? [r.id] : [])))
      );
      const counts = new Map<string, number>();
      for (const vote of liveVotes.values()) {
        if (vote.vote === 1) counts.set(vote.recipeId, (counts.get(vote.recipeId) ?? 0) + 1);
      }
      const threshold = Math.floor(ctx.familyMembers.length / 2) + 1;
      const candidates = [...counts].filter(
        ([id, count]) => count >= threshold && !selected.has(id)
      );
      candidates.sort(
        (left, right) =>
          Number(right[1] === ctx.familyMembers.length) -
          Number(left[1] === ctx.familyMembers.length)
      );
      const empty = schedule.days.flatMap((day, dayIndex) =>
        ctx.scheduleEntries.has(day.date) ? [] : [dayIndex]
      );
      return {
        weekOffset: offset,
        weekStartDate: schedule.weekStartDate,
        familySize: ctx.familyMembers.length,
        consensusThreshold: threshold,
        consensusRecipesCount: candidates.length,
        preSelectedRecipes: candidates
          .slice(0, empty.length)
          .map(([recipeId, voteCount], index) => ({
            dayIndex: empty[index],
            recipeId,
            name: REALISTIC_RECIPES[recipeId]?.name ?? builders.recipe({ id: recipeId }).name,
            voteCount,
            unanimousVote: voteCount === ctx.familyMembers.length,
            isLocked: false,
          })),
        openSlots: empty.slice(candidates.length).map((dayIndex) => ({ dayIndex })),
      };
    },

    computePendingDiscoveryMemberIds: (phase: string): string[] => {
      if (phase !== 'collecting') return [];
      const weekStart = ctx.scheduleCalendar.currentWeekStartDate;
      const weekEnd = ctx.addDays(weekStart, 6);
      const scheduledRecipeIds = new Set<string>();
      for (const [date, entry] of ctx.scheduleEntries.entries()) {
        if (date >= weekStart && date <= weekEnd && entry.status !== 3) {
          for (const recipe of dayAllRecipes(entry)) {
            if (recipe.id) scheduledRecipeIds.add(recipe.id.toLowerCase());
          }
        }
      }
      const eligibleRecipes = ctx.browseRecipes.filter(
        (r) => r.isReady && r.isDiscoverable && r.id && !scheduledRecipeIds.has(r.id.toLowerCase())
      );
      if (eligibleRecipes.length === 0) return [];
      return ctx.familyMembers
        .filter((member) => {
          const memberId = member.id;
          if (!memberId) return false;
          return eligibleRecipes.some(
            (recipe) =>
              !liveVotes.has(`${recipe.id}:${memberId}`) &&
              !liveVotes.has(`${recipe.id}:${memberId.toLowerCase()}`)
          );
        })
        .map((member) => member.id!)
        .filter(Boolean);
    },

    readSession: (): Omit<VotingSessionSnapshot, 'weekStartDate' | 'smartDefaults'> & {
      weekStartDate: string | null;
      smartDefaults: ReturnType<MockVotingState['readSmartDefaults']> | null;
      pendingDiscoveryMemberIds: string[];
    } => {
      const consensusThreshold = Math.floor(ctx.familyMembers.length / 2) + 1;
      if (!ctx.activeRoundWeek)
        return {
          incarnationId: MOCK_IDS.MEMBER_TEST,
          revision: ctx.sessionRevision,
          roundId: ctx.activeRoundId,
          weekStartDate: null,
          phase: 'unowned',
          requiredSlots: null,
          coveredSlots: null,
          candidateCount: null,
          smartDefaults: null,
          pendingDiscoveryMemberIds: [],
          consensusThreshold,
        };
      const offset = Math.round(
        (Date.parse(ctx.activeRoundWeek) -
          Date.parse(ctx.scheduleCalendar.referenceWeekStartDate)) /
          (7 * 86400000)
      );
      const smartDefaults = ctx.readSmartDefaults(
        offset,
        ctx.scheduleCalendar.referenceWeekStartDate
      );
      const requiredSlots = ctx
        .makeSchedule(offset, ctx.scheduleCalendar.referenceWeekStartDate)
        .days.filter((day) => !ctx.scheduleEntries.has(day.date)).length;
      const candidateCount = smartDefaults.consensusRecipesCount ?? 0;
      if (candidateCount >= requiredSlots) ctx.convergedRoundId = ctx.activeRoundId;
      const phase = ctx.convergedRoundId === ctx.activeRoundId ? 'converged' : 'collecting';
      return {
        incarnationId: MOCK_IDS.MEMBER_TEST,
        revision: ctx.sessionRevision,
        roundId: ctx.activeRoundId,
        weekStartDate: ctx.activeRoundWeek,
        phase,
        requiredSlots,
        coveredSlots: Math.min(requiredSlots, candidateCount),
        candidateCount,
        smartDefaults,
        pendingDiscoveryMemberIds: ctx.computePendingDiscoveryMemberIds(phase),
        consensusThreshold,
      };
    },

    emitSession: async () => {
      ctx.sessionRevision++;
      const session = ctx.readSession();
      try {
        await page.evaluate((snapshot) => {
          const source = (window as any).__sseSource as EventSource | undefined;
          source?.dispatchEvent(
            new MessageEvent('voting_session_updated', {
              data: JSON.stringify({ type: 'voting_session_updated', session: snapshot }),
            })
          );
        }, session);
      } catch (error) {
        if (!ctx.droppedNotification(error)) throw error;
      }
    },
  };
}
