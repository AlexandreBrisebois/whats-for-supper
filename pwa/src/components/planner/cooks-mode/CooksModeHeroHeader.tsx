import { useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { ExternalLink, File, Flag, Images, Layers3, UtensilsCrossed, X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { Recipe, RecipeImportIssueReason } from '@/lib/api/recipes';
import { getImageUrl } from '@/lib/imageUtils';
import { t, tWithVars } from '@/locales';
import type { CookingViewMode, CooksModeRecipeSummary } from './types';

export interface CookingViewToggleProps {
  cookingViewMode: CookingViewMode;
  isEditing: boolean;
  isCompleting: boolean;
  onChooseCookingView: (mode: CookingViewMode) => void;
}

export function CookingViewToggle({
  cookingViewMode,
  isEditing,
  isCompleting,
  onChooseCookingView,
}: CookingViewToggleProps) {
  const { locale } = useLocale();
  return (
    <div
      role="group"
      aria-label={t('cook.view', 'View', locale)}
      data-testid="cooking-view-toggle"
      onClick={(event) => event.stopPropagation()}
      className="relative z-20 inline-flex min-h-12 max-w-full flex-wrap rounded-3xl border border-chrome-line bg-white/95 p-0.5 text-ink-body shadow-sm backdrop-blur-md"
    >
      {(['step-by-step', 'all-steps'] as const).map((mode) => {
        const selected = cookingViewMode === mode;
        const label =
          mode === 'all-steps'
            ? t('cook.viewAllSteps', 'All steps', locale)
            : t('cook.viewStepByStep', 'Step by step', locale);
        const shortLabel =
          mode === 'all-steps'
            ? t('cook.viewAllShort', 'All', locale)
            : t('cook.viewStepsShort', 'Steps', locale);
        return (
          <button
            key={mode}
            type="button"
            data-testid={`cooking-view-${mode}`}
            aria-label={label}
            aria-pressed={selected}
            disabled={isEditing || isCompleting}
            title={
              isEditing
                ? t('cook.viewEditBlocked', 'Save or cancel your edit to change view.', locale)
                : label
            }
            onClick={() => onChooseCookingView(mode)}
            className={`inline-flex min-h-[48px] min-w-[48px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-60 ${
              selected
                ? 'bg-sage-50 text-garden-ink shadow-sm'
                : 'text-ink-muted hover:bg-white hover:text-ink-body'
            }`}
          >
            {mode === 'all-steps' ? (
              <File size={16} aria-hidden="true" className="shrink-0" />
            ) : (
              <Layers3 size={16} aria-hidden="true" className="shrink-0" />
            )}
            <span>{shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

function HeroPhotoOpenButton({
  buttonRef,
  onOpen,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
}) {
  const { locale } = useLocale();
  const label = t('recipes.viewPhoto', 'View photo', locale);
  return (
    <button
      type="button"
      ref={buttonRef}
      data-testid="cooks-mode-photo-open"
      aria-label={label}
      onClick={onOpen}
      className="absolute inset-0 z-[1] block cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
    />
  );
}

export interface CooksModeHeroHeaderProps {
  initialRecipe: CooksModeRecipeSummary;
  recipeDetails: Recipe | null;
  cookingViewMode: CookingViewMode;
  isEditing: boolean;
  isCompleting: boolean;
  hasInstructions: boolean;
  isPrepStep: boolean;
  stackedLayout: boolean;
  focusedEdit: ReactNode;
  amountsPill?: ReactNode;
  ingredientsPane?: ReactNode;
  originalPending: boolean;
  originalActionRef: RefObject<HTMLButtonElement | null>;
  photoOpenRef: RefObject<HTMLButtonElement | null>;
  showDetailId: string | null;
  supperDishCount?: number;
  onOpenDishes?: () => void;
  onChooseCookingView: (mode: CookingViewMode) => void;
  onOpenOriginals: () => void;
  onOpenPhoto: () => void;
  onOpenReport: (reason: RecipeImportIssueReason) => void;
  onClose: () => void;
}

export function CooksModeHeroHeader({
  initialRecipe,
  recipeDetails,
  cookingViewMode,
  isEditing,
  isCompleting,
  hasInstructions,
  isPrepStep,
  stackedLayout,
  focusedEdit,
  amountsPill,
  ingredientsPane,
  originalPending,
  originalActionRef,
  photoOpenRef,
  showDetailId,
  supperDishCount = 0,
  onOpenDishes,
  onChooseCookingView,
  onOpenOriginals,
  onOpenPhoto,
  onOpenReport,
  onClose,
}: CooksModeHeroHeaderProps) {
  const { locale } = useLocale();
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const originalUrl = recipeDetails?.sourceType === 'url' ? recipeDetails.sourceUrl : null;
  const hasUsablePhoto = Boolean(initialRecipe.image) && failedPhoto !== initialRecipe.image;
  const hasOriginal = !!originalUrl || (recipeDetails?.imageCount ?? 0) > 0;

  if (!stackedLayout) {
    return (
      <div
        data-testid="cooks-mode-hero"
        className="flex h-full w-[38%] lg:w-[40%] shrink-0 flex-col border-r border-chrome-line bg-cream min-h-0"
      >
        <div className="shrink-0 p-4 pb-3">
          <div
            data-testid="cooks-mode-photo"
            className="relative h-40 lg:h-48 w-full overflow-hidden rounded-2xl border border-chrome-line bg-charcoal/5 shadow-sm"
          >
            {initialRecipe.image && failedPhoto !== initialRecipe.image ? (
              <img
                src={getImageUrl(initialRecipe.image)}
                onError={() => setFailedPhoto(initialRecipe.image)}
                alt={initialRecipe.name || t('planner.recipeFallbackAlt', 'Recipe', locale)}
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center bg-charcoal/5">
                <UtensilsCrossed size={48} className="text-charcoal/15" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-charcoal/90 via-charcoal/40 to-charcoal/15" />
            {hasUsablePhoto && (
              <HeroPhotoOpenButton buttonRef={photoOpenRef} onOpen={onOpenPhoto} />
            )}
            <div className="pointer-events-none relative z-10 flex h-full flex-col justify-between p-3">
              <div className="pointer-events-auto flex items-start justify-between gap-2">
                {hasOriginal && (
                  <button
                    type="button"
                    data-testid="cooks-mode-original"
                    ref={originalActionRef}
                    disabled={originalPending}
                    aria-busy={originalPending}
                    title={originalPending ? t('common.saving', 'Saving', locale) : undefined}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (originalPending) return;
                      if (originalUrl) {
                        if (recipeDetails?.id === initialRecipe.id)
                          window.open(originalUrl, '_blank', 'noopener,noreferrer');
                      } else onOpenOriginals();
                    }}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-chrome-line bg-white/95 px-3 py-2 text-sm font-semibold text-ink-body shadow-md transition hover:bg-white active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-wait disabled:opacity-60"
                  >
                    {originalUrl ? (
                      <ExternalLink size={18} aria-hidden="true" />
                    ) : (
                      <Images size={18} aria-hidden="true" />
                    )}
                    {t('recipes.viewOriginal', 'View Original', locale)}
                  </button>
                )}
              </div>
              <h2
                data-testid="cooks-mode-recipe-name"
                className="min-w-0 pr-14 font-heading break-words text-xl lg:text-2xl font-bold leading-tight text-white drop-shadow-sm"
              >
                {initialRecipe.name || t('cook.untitledRecipe', 'Untitled Recipe', locale)}
              </h2>
            </div>
          </div>
        </div>
        <div
          data-testid="cooks-mode-spread-ingredients"
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-1"
        >
          {ingredientsPane}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="cooks-mode-hero"
      className={`relative grid w-full shrink-0 grid-cols-1 grid-rows-[minmax(9.25rem,auto)_auto] border-b border-charcoal/5 md:flex md:h-full md:w-[40%] md:flex-col md:border-b-0 md:border-r ${isEditing ? 'max-md:hidden' : ''}`}
    >
      <div
        data-testid="cooks-mode-photo"
        className="relative col-start-1 row-start-1 min-h-36 overflow-hidden md:absolute md:inset-0"
      >
        {initialRecipe.image && failedPhoto !== initialRecipe.image ? (
          <img
            src={getImageUrl(initialRecipe.image)}
            onError={() => setFailedPhoto(initialRecipe.image)}
            alt={initialRecipe.name || 'Recipe'}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-charcoal/5">
            <UtensilsCrossed size={48} className="text-charcoal/10" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-charcoal/95 via-charcoal/80 via-[calc(100%_-_4rem)] to-charcoal/20 md:via-50% md:via-charcoal/35 md:to-transparent" />
        {hasUsablePhoto && <HeroPhotoOpenButton buttonRef={photoOpenRef} onOpen={onOpenPhoto} />}
      </div>
      <div className="pointer-events-none relative z-20 col-start-1 row-start-1 flex flex-col justify-between gap-2 p-3 pb-2.5 md:min-h-0 md:flex-1 md:gap-4 md:px-8 md:pb-0 md:pt-4">
        <div className="pointer-events-auto flex flex-wrap items-start justify-between gap-2">
          {hasOriginal && (
            <button
              type="button"
              data-testid="cooks-mode-original"
              ref={originalActionRef}
              disabled={originalPending}
              aria-busy={originalPending}
              title={originalPending ? t('common.saving', 'Saving', locale) : undefined}
              onClick={(event) => {
                event.stopPropagation();
                if (originalPending) return;
                if (originalUrl) {
                  if (recipeDetails?.id === initialRecipe.id)
                    window.open(originalUrl, '_blank', 'noopener,noreferrer');
                } else onOpenOriginals();
              }}
              className="inline-flex min-h-[48px] max-w-full items-center justify-center gap-2 rounded-full border border-chrome-line bg-white/95 px-3 py-2 text-sm font-semibold text-ink-body shadow-md transition hover:bg-white active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-wait disabled:opacity-60"
            >
              {originalUrl ? (
                <ExternalLink size={18} aria-hidden="true" className="shrink-0" />
              ) : (
                <Images size={18} aria-hidden="true" className="shrink-0" />
              )}
              <span className="min-w-0 break-words">
                {t('recipes.viewOriginal', 'View Original', locale)}
              </span>
            </button>
          )}
          <div
            data-testid="cooks-mode-top-actions"
            className="ml-auto flex max-w-full flex-wrap items-center gap-2"
          >
            {hasInstructions && !isEditing && recipeDetails?.canReimport && (
              <button
                type="button"
                data-testid={
                  isPrepStep ? 'cooks-mode-report-ingredients' : 'cooks-mode-report-steps'
                }
                aria-label={
                  isPrepStep
                    ? t('cook.reportIngredientsIssue', 'Report issue with ingredients', locale)
                    : t('cook.reportStepsIssue', 'Report issue with steps', locale)
                }
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenReport(isPrepStep ? 'ingredients' : 'steps');
                }}
                className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-white/95 text-hearth-ink shadow-md transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                <Flag size={20} aria-hidden="true" />
              </button>
            )}
            {!showDetailId && (
              <button
                data-testid="close-cooks-mode"
                aria-label={t('cook.closeCooksMode', "Close cook's mode", locale)}
                title={t('cook.closeCooksMode', "Close cook's mode", locale)}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose();
                }}
                className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-white/95 text-ink-body shadow-md transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                <X size={20} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="min-w-0 pr-14 md:mt-auto md:min-h-0 md:overflow-y-auto md:pr-0">
          <p className="mb-2 hidden text-xs font-semibold text-white/90 md:block">
            {t('cook.cooksMode', "Cook's mode", locale)}
          </p>
          <h2
            data-testid="cooks-mode-recipe-name"
            className="font-heading break-words text-xl font-bold leading-tight text-white md:rounded-sm md:bg-charcoal/65 md:px-1 md:text-3xl md:drop-shadow-md"
          >
            {initialRecipe.name || t('cook.untitledRecipe', 'Untitled Recipe', locale)}
          </h2>
        </div>
      </div>
      <div
        data-testid="cooks-mode-header-controls"
        className="relative z-20 flex min-h-14 flex-wrap items-center gap-2 bg-cream px-4 py-1 md:mx-8 md:mb-6 md:mt-3 md:shrink-0 md:bg-transparent md:p-0"
      >
        <CookingViewToggle
          cookingViewMode={cookingViewMode}
          isEditing={isEditing}
          isCompleting={isCompleting}
          onChooseCookingView={onChooseCookingView}
        />

        {(amountsPill || supperDishCount > 1 || (stackedLayout && focusedEdit)) && (
          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
            {amountsPill}
            {supperDishCount > 1 && onOpenDishes && (
              <button
                type="button"
                data-testid="cooks-mode-dishes-btn"
                disabled={isEditing || isCompleting}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenDishes();
                }}
                className="relative z-20 inline-flex min-h-[48px] min-w-[48px] max-w-full items-center justify-center gap-2 rounded-full border border-chrome-line bg-white px-3 py-2 text-sm font-semibold text-ink-body shadow-sm hover:bg-cream active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-60"
              >
                <UtensilsCrossed size={16} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 break-words">
                  {tWithVars(
                    'cook.dishesCount',
                    'Dishes · {{count}}',
                    {
                      count: supperDishCount,
                    },
                    locale
                  )}
                </span>
              </button>
            )}
            {stackedLayout && focusedEdit}
          </div>
        )}
      </div>
    </div>
  );
}
