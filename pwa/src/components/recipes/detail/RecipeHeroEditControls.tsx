'use client';

import type { ChangeEvent, RefObject } from 'react';
import { Camera, Clock, ImagePlus, RefreshCw } from 'lucide-react';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { DemoAiActionGate } from '@/components/demo/DemoAiActionGate';
import { useDemoMode } from '@/components/demo/DemoModeProvider';
import { cn } from '@/lib/utils';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export interface RecipeHeroEditControlsProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  userHeroFileInputRef?: RefObject<HTMLInputElement | null>;
  isHeroRefreshQueued?: boolean;
  isRequestingHeroRefresh?: boolean;
  isUploadingUserHero?: boolean;
  onHeroRegenerate: () => void;
  onHeroCameraClick: () => void;
  onUserHeroClick?: () => void;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onUserHeroFileChange?: (event: ChangeEvent<HTMLInputElement>) => void;
}

export function RecipeHeroEditControls({
  fileInputRef,
  userHeroFileInputRef,
  isHeroRefreshQueued = false,
  isRequestingHeroRefresh = false,
  isUploadingUserHero = false,
  onHeroRegenerate,
  onHeroCameraClick,
  onUserHeroClick,
  onFileChange,
  onUserHeroFileChange,
}: RecipeHeroEditControlsProps) {
  const { locale } = useLocale();
  const { aiStatus } = useAiCapability();
  const { mode } = useDemoMode();
  const isAiActive = aiStatus === 'active' && mode === false;

  const regenerateAriaLabel = isHeroRefreshQueued
    ? t('recipes.heroRefreshQueuedShort', 'Queued', locale)
    : t('recipes.regenerateHeroLabel', 'Regenerate hero image', locale);
  const regenerateVisibleLabel = isHeroRefreshQueued
    ? t('recipes.heroRefreshQueuedShort', 'Queued', locale)
    : t('recipes.createIllustratedPhoto', 'Create illustrated photo', locale);
  const takeNewPhotoLabel = t('recipes.takeNewPhotoLabel', 'Take a new photo', locale);
  const takePhotoForHeroLabel = t(
    'recipes.takePhotoForHero',
    'Take a photo for hero image',
    locale
  );
  const userDishPhotoLabel = t('recipes.useYourOwnDishPhoto', 'Use your own dish photo', locale);

  return (
    <div className="absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {userHeroFileInputRef && onUserHeroFileChange && (
          <input
            ref={userHeroFileInputRef}
            type="file"
            accept="image/*"
            aria-label={userDishPhotoLabel}
            className="hidden"
            onChange={onUserHeroFileChange}
          />
        )}
        {onUserHeroClick && (
          <button
            type="button"
            data-testid="hero-action-user-photo"
            aria-label={userDishPhotoLabel}
            title={userDishPhotoLabel}
            disabled={isUploadingUserHero}
            onClick={onUserHeroClick}
            className="inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-full border border-chrome-line bg-cream/95 px-4 py-2 text-sm font-semibold text-ink-body shadow-md backdrop-blur-md transition hover:bg-cream disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <ImagePlus size={18} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{userDishPhotoLabel}</span>
          </button>
        )}

        {isAiActive && (
          <button
            type="button"
            data-testid="hero-action-regenerate"
            aria-label={regenerateAriaLabel}
            title={regenerateAriaLabel}
            aria-disabled={isHeroRefreshQueued || isRequestingHeroRefresh}
            disabled={isHeroRefreshQueued || isRequestingHeroRefresh}
            onClick={onHeroRegenerate}
            className={cn(
              'inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-full border shadow-xl backdrop-blur-md transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
              isHeroRefreshQueued
                ? 'border-garden-line bg-sage-50/95 px-4 text-sm font-semibold text-garden-ink'
                : 'border-chrome-line bg-cream/95 px-4 text-sm font-semibold text-ink-body hover:bg-cream active:scale-95 disabled:opacity-70'
            )}
          >
            {isHeroRefreshQueued ? (
              <>
                <Clock size={18} aria-hidden="true" />
                <span>{t('recipes.heroRefreshQueuedShort', 'Queued', locale)}</span>
              </>
            ) : (
              <>
                <RefreshCw size={18} aria-hidden="true" className="shrink-0" />
                <span className="hidden sm:inline">{regenerateVisibleLabel}</span>
              </>
            )}
          </button>
        )}
      </div>

      {isAiActive ? (
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            aria-label={takePhotoForHeroLabel}
            title={takePhotoForHeroLabel}
            className="hidden"
            onChange={onFileChange}
          />
          <button
            type="button"
            data-testid="hero-action-camera"
            aria-label={takeNewPhotoLabel}
            title={takeNewPhotoLabel}
            onClick={onHeroCameraClick}
            className="flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-cream/95 text-ink-body shadow-xl backdrop-blur-md transition-all hover:bg-cream active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <Camera size={22} aria-hidden="true" />
          </button>
        </div>
      ) : mode !== false ? (
        <DemoAiActionGate>{null}</DemoAiActionGate>
      ) : null}
    </div>
  );
}
