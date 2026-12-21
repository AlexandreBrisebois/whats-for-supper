import { getLocale } from '@/locales';
import type { Locale } from '@/lib/i18n';

export function parseRecipeTimeMinutes(duration: string | undefined | null): number | null {
  if (!duration) return null;

  let totalMinutes = 0;

  if (duration.startsWith('PT')) {
    const hoursMatch = duration.match(/(\d+)H/);
    const minutesMatch = duration.match(/(\d+)M/);
    const hours = hoursMatch?.[1] ? parseInt(hoursMatch[1], 10) : 0;
    const minutes = minutesMatch?.[1] ? parseInt(minutesMatch[1], 10) : 0;
    totalMinutes = hours * 60 + minutes;
  } else {
    const match = duration.match(/(\d+)/);
    if (match?.[1]) {
      totalMinutes = parseInt(match[1], 10);
    }
  }

  return totalMinutes > 0 ? totalMinutes : null;
}

export function minutesToIsoDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours > 0 && remainingMinutes > 0) return `PT${hours}H${remainingMinutes}M`;
  if (hours > 0) return `PT${hours}H`;
  return `PT${remainingMinutes}M`;
}

export function formatRecipeTime(duration: string | undefined | null, locale?: Locale): string {
  const totalMinutes = parseRecipeTimeMinutes(duration);
  if (totalMinutes === null) return '';

  const resolvedLocale = locale ?? getLocale();
  const minsUnit = resolvedLocale === 'fr' ? 'MIN' : 'MINS';
  const hourUnit = resolvedLocale === 'fr' ? ' H' : 'H';

  if (totalMinutes < 60) {
    return `${totalMinutes} ${minsUnit}`;
  }
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (m === 0) {
    return `${h}${hourUnit}`;
  }
  return `${h}${hourUnit} ${m} ${minsUnit}`;
}
