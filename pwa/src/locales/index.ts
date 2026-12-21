import { Locale, DEFAULT_LOCALE } from '@/lib/i18n';

import enCapture from './en/capture.json';
import enCommon from './en/common.json';
import enDemoReset from './en/demo-reset.json';
import enGrocery from './en/grocery.json';
import enHome from './en/home.json';
import enHostingGuest from './en/hosting-guest.json';
import enHostingHost from './en/hosting-host.json';
import enHousehold from './en/household.json';
import enPlanner from './en/planner.json';
import enRecipes from './en/recipes.json';
import frCapture from './fr/capture.json';
import frCommon from './fr/common.json';
import frDemoReset from './fr/demo-reset.json';
import frGrocery from './fr/grocery.json';
import frHome from './fr/home.json';
import frHostingGuest from './fr/hosting-guest.json';
import frHostingHost from './fr/hosting-host.json';
import frHousehold from './fr/household.json';
import frPlanner from './fr/planner.json';
import frRecipes from './fr/recipes.json';

export type { Locale };

export const LOCALE_KEY = 'locale';

let activeLocaleOverride: Locale | null = null;

export function setActiveLocale(locale: Locale | null): void {
  activeLocaleOverride = locale;
}

function mergeTranslations(...tables: Array<Record<string, unknown>>): Record<string, unknown> {
  return tables.reduce<Record<string, unknown>>((merged, table) => {
    for (const [key, value] of Object.entries(table)) {
      const existing = merged[key];
      if (
        existing &&
        value &&
        typeof existing === 'object' &&
        typeof value === 'object' &&
        !Array.isArray(existing) &&
        !Array.isArray(value)
      ) {
        merged[key] = mergeTranslations(
          existing as Record<string, unknown>,
          value as Record<string, unknown>
        );
      } else {
        merged[key] = value;
      }
    }
    return merged;
  }, {});
}

const translations: Record<Locale, Record<string, unknown>> = {
  en: mergeTranslations(
    enCommon,
    enHousehold,
    enHome,
    enPlanner,
    enGrocery,
    enRecipes,
    enCapture,
    enDemoReset,
    enHostingHost,
    enHostingGuest
  ),
  fr: mergeTranslations(
    frCommon,
    frHousehold,
    frHome,
    frPlanner,
    frGrocery,
    frRecipes,
    frCapture,
    frDemoReset,
    frHostingHost,
    frHostingGuest
  ),
};

export function getLocale(): Locale {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  if (activeLocaleOverride === 'en' || activeLocaleOverride === 'fr') {
    return activeLocaleOverride;
  }

  try {
    const stored = localStorage.getItem(LOCALE_KEY) as Locale | null;
    if (stored === 'en' || stored === 'fr') return stored;
  } catch {}

  return DEFAULT_LOCALE;
}

export function parseLocale(value: string | undefined): Locale {
  return value === 'fr' ? 'fr' : DEFAULT_LOCALE;
}

export function shareLocaleWithServer(locale: Locale): void {
  document.cookie = `${LOCALE_KEY}=${locale}; path=/; max-age=31536000; samesite=lax`;
}

export function setLocale(locale: Locale): void {
  if (typeof window === 'undefined') return;
  if (activeLocaleOverride !== null) {
    activeLocaleOverride = locale;
  }
  shareLocaleWithServer(locale);
  try {
    localStorage.setItem(LOCALE_KEY, locale);
  } catch {}
}

function getNestedValue(obj: Record<string, unknown>, keys: string[]): unknown {
  let current: unknown = obj;
  for (const key of keys) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function t(key: string, defaultValue: string, locale?: Locale): string {
  const resolvedLocale = locale ?? getLocale();
  const parts = key.split('.');
  const value = getNestedValue(translations[resolvedLocale], parts);
  return typeof value === 'string' ? value : defaultValue;
}

export function tWithVars(
  key: string,
  defaultValue: string,
  vars: Record<string, string | number>,
  locale?: Locale
): string {
  let result = t(key, defaultValue, locale);
  for (const [k, v] of Object.entries(vars)) {
    result = result.replace(`{{${k}}}`, String(v));
  }
  return result;
}
