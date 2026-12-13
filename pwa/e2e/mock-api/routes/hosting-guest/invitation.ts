import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting/helpers';
import { buildGuestView } from './view';
import type {
  HostingGuestDishDto,
  HostingGuestMenuDishDto,
  HostingGuestMenuDishDto_role,
} from '../../../../src/lib/api/generated/models/index';

export async function registerHostingInvitationRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/hosting/guest/*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[3] !== 'guest') return route.fallback();
    if (route.request().method() !== 'GET') return route.fallback();
    const headers = hosting.hostingRequestHeaders(route);
    if (headers['x-hosting-grant'] !== undefined) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'GRANT_NOT_ALLOWED',
          message: 'Borrowed-turn grants cannot read guest invitations.',
        },
      });
    }

    const token = decodeURIComponent(segments[4] ?? '');
    const record = ctx.hostingGuestTokens.get(token);
    const occasion = record ? ctx.hostingOccasions.get(record.occasionId) : undefined;
    const participant =
      record && occasion
        ? occasion.participants.find((p) => p.id === record.participantId)
        : undefined;

    const isNotActive =
      !record ||
      !occasion ||
      !participant ||
      !participant.active ||
      !hosting.isLiveHouseholdParticipant(participant) ||
      participant.tokenVersion !== record.tokenVersion ||
      (participant.kind === 'household' && !participant.included);

    if (isNotActive) {
      const view = buildGuestView(ctx, hosting, {
        state: 'expired',
        expiredReason: 'notActive',
        occasion,
        participant,
      });
      return ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    if (occasion.status === 'cancelled') {
      const view = buildGuestView(ctx, hosting, {
        state: 'expired',
        expiredReason: 'cancelled',
        occasion,
        participant,
      });
      return ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    if (ctx.scheduleCalendar.today > occasion.supperDate) {
      const view = buildGuestView(ctx, hosting, {
        state: 'expired',
        expiredReason: 'supperPassed',
        occasion,
        participant,
      });
      return ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    let openedNow = false;
    if (participant.firstOpenedAt == null) {
      participant.firstOpenedAt = new Date().toISOString();
      occasion.version++;
      openedNow = true;
    }
    if (participant.issuedForDate == null) {
      participant.issuedForDate = occasion.supperDate;
    }

    const live = hosting.liveShortlistOf(occasion);
    const participantVotes = occasion.votes[participant.id] ?? {};
    const hasVoted = live.some((item) => participantVotes[item.recipeId] != null);
    const newDishIds =
      participant.completedAt != null
        ? live
            .filter((item) => participantVotes[item.recipeId] == null)
            .map((item) => item.recipeId as any)
        : [];
    const otherGuests = occasion.participants
      .filter((p) => p.kind === 'guest' && p.active && p.id !== participant.id)
      .map((p) => ({
        participantId: p.id as any,
        name: p.name,
        voted: hosting.hostingParticipantStatus(occasion, p) === 'voted',
      }));

    if (occasion.status === 'chosen') {
      const rawDishes =
        occasion.dishes.length > 0
          ? occasion.dishes
          : occasion.chosenRecipeId
            ? [hosting.buildHostingSupperDish(occasion.chosenRecipeId)]
            : live[0]?.recipeId
              ? [hosting.buildHostingSupperDish(live[0].recipeId)]
              : [];
      const menuDishes: HostingGuestMenuDishDto[] = rawDishes
        .filter((d) => d.recipe?.id && ctx.isKnownRecipe(String(d.recipe.id)))
        .map((d) => {
          const recipe = hosting.resolveHostingRecipe(String(d.recipe!.id));
          return {
            recipeId: recipe.recipeId as any,
            role: (d.role ?? 'main') as HostingGuestMenuDishDto_role,
            title: recipe.title,
            description: recipe.description,
            heroUrl: recipe.heroUrl,
            ingredientLines: recipe.ingredientLines,
          };
        });
      const headlineMenuDish = menuDishes[0] ?? null;
      const view = buildGuestView(ctx, hosting, {
        state: 'menuReveal',
        occasion,
        participant,
        hasVoted,
        otherGuests,
        menu: headlineMenuDish
          ? {
              recipeId: headlineMenuDish.recipeId,
              title: headlineMenuDish.title,
              description: headlineMenuDish.description,
              heroUrl: headlineMenuDish.heroUrl,
              ingredientLines: headlineMenuDish.ingredientLines,
              dishes: menuDishes,
            }
          : null,
      });
      await ctx.fulfill(route, { status: 200, json: { data: view } });
    } else {
      const dishes: HostingGuestDishDto[] = live.map((item) => {
        const recipe = hosting.resolveHostingRecipe(item.recipeId);
        return {
          recipeId: item.recipeId as any,
          title: recipe.title,
          description: recipe.description,
          heroUrl: recipe.heroUrl,
          ingredientLines: recipe.ingredientLines,
          myVote: (participantVotes[item.recipeId] ?? null) as any,
        };
      });
      const view = buildGuestView(ctx, hosting, {
        state: 'voting',
        occasion,
        participant,
        hasVoted,
        dishes,
        newDishIds,
        otherGuests,
      });
      await ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    if (openedNow) {
      await hosting.emitHostingUpdated(occasion, false);
    }
  });
}
