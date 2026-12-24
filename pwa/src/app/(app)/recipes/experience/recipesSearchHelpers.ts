import type {
  RecipeSearchFiltersDto,
  RecipeSearchPreferencesDto,
} from '@/lib/api/generated/models/index';
import { getLocale } from '@/locales';
import type { Locale } from '@/lib/i18n';

export type BrowseViewMode = 'stack' | 'list';
export type BrowseSortMode = 'alphabetical' | 'smart';

export const STACK_PAGE_SIZE = 20;
export const LIST_PAGE_SIZE = 12;

export interface RecipesEntryContext {
  gotoOnly: boolean;
  discoverableOnly: boolean;
  readyToReviewOnly: boolean;
  focus: boolean;
  addToDay: string | null;
  weekOffset: string | null;
  referenceWeekStartDate: string | null;
  hostingOccasion: string | null;
  addDishIntent: boolean;
  hostingReturnTo: 'setup' | 'overview';
}

export function buildRecipesEntryContext(
  searchParams: Pick<URLSearchParams, 'get'>
): RecipesEntryContext {
  return {
    gotoOnly: searchParams.get('gotoOnly') === 'true',
    discoverableOnly: searchParams.get('discoverableOnly') === 'true',
    readyToReviewOnly: searchParams.get('readyToReviewOnly') === 'true',
    focus: searchParams.get('focus') === 'search',
    addToDay: searchParams.get('addToDay'),
    weekOffset: searchParams.get('weekOffset'),
    referenceWeekStartDate: searchParams.get('referenceWeekStartDate'),
    hostingOccasion: searchParams.get('hostingOccasion'),
    addDishIntent: searchParams.get('intent') === 'addDish',
    hostingReturnTo: searchParams.get('returnTo') === 'overview' ? 'overview' : 'setup',
  };
}

export function buildHostingPlannerReturnUrl({
  occasionId,
  returnTo,
  weekOffset,
  referenceWeekStartDate,
}: {
  occasionId?: string | null;
  returnTo?: 'setup' | 'overview' | null;
  weekOffset?: string | null;
  referenceWeekStartDate?: string | null;
}): string {
  const params = new URLSearchParams();
  if (weekOffset !== null && weekOffset !== undefined && /^-?\d+$/.test(weekOffset)) {
    params.set('weekOffset', weekOffset);
  }
  if (referenceWeekStartDate) {
    params.set('referenceWeekStartDate', referenceWeekStartDate);
  }
  if (occasionId && returnTo) {
    params.set('hostingOccasion', occasionId);
    params.set('hostingSheet', returnTo);
  }
  const query = params.toString();
  return query ? `/planner?${query}` : '/planner';
}

export function hasSearchIntent(
  query: string,
  filters: RecipeSearchFiltersDto,
  preferences: RecipeSearchPreferencesDto
) {
  return (
    Boolean(query.trim()) ||
    Object.entries(filters).some(
      ([key, value]) =>
        key !== 'gotoOnly' &&
        key !== 'discoverableOnly' &&
        (Array.isArray(value) ? value.length > 0 : Boolean(value))
    ) ||
    Object.values(preferences).some((value) =>
      Array.isArray(value) ? value.length > 0 : Boolean(value)
    )
  );
}

export function appliedSelectionCount(
  filters: RecipeSearchFiltersDto,
  preferences: RecipeSearchPreferencesDto,
  discoverableOnly: boolean,
  gotoOnly: boolean
) {
  const count = (values: unknown[]) =>
    values.reduce<number>(
      (total, value) => total + (Array.isArray(value) ? value.length : value === true ? 1 : 0),
      0
    );
  const searchFilters = Object.entries(filters)
    .filter(([key]) => key !== 'discoverableOnly' && key !== 'gotoOnly')
    .map(([, value]) => value);
  return (
    count(searchFilters) +
    count(Object.values(preferences)) +
    Number(discoverableOnly) +
    Number(gotoOnly)
  );
}

export function plannerDayName(dayValue: string | null, locale?: Locale): string | null {
  const day = Number(dayValue);
  if (dayValue === null || !Number.isInteger(day) || day < 0 || day > 6) return null;
  return new Intl.DateTimeFormat((locale ?? getLocale()) === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'long',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(2026, 0, 5 + day)))
    .replace(/^./, (letter) => letter.toUpperCase());
}

export const isHistoryExpired = (error: unknown) => {
  const failure = error as { responseStatusCode?: number; status?: number; code?: string } | null;
  return (
    failure?.responseStatusCode === 409 ||
    failure?.status === 409 ||
    failure?.code === 'history_generation_expired'
  );
};
