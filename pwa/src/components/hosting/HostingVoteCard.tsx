'use client';

import { useEffect, useState } from 'react';
import { motion, useMotionValueEvent, useTransform, type PanInfo } from 'framer-motion';
import { Heart, UtensilsCrossed, X } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import { t, tWithVars } from '@/locales';
import { useHorizontalCardMotion } from '@/hooks/useHorizontalCardMotion';

export interface HostingVoteDish {
  recipeId: string;
  title: string;
  description?: string | null;
  heroUrl?: string | null;
}

export interface HostingVoteCardProps {
  dishes: HostingVoteDish[];
  currentIndex: number;
  onVote: (recipeId: string, vote: 'like' | 'pass') => void;
  contextLabel?: string;
  dateChanged?: boolean;
  locale: Locale;
  savingBanner?: boolean;
}

function resolveGuestHeroUrl(path: string | null | undefined): string {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (baseUrl && path.startsWith('/api')) {
    const cleanBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    return `${cleanBase}${path}`;
  }
  return path;
}

interface SwipeDishCardProps {
  dish: HostingVoteDish;
  isFront: boolean;
  stackIndex: number;
  locale: Locale;
  onSwipeLike: () => void;
  onSwipePass: () => void;
}

function SwipeDishCard({
  dish,
  isFront,
  stackIndex,
  locale,
  onSwipeLike,
  onSwipePass,
}: SwipeDishCardProps) {
  const { x, controls, startDrag, dragProps, motionStyle } = useHorizontalCardMotion(isFront);
  const [hasVibrated, setHasVibrated] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useMotionValueEvent(x, 'change', (latest) => {
    if (Math.abs(latest) > 60 && !hasVibrated) {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(10);
      }
      setHasVibrated(true);
    } else if (Math.abs(latest) < 50 && hasVibrated) {
      setHasVibrated(false);
    }
  });

  const likeOpacity = useTransform(x, [20, 60], [0, 1]);
  const passOpacity = useTransform(x, [-60, -20], [1, 0]);
  const likeScale = useTransform(x, [0, 100], [0.5, 1.5]);
  const passScale = useTransform(x, [0, -100], [0.5, 1.5]);

  const scale = 1 - stackIndex * 0.05;
  const yOffset = stackIndex * 12;
  const opacity = 1 - stackIndex * 0.3;

  useEffect(() => {
    if (isFront) {
      void controls.start({
        x: 0,
        rotate: 0,
        scale: 1,
        y: 0,
        opacity: 1,
        transition: { type: 'spring', stiffness: 100, damping: 15 },
      });
    } else {
      void controls.start({
        x: 0,
        rotate: 0,
        scale: Math.max(0.8, scale),
        y: yOffset,
        opacity: Math.max(0, opacity),
        transition: { duration: 0.15 },
      });
    }
  }, [isFront, stackIndex, controls, scale, yOffset, opacity]);

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    if (!isFront) return;

    const threshold = 80;
    const velocityThreshold = 500;

    if (info.offset.x > threshold || info.velocity.x > velocityThreshold) {
      x.set(0);
      void controls
        .start({
          x: 500,
          rotate: 20,
          opacity: 0,
          transition: { duration: 0.3, ease: 'easeOut' },
        })
        .then(onSwipeLike);
    } else if (info.offset.x < -threshold || info.velocity.x < -velocityThreshold) {
      x.set(0);
      void controls
        .start({
          x: -500,
          rotate: -20,
          opacity: 0,
          transition: { duration: 0.3, ease: 'easeOut' },
        })
        .then(onSwipePass);
    } else {
      void controls.start({
        x: 0,
        rotate: 0,
        transition: { type: 'spring', stiffness: 100, damping: 15 },
      });
    }
  };

  const trimmedDescription = dish.description?.trim() ?? '';
  const heroSrc = resolveGuestHeroUrl(dish.heroUrl);
  const showImage = Boolean(heroSrc && failedSrc !== heroSrc);

  return (
    <motion.div
      style={{ ...motionStyle, zIndex: 10 - stackIndex }}
      {...dragProps}
      onPointerDown={startDrag}
      animate={controls}
      onDragEnd={handleDragEnd}
      className="absolute inset-x-0 top-0 bottom-5 cursor-grab active:cursor-grabbing"
      data-testid="hosting-vote-card"
      data-recipe-id={dish.recipeId}
      data-front={isFront}
      whileTap={isFront ? { scale: 0.98 } : {}}
    >
      <div className="flex h-full w-full flex-col overflow-hidden rounded-[2rem] border border-chrome-line bg-white shadow-card">
        <div
          className={`relative w-full overflow-hidden bg-charcoal-100 ${
            trimmedDescription ? 'h-[65%]' : 'h-[72%]'
          }`}
        >
          {showImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={heroSrc}
              alt={dish.title}
              onError={() => setFailedSrc(heroSrc)}
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover"
            />
          ) : (
            <div
              data-testid={`hosting-vote-card-image-fallback-${dish.recipeId}`}
              className="flex h-full w-full items-center justify-center bg-charcoal-100 text-icon-affordance"
            >
              <UtensilsCrossed size={40} aria-hidden="true" />
            </div>
          )}

          {isFront && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <motion.div
                style={{ opacity: likeOpacity, scale: likeScale }}
                className="flex flex-col items-center gap-2 rounded-full bg-garden-fill p-8 text-white shadow-2xl backdrop-blur-md"
              >
                <Heart size={48} fill="currentColor" aria-hidden="true" />
                <span className="text-xl font-black tracking-widest">
                  {t('hostingGuest.voting.likeBadge', 'LIKE', locale)}
                </span>
              </motion.div>

              <motion.div
                style={{ opacity: passOpacity, scale: passScale }}
                className="flex flex-col items-center gap-2 rounded-full bg-hearth-fill p-8 text-white shadow-2xl backdrop-blur-md"
              >
                <X size={48} aria-hidden="true" />
                <span className="text-xl font-black tracking-widest">
                  {t('hostingGuest.voting.passBadge', 'PASS', locale)}
                </span>
              </motion.div>
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/45 via-black/15 to-transparent" />
        </div>

        <div className="flex flex-1 flex-col justify-start p-5">
          <h2 className="font-heading text-xl font-extrabold leading-tight tracking-tight text-ink-body break-words">
            {dish.title}
          </h2>
          {trimmedDescription && (
            <p className="mt-2 line-clamp-2 text-sm font-medium leading-relaxed text-ink-muted">
              {trimmedDescription}
            </p>
          )}
        </div>
      </div>
    </motion.div>
  );
}

