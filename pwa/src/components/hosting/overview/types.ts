import { t, tWithVars, type Locale } from '@/locales';

export interface OrderedHostingDish {
  recipeId: string;
  title: string;
  heroUrl?: string | null;
  likes: number;
  passes: number;
}

export interface ChooseTargetDish {
  recipeId: string;
  title: string;
  heroUrl?: string | null;
}

export function formatVoteCounts(likes: number, passes: number, locale?: Locale): string {
  const likesLabel =
    likes === 1
      ? t('hostingHost.likeCountOne', '1 Like', locale)
      : tWithVars('hostingHost.likesCount', '{{count}} Likes', { count: likes }, locale);
  const passesLabel =
    passes === 1
      ? t('hostingHost.passCountOne', '1 Pass', locale)
      : tWithVars('hostingHost.passesCount', '{{count}} Passes', { count: passes }, locale);
  return `${likesLabel} · ${passesLabel}`;
}
