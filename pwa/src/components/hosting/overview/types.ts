import { t, tWithVars } from '@/locales';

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

export function formatVoteCounts(likes: number, passes: number): string {
  const likesLabel =
    likes === 1
      ? t('hostingHost.likeCountOne', '1 Like')
      : tWithVars('hostingHost.likesCount', '{{count}} Likes', { count: likes });
  const passesLabel =
    passes === 1
      ? t('hostingHost.passCountOne', '1 Pass')
      : tWithVars('hostingHost.passesCount', '{{count}} Passes', { count: passes });
  return `${likesLabel} · ${passesLabel}`;
}
