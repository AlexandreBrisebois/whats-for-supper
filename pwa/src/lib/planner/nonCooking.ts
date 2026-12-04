import type { NonCookingPlanDto } from '@/lib/api/generated/models';
import { getLocale, t } from '@/locales';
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

export function nonCookingLabel(plan?: SupperPlan | NonCookingPlanDto | null): string {
  const content = readNotCookingContent(plan);
  if (content?.kind === 'custom') return content.customLabel ?? '';
  if (content?.kind === 'mystery') return t('planner.mysteryNight', 'Mystery night');
  if (content?.kind === 'eating_out') return t('planner.eatingOut', 'Eating out');
  return t('home.orderingIn', 'Take Out');
}

export function nonCookingNote(plan?: SupperPlan | NonCookingPlanDto | null): string | null {
  const content = readNotCookingContent(plan);
  return content?.kind === 'order_in' || content?.kind === 'eating_out'
    ? content.customLabel || null
    : null;
}

export function formatSupperPlanDate(date: string): string {
  return new Intl.DateTimeFormat(getLocale() === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}

export function formatShortSupperPlanDate(date: string): string {
  return new Intl.DateTimeFormat(getLocale() === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}
