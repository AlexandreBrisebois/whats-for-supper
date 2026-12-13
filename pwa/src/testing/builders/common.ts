import type {
  EmptyPlan,
  MealPlan,
  MysteryPlan,
  NotCookingPlan,
  ScheduleRecipeDto,
} from '../../lib/api/generated/models/index';
import type { CalendarContext } from '../../lib/deployment-calendar';

export const currentMonday = () => {
  const d = new Date('2026-05-04T12:00:00Z');
  return d;
};

export const toDateStr = (d: Date): string => d.toISOString().slice(0, 10);

type NotCookingKind = 'order_in' | 'eating_out' | 'custom';

function normalizeNotCookingKind(kind: unknown): NotCookingKind {
  if (kind === 'eating_out' || kind === 'custom' || kind === 'order_in') return kind;
  return 'order_in';
}

export function deriveSupperPlan(input: {
  recipe?: ScheduleRecipeDto | null;
  status?: number | null;
  nonCooking?: { kind?: string | null; customLabel?: string | null } | null;
}): EmptyPlan | MealPlan | NotCookingPlan | MysteryPlan {
  if (input.recipe) {
    return {
      kind: 'meal',
      dishes: [{ role: 'main', recipe: input.recipe }],
    };
  }
  if (input.status === 3) {
    if (input.nonCooking?.kind === 'mystery') {
      return { kind: 'mystery' };
    }
    return {
      kind: 'notCooking',
      notCooking: {
        kind: normalizeNotCookingKind(input.nonCooking?.kind),
        customLabel: input.nonCooking?.customLabel ?? null,
      },
    };
  }
  return { kind: 'empty' };
}

export const deploymentCalendar = (overrides: Partial<CalendarContext> = {}): CalendarContext => ({
  timeZone: 'UTC',
  capturedAtUtc: '2026-05-04T12:00:00Z',
  today: '2026-05-04',
  currentWeekStartDate: '2026-05-04',
  referenceWeekStartDate: '2026-05-04',
  nextDayAtUtc: '2026-05-05T00:00:00Z',
  ...overrides,
});
