import {
  type HostingPlanDto,
  type MealPlan,
  type SupperDishDto,
  type SupperPlanDto,
} from '../../../../src/lib/api/generated/models/index';
import { builders, toDateStr } from '../../../../src/testing/builders';
import type { MockCommonContext } from '../../context';
import type { MockScheduleEntry } from '../../schedule/state';
import type { HostingHelpers } from '../../hosting/helpers';
import { deriveMockDishRole, sortMockDishesByCourse } from '../../schedule/plans';

export async function registerScheduleDishRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  await page.route('**/api/schedule/day/*/dishes/*', async (route) => {
    const method = route.request().method();
    if (method !== 'PUT' && method !== 'DELETE') return route.fallback();
    const url = new URL(route.request().url());
    const segments = url.pathname.split('/');
    if (segments.length !== 7 || !segments[4] || !segments[6]) return route.fallback();
    const date = segments[4] ?? '';
    const recipeId = segments[6] ?? '';
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(parsed.getTime()) && toDateStr(parsed) === value;
    };
    if (!validDate(date) || !uuidPattern.test(recipeId)) {
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid date or recipeId.' },
      });
    }
    const body =
      method === 'PUT'
        ? (route.request().postDataJSON() as {
            occurrenceId?: unknown;
            headline?: unknown;
          } | null)
        : null;
    const occurrenceId =
      method === 'PUT' ? body?.occurrenceId : url.searchParams.get('occurrenceId');
    if (
      typeof occurrenceId !== 'string' ||
      !uuidPattern.test(occurrenceId) ||
      (method === 'PUT' &&
        body?.headline !== undefined &&
        body?.headline !== null &&
        typeof body?.headline !== 'boolean')
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid occurrenceId or request body.' },
      });
    }

    if (method === 'PUT' && !ctx.isKnownRecipe(recipeId)) {
      return ctx.fulfill(route, {
        status: 404,
        json: { message: 'Recipe not found.' },
      });
    }

    const entry = ctx.scheduleEntries.get(date);
    const isHostingEntry = entry?.plan?.kind === 'hosting';
    const hostingPlan = isHostingEntry ? (entry!.plan as HostingPlanDto) : null;
    const hostingOccasion =
      isHostingEntry && hostingPlan?.occasionId
        ? ctx.hostingOccasions.get(String(hostingPlan.occasionId))
        : undefined;
    const existingDishes: SupperDishDto[] | null =
      entry?.plan?.kind === 'meal' &&
      'dishes' in entry.plan &&
      Array.isArray((entry.plan as MealPlan).dishes)
        ? ((entry.plan as MealPlan).dishes ?? [])
        : isHostingEntry && hostingPlan?.status === 'chosen' && Array.isArray(hostingPlan.dishes)
          ? (hostingPlan.dishes as SupperDishDto[])
          : null;
    const fullyPrepared =
      Boolean(entry?.preparation) ||
      entry?.status === 2 ||
      (existingDishes !== null &&
        existingDishes.length > 0 &&
        existingDishes.every((dish: any) => Boolean(dish.preparation)));

    if (
      date < ctx.scheduleCalendar.today ||
      !entry ||
      !existingDishes ||
      existingDishes.length === 0 ||
      entry.status === 3 ||
      entry.status === 4 ||
      fullyPrepared ||
      ctx.entryOccurrenceId(entry) !== occurrenceId
    ) {
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'That supper cannot be updated.' },
      });
    }

    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const buildDayDto = (targetDate: string, targetEntry: MockScheduleEntry) => ({
      day: weekdayNames[new Date(`${targetDate}T00:00:00Z`).getUTCDay()] ?? 'Mon',
      date: targetDate,
      plan: targetEntry.plan,
      status: targetEntry.status,
      occurrenceId: ctx.entryOccurrenceId(targetEntry),
      preparation: targetEntry.preparation ?? null,
      removalToken: ctx.removalToken(targetDate, targetEntry),
    });

    let mutated = false;
    if (method === 'PUT') {
      const promoteToHeadline = body?.headline === true;
      if (isHostingEntry && promoteToHeadline) {
        return ctx.fulfill(route, {
          status: 409,
          json: {
            message:
              'Cannot replace or promote the Chosen hosting headline here. Use Change dish instead.',
          },
        });
      }
      const existingIndex = existingDishes.findIndex((dish) => dish.recipe?.id === recipeId);
      if (existingIndex >= 0) {
        if (!isHostingEntry && promoteToHeadline && existingIndex !== 0) {
          const target = existingDishes[existingIndex]!;
          const remaining = existingDishes.filter((_, i) => i !== existingIndex);
          entry.plan = {
            kind: 'meal',
            dishes: [target, ...sortMockDishesByCourse(remaining)],
          } as MealPlan;
          mutated = true;
        }
      } else {
        const fullRecipe = builders.recipe({
          id: recipeId,
          ...ctx.recipeUpdates.get(recipeId),
        });
        const scheduleRecipe = builders.scheduleRecipe({
          id: recipeId,
          name: fullRecipe.name ?? 'Planned recipe',
          image: fullRecipe.imageUrl ?? `/api/recipes/${recipeId}/hero`,
          description: fullRecipe.description ?? null,
          ingredients: fullRecipe.ingredients ?? [],
          totalTime: fullRecipe.totalTime ?? null,
        });
        const role = deriveMockDishRole(fullRecipe.mealTypes);
        const newDish: SupperDishDto = { role, recipe: scheduleRecipe, preparation: null };
        const currentHeadline = existingDishes[0]!;
        const promoteAuto =
          !isHostingEntry &&
          (promoteToHeadline || (currentHeadline.role !== 'main' && role === 'main'));
        const nextDishes = promoteAuto
          ? [newDish, ...sortMockDishesByCourse(existingDishes)]
          : [currentHeadline, ...sortMockDishesByCourse([...existingDishes.slice(1), newDish])];
        if (isHostingEntry) {
          if (hostingOccasion) {
            hostingOccasion.dishes = nextDishes;
            hostingOccasion.version++;
            entry.plan = hosting.buildHostingPlan(hostingOccasion) as unknown as SupperPlanDto;
          } else {
            entry.plan = {
              ...hostingPlan!,
              dishes: nextDishes,
            } as unknown as SupperPlanDto;
          }
        } else {
          entry.plan = {
            kind: 'meal',
            dishes: nextDishes,
          } as MealPlan;
        }
        mutated = true;
      }
    } else {
      const existingIndex = existingDishes.findIndex((dish) => dish.recipe?.id === recipeId);
      if (existingIndex < 0) {
        return ctx.fulfill(route, {
          status: 404,
          json: { message: 'Dish not found on this supper.' },
        });
      }
      if (isHostingEntry && existingIndex === 0) {
        return ctx.fulfill(route, {
          status: 409,
          json: {
            message:
              'Cannot remove the Chosen hosting headline dish. Use Change dish or cancel hosting instead.',
          },
        });
      }
      if (existingDishes.length <= 1) {
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Cannot remove the last dish of a supper.' },
        });
      }
      const remaining = existingDishes.filter((_, i) => i !== existingIndex);
      if (existingIndex > 0) {
        const nextDishes = [remaining[0]!, ...sortMockDishesByCourse(remaining.slice(1))];
        if (isHostingEntry) {
          if (hostingOccasion) {
            hostingOccasion.dishes = nextDishes;
            hostingOccasion.version++;
            entry.plan = hosting.buildHostingPlan(hostingOccasion) as unknown as SupperPlanDto;
          } else {
            entry.plan = {
              ...hostingPlan!,
              dishes: nextDishes,
            } as unknown as SupperPlanDto;
          }
        } else {
          entry.plan = {
            kind: 'meal',
            dishes: nextDishes,
          } as MealPlan;
        }
      } else {
        const nextMainIndex = remaining.findIndex((dish) => dish.role === 'main');
        if (nextMainIndex >= 0) {
          const headline = remaining[nextMainIndex]!;
          const rest = remaining.filter((_, i) => i !== nextMainIndex);
          entry.plan = {
            kind: 'meal',
            dishes: [headline, ...sortMockDishesByCourse(rest)],
          } as MealPlan;
        } else {
          entry.plan = {
            kind: 'meal',
            dishes: sortMockDishesByCourse(remaining),
          } as MealPlan;
        }
      }
      mutated = true;
    }

    if (mutated) {
      ctx.scheduleRevision++;
      ctx.servingMock.calendarChanged([date], ctx.scheduleCalendar.referenceWeekStartDate);
    }

    await ctx.fulfill(route, {
      status: 200,
      json: { data: buildDayDto(date, entry) },
    });

    if (mutated) {
      await ctx.emitSchedule(
        Math.floor(
          (Date.parse(date) - Date.parse(ctx.scheduleCalendar.referenceWeekStartDate)) /
            (7 * 86400000)
        ),
        ctx.scheduleCalendar.referenceWeekStartDate
      );
    }
  });
}
