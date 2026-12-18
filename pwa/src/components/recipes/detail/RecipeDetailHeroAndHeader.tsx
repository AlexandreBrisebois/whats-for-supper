import {
  Camera,
  Check,
  Clock,
  ExternalLink,
  Flag,
  Images,
  Maximize2,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import { DemoAiActionGate } from '@/components/demo/DemoAiActionGate';
import { cn } from '@/lib/utils';
import { getVersionedHeroUrl } from '@/store/heroMediaStore';
import { t, tWithVars } from '@/locales';
import {
  RecipeEditorMetadataFields,
  type RecipeEditorMetadataFieldsProps,
} from './RecipeEditorMetadataFields';
import type { Recipe } from '@/lib/api/recipes';

export interface RecipeDetailHeroAndHeaderProps {
  recipe: Recipe;
  isEditing: boolean;
  isScrollableStatusBanner: boolean;
  planningMessage?: string;
  messageTone: 'prepared' | 'status' | 'alert';
  failedHero: string | null;
  onFailedHero: (url: string) => void;
  heroRevision?: string;
  isHeroRefreshQueued?: boolean;
  isRequestingHeroRefresh?: boolean;
  heroRegenerateError?: string | null;
  readyTime: string | null;
  shareError: string | null;
  originalButtonRef: React.RefObject<HTMLButtonElement | null>;
  heroPhotoButtonRef: React.RefObject<HTMLButtonElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenOriginalPhotos: () => void;
  onOpenHeroPhoto: () => void;
  onOpenIssueReview: () => void;
  onHeroRegenerate: () => void;
  onHeroCameraClick: () => void;
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  editorMetadataProps: RecipeEditorMetadataFieldsProps;
}

export function RecipeDetailHeroAndHeader({
  recipe,
  isEditing,
  isScrollableStatusBanner,
  planningMessage,
  messageTone,
  failedHero,
  onFailedHero,
  heroRevision,
  isHeroRefreshQueued = false,
  isRequestingHeroRefresh = false,
  heroRegenerateError = null,
  readyTime,
  shareError,
  originalButtonRef,
  heroPhotoButtonRef,
  fileInputRef,
  onOpenOriginalPhotos,
  onOpenHeroPhoto,
  onOpenIssueReview,
  onHeroRegenerate,
  onHeroCameraClick,
  onFileChange,
  editorMetadataProps,
}: RecipeDetailHeroAndHeaderProps) {
  const mealTypesForDisplay = (recipe.mealTypes ?? []).filter(Boolean);
  const heroSrc = getVersionedHeroUrl(recipe.imageUrl, heroRevision);
  const hasUsableHero = Boolean(heroSrc) && failedHero !== heroSrc;
  const regenerateLabel = isHeroRefreshQueued
    ? t('recipes.heroRefreshQueuedShort', 'Queued')
    : t('recipes.regenerateHeroLabel', 'Regenerate hero image');
  const takeNewPhotoLabel = t('recipes.takeNewPhotoLabel', 'Take a new photo');
  const takePhotoForHeroLabel = t('recipes.takePhotoForHero', 'Take a photo for hero image');

  return (
    <>
      {!isEditing && isScrollableStatusBanner && (
        <p
          role="status"
          data-testid="recipe-planning-status-banner"
          className={cn(
            'mb-4 flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-sm font-medium',
            messageTone === 'prepared'
              ? 'border-garden-line bg-sage-50 text-garden-ink'
              : 'border-chrome-line bg-white text-ink-body'
          )}
        >
          {messageTone === 'prepared' && (
            <Check size={16} strokeWidth={2.5} aria-hidden="true" className="shrink-0" />
          )}
          <span>{planningMessage}</span>
        </p>
      )}
      <div
        data-testid="recipe-detail-hero"
        className={`relative mb-6 overflow-hidden rounded-3xl bg-charcoal/5 ${heroSrc && failedHero !== heroSrc ? 'h-56 md:h-72' : 'h-40'}`}
      >
        {heroSrc && failedHero !== heroSrc ? (
          <img
            src={heroSrc}
            onError={() => onFailedHero(heroSrc)}
            alt={recipe.name}
            className="absolute inset-0 w-full h-full object-cover select-none pointer-events-none"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <UtensilsCrossed size={40} className="text-icon-affordance" />
          </div>
        )}
        {!isEditing && hasUsableHero && (
          <button
            type="button"
            ref={heroPhotoButtonRef}
            data-testid="detail-hero-photo-open"
            aria-label={t('recipes.viewPhoto', 'View photo')}
            onClick={onOpenHeroPhoto}
            className="absolute inset-0 block cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ink-body"
          >
            <span
              aria-hidden="true"
              className="absolute bottom-4 left-4 inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-cream/90 text-ink-body shadow-sm backdrop-blur-md"
            >
              <Maximize2 size={20} />
            </span>
          </button>
        )}
        {!isEditing &&
          (recipe.imageCount > 0 ||
            Boolean(recipe.sourceType === 'url' && recipe.sourceUrl?.trim())) && (
            <button
              type="button"
              ref={originalButtonRef}
              data-testid="action-view-original"
              onClick={() => {
                if (recipe.sourceType === 'url' && recipe.sourceUrl) {
                  window.open(recipe.sourceUrl, '_blank', 'noopener,noreferrer');
                } else {
                  onOpenOriginalPhotos();
                }
              }}
              className="absolute bottom-4 right-4 inline-flex min-h-12 max-w-[calc(100%-2rem)] items-center justify-center gap-2 rounded-full bg-cream/90 border border-chrome-line px-4 py-2 text-sm font-semibold text-ink-body shadow-sm backdrop-blur-md transition-colors hover:bg-cream active:bg-cream focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body focus-visible:ring-2 focus-visible:ring-ink-body focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
            >
              <span data-testid="view-original-icon">
                {recipe.sourceType === 'url' ? <ExternalLink size={18} /> : <Images size={18} />}
              </span>
              <span>{t('recipes.viewOriginal', 'View Original')}</span>
            </button>
          )}
        {!isEditing && readyTime && (
          <span
            data-testid="recipe-ready-in"
            className="absolute top-4 left-4 inline-flex max-w-[calc(100%-2rem)] items-center gap-1.5 rounded-full bg-cream border border-chrome-line px-3 py-2 text-sm font-semibold text-ink-body shadow-sm"
          >
            <Clock size={14} aria-hidden="true" />
            {tWithVars('common.readyIn', 'Ready in {{time}}', { time: readyTime })}
          </span>
        )}
        {!isEditing &&
          recipe.importIssue &&
          (() => {
            const ready = recipe.importIssue.status === 'readyToReview';
            const accessibleLabel = ready
              ? t('recipes.importIssueReadyToReviewDescription', 'Recipe ready for review')
              : t('recipes.importIssueReportedDescription', 'Recipe reported');

            return (
              <button
                type="button"
                data-testid="detail-import-issue-trigger"
                aria-label={accessibleLabel}
                title={accessibleLabel}
                onClick={onOpenIssueReview}
                className={`absolute top-4 right-4 inline-flex h-12 w-12 items-center justify-center rounded-full border shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body ${
                  ready
                    ? 'bg-sage-50 border-garden-line text-garden-ink hover:bg-sage-100'
                    : 'bg-terracotta-50 border-hearth-line text-hearth-ink hover:bg-terracotta-100'
                }`}
              >
                <span
                  data-testid={`recipe-import-issue-status-${recipe.importIssue.status}`}
                  className="inline-flex items-center justify-center"
                >
                  {ready ? (
                    <Check size={20} aria-hidden="true" />
                  ) : (
                    <Flag size={18} aria-hidden="true" />
                  )}
                </span>
              </button>
            );
          })()}
        {isEditing && (
          <DemoAiActionGate className="absolute inset-x-4 bottom-4">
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
              data-testid="hero-action-regenerate"
              aria-label={regenerateLabel}
              title={regenerateLabel}
              aria-disabled={isHeroRefreshQueued || isRequestingHeroRefresh}
              disabled={isHeroRefreshQueued || isRequestingHeroRefresh}
              onClick={onHeroRegenerate}
              className={cn(
                'absolute bottom-4 left-4 inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-full border shadow-xl backdrop-blur-md transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                isHeroRefreshQueued
                  ? 'border-garden-line bg-sage-50/95 px-4 text-sm font-semibold text-garden-ink'
                  : 'border-white/30 bg-white/20 px-3 text-white hover:bg-white/30 active:scale-95 disabled:opacity-70'
              )}
            >
              {isHeroRefreshQueued ? (
                <>
                  <Clock size={18} aria-hidden="true" />
                  <span>{t('recipes.heroRefreshQueuedShort', 'Queued')}</span>
                </>
              ) : (
                <RefreshCw size={24} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              data-testid="hero-action-camera"
              aria-label={takeNewPhotoLabel}
              title={takeNewPhotoLabel}
              onClick={onHeroCameraClick}
              className="absolute bottom-4 right-4 flex h-12 w-12 items-center justify-center rounded-full border border-white/30 bg-white/20 text-white shadow-xl backdrop-blur-md transition-all hover:bg-white/30 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <Camera size={24} aria-hidden="true" />
            </button>
          </DemoAiActionGate>
        )}
      </div>

      {isHeroRefreshQueued && (
        <div
          role="status"
          data-testid="hero-refresh-queued-banner"
          className="mb-5 flex min-w-0 items-start gap-3 rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-garden-ink"
        >
          <Clock size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-snug">
              {t('recipes.heroRefreshQueuedTitle', 'Hero refresh queued · Updates within 24h')}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
              {t(
                'recipes.heroRefreshQueuedDetail',
                'Current photo stays visible until the new one is ready.'
              )}
            </p>
          </div>
        </div>
      )}

      {heroRegenerateError && (
        <p
          role="alert"
          data-testid="hero-refresh-error"
          className="mb-5 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm font-semibold text-hearth-ink"
        >
          {heroRegenerateError}
        </p>
      )}

      <div className="mb-5 flex flex-col gap-3">
        {recipe.importIssue?.reimportFailureMessage && (
          <p
            role="status"
            className="rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm font-bold text-hearth-ink"
          >
            {recipe.importIssue.reimportFailureMessage}
          </p>
        )}
        {shareError && (
          <p
            data-testid="recipe-share-error"
            className="rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm font-medium text-hearth-ink"
          >
            {shareError}
          </p>
        )}
        {isEditing ? (
          <RecipeEditorMetadataFields {...editorMetadataProps} />
        ) : (
          <>
            <h2
              data-testid="recipe-detail-name"
              className="break-words text-3xl font-bold leading-tight text-ink-body md:text-4xl"
            >
              {recipe.name}
            </h2>
            {(recipe.cuisineType || mealTypesForDisplay.length > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                {recipe.cuisineType && (
                  <span
                    data-testid="recipe-detail-cuisine-badge"
                    className="inline-flex items-center gap-1 rounded-full bg-ochre-50 border border-sunlight-line text-sunlight-ink px-3 py-1.5 shadow-sm text-xs font-semibold"
                  >
                    {recipe.cuisineType}
                  </span>
                )}
                {mealTypesForDisplay.map((mealType) => (
                  <span
                    key={mealType}
                    data-testid={`recipe-detail-meal-type-${mealType.toLowerCase()}`}
                    className="rounded-full bg-white border border-garden-line text-garden-ink px-3 py-1 text-xs font-bold uppercase"
                  >
                    {t(`recipes.filterMeal${mealType}`, mealType)}
                  </span>
                ))}
              </div>
            )}
            {recipe.description && (
              <p className="text-sm leading-6 text-ink-muted">{recipe.description}</p>
            )}
          </>
        )}
      </div>
    </>
  );
}
