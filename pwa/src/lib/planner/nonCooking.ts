import type { NonCookingPlanDto } from '@/lib/api/generated/models';
import { getLocale, t, type Locale } from '@/locales';
import type { SupperPlan } from './supperPlan';

function isSupperPlan(
  value: SupperPlan | NonCookingPlanDto | null | undefined
): value is SupperPlan {
  return (
    !!value &&
    (value.kind === 'empty' ||
      value.kind === 'meal' ||
      value.kind === 'notCooking' ||
      value.kind === 'mystery')
  );
}

function readNotCookingContent(
  plan?: SupperPlan | NonCookingPlanDto | null
): { kind?: string | null; customLabel?: string | null } | null {
  if (!plan) return null;
  if (isSupperPlan(plan)) {
    if (plan.kind === 'mystery') return { kind: 'mystery', customLabel: null };
    if (plan.kind === 'notCooking') return plan.notCooking;
    return null;
  }
  return plan;
}

export function nonCookingLabel(
  plan?: SupperPlan | NonCookingPlanDto | null,
  locale?: Locale
): string {
  const content = readNotCookingContent(plan);
  if (content?.kind === 'custom') return content.customLabel ?? '';
  if (content?.kind === 'mystery') return t('planner.mysteryNight', 'Mystery night', locale);
  if (content?.kind === 'eating_out') return t('planner.eatingOut', 'Eating out', locale);
  return t('home.orderingIn', 'Take Out', locale);
}

export function nonCookingNote(plan?: SupperPlan | NonCookingPlanDto | null): string | null {
  const content = readNotCookingContent(plan);
  return content?.kind === 'order_in' || content?.kind === 'eating_out'
    ? content.customLabel || null
    : null;
}

export function formatSupperPlanDate(date: string, locale?: Locale): string {
  const resolvedLocale = locale ?? getLocale();
  return new Intl.DateTimeFormat(resolvedLocale === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}

export function formatShortSupperPlanDate(date: string, locale?: Locale): string {
  const resolvedLocale = locale ?? getLocale();
  return new Intl.DateTimeFormat(resolvedLocale === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}