export function HostingVoteCard({
  dishes,
  currentIndex,
  onVote,
  contextLabel,
  dateChanged = false,
  locale,
  savingBanner = false,
}: HostingVoteCardProps) {
  const safeIndex = Math.max(0, Math.min(currentIndex, Math.max(0, dishes.length - 1)));
  const frontDish = dishes[safeIndex];
  const visibleDishes = dishes.slice(safeIndex, safeIndex + 3);

  if (!frontDish) {
    return null;
  }

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-between">
      <div className="mb-2.5 flex w-full max-w-md shrink-0 flex-wrap items-center justify-between gap-2">
        {contextLabel || dateChanged ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold text-ink-muted">
            {contextLabel && <span className="break-words">{contextLabel}</span>}
            {dateChanged && (
              <span
                data-testid="hosting-date-changed-badge"
                className="inline-flex items-center rounded-full border border-sunlight-line bg-ochre-100 px-2.5 py-0.5 text-xs font-bold text-sunlight-ink"
              >
                {t('hostingGuest.dateChanged', 'Date changed', locale)}
              </span>
            )}
          </div>
        ) : (
          <span aria-hidden="true" />
        )}

        <p
          data-testid="hosting-vote-counter"
          className="shrink-0 text-xs font-bold tracking-wide text-garden-ink"
        >
          {tWithVars(
            'hostingGuest.voting.counter',
            '{{current}} of {{total}}',
            { current: safeIndex + 1, total: dishes.length },
            locale
          )}
        </p>
      </div>

      <div
        data-testid="hosting-vote-stack"
        className="relative isolate min-h-0 max-h-[640px] w-full max-w-md flex-1"
      >
        {visibleDishes.map((dish, stackIndex) => (
          <SwipeDishCard
            key={dish.recipeId}
            dish={dish}
            isFront={stackIndex === 0}
            stackIndex={stackIndex}
            locale={locale}
            onSwipeLike={() => onVote(dish.recipeId, 'like')}
            onSwipePass={() => onVote(dish.recipeId, 'pass')}
          />
        ))}
      </div>

      <div className="relative z-10 mt-4 flex w-full max-w-xs shrink-0 flex-col items-center gap-3 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
        {savingBanner && (
          <div
            role="status"
            aria-live="polite"
            data-testid="hosting-saving-banner"
            className="rounded-full border border-sunlight-line bg-ochre-100 px-4 py-1.5 text-xs font-semibold text-sunlight-ink"
          >
            {t('hostingGuest.voting.savingBanner', "Saving your picks… we'll keep trying", locale)}
          </div>
        )}

        <div className="flex w-full items-center justify-around">
          <button
            type="button"
            onClick={() => onVote(frontDish.recipeId, 'pass')}
            data-testid="hosting-vote-pass"
            aria-label={tWithVars(
              'hostingGuest.voting.passAria',
              'Pass {{title}}',
              { title: frontDish.title },
              locale
            )}
            className="flex h-[68px] w-[68px] items-center justify-center rounded-full border border-hearth-line bg-white text-hearth-ink shadow-card transition-transform active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <X size={28} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onVote(frontDish.recipeId, 'like')}
            data-testid="hosting-vote-like"
            aria-label={tWithVars(
              'hostingGuest.voting.likeAria',
              'Like {{title}}',
              { title: frontDish.title },
              locale
            )}
            className="flex h-[68px] w-[68px] items-center justify-center rounded-full border border-garden-line bg-white text-garden-ink shadow-card transition-transform active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <Heart size={28} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
