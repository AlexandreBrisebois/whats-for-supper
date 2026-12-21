'use client';

import React from 'react';
import { motion, useMotionValue, useTransform, useAnimation, PanInfo } from 'framer-motion';
import { Compass, Search, Plus } from 'lucide-react';
import Link from 'next/link';
import { ROUTES } from '@/lib/constants/routes';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

interface EndCardProps {
  isEmpty?: boolean;
  onSwipeRight: () => void;
  onSwipeLeft: () => void;
  onAddRecipe?: () => void;
}

export const EndCard: React.FC<EndCardProps> = ({
  isEmpty = false,
  onSwipeRight,
  onSwipeLeft,
  onAddRecipe,
}) => {
  const { locale } = useLocale();
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 200], [-15, 15]);
  const controls = useAnimation();

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    const threshold = 80;
    const velocityThreshold = 500;

    if (info.offset.x > threshold || info.velocity.x > velocityThreshold) {
      controls
        .start({
          x: 500,
          rotate: 20,
          opacity: 0,
          transition: { duration: 0.3, ease: 'easeOut' },
        })
        .then(onSwipeRight);
    } else if (info.offset.x < -threshold || info.velocity.x < -velocityThreshold) {
      controls
        .start({
          x: -500,
          rotate: -20,
          opacity: 0,
          transition: { duration: 0.3, ease: 'easeOut' },
        })
        .then(onSwipeLeft);
    } else {
      controls.start({
        x: 0,
        rotate: 0,
        transition: { type: 'spring', stiffness: 100, damping: 15 },
      });
    }
  };

  return (
    <motion.div
      style={{
        x,
        rotate,
        transformOrigin: 'bottom center',
        touchAction: 'none',
        zIndex: 10,
      }}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={1}
      dragMomentum={false}
      animate={controls}
      onDragEnd={handleDragEnd}
      className="absolute inset-x-0 top-0 bottom-12 cursor-grab active:cursor-grabbing"
      data-testid={isEmpty ? 'browse-all-empty-state' : 'browse-all-end-card'}
      whileTap={{ scale: 0.98 }}
    >
      <div className="h-full w-full overflow-hidden rounded-[2.5rem] bg-cream shadow-card border border-chrome-line flex flex-col items-center justify-center px-8 py-12 gap-6">
        <div
          className={`flex items-center justify-center w-20 h-20 rounded-full border-2 ${isEmpty ? 'bg-ochre-100 border-sunlight-line' : 'bg-sage-50 border-garden-line'}`}
        >
          {isEmpty ? (
            <Search size={40} className="text-sunlight-ink" />
          ) : (
            <Compass size={40} className="text-sunlight-ink" />
          )}
        </div>

        <h2 className="text-3xl font-bold tracking-tight font-heading text-center text-ink-body leading-none">
          {isEmpty
            ? t('recipes.endCardEmptyTitle', 'Your Library is Empty', locale)
            : t('recipes.endCardDoneTitle', "What's for Supper?", locale)}
        </h2>

        <p className="text-base text-ink-muted text-center leading-snug max-w-xs font-medium">
          {isEmpty
            ? t(
                'recipes.endCardEmptyBody',
                'Start your collection by adding a favorite family recipe or capturing one from the web.',
                locale
              )
            : t(
                'recipes.endCardDoneBody',
                "You've flipped through your whole library. Did you find what you were looking for tonight?",
                locale
              )}
        </p>

        <Link
          href={onAddRecipe ? '#' : ROUTES.CAPTURE}
          data-testid={isEmpty ? 'browse-all-empty-capture-cta' : 'end-card-capture-cta'}
          onClick={(e) => {
            if (onAddRecipe) {
              e.preventDefault();
              onAddRecipe();
            }
          }}
          className="group mt-2 flex min-h-12 items-center gap-3 rounded-full bg-hearth-fill px-8 py-4 text-cream-100 shadow-sm transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active no-underline"
        >
          <Plus size={20} strokeWidth={3} />
          <span className="font-semibold text-sm">
            {isEmpty
              ? t('recipes.endCardAddNew', 'Add New Recipe', locale)
              : t('recipes.endCardCapture', 'Capture a Recipe', locale)}
          </span>
        </Link>

        {!isEmpty && (
          <Link
            href={ROUTES.HOME}
            className="inline-flex min-h-12 items-center text-xs font-semibold text-hearth-ink hover:text-hearth-ink transition-colors"
          >
            {t('recipes.endCardBackToPlanner', 'Back to Planner', locale)}
          </Link>
        )}
      </div>
    </motion.div>
  );
};
