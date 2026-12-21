import { Check, Clock, ExternalLink, Flag, Images, Maximize2 } from 'lucide-react';
import { RecipeCardPlaceholder } from '@/components/recipes/RecipeCardPlaceholder';
import { cn } from '@/lib/utils';
import { getVersionedHeroUrl } from '@/store/heroMediaStore';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  RecipeEditorMetadataFields,
  type RecipeEditorMetadataFieldsProps,
} from './RecipeEditorMetadataFields';
import { RecipeHeroEditControls } from './RecipeHeroEditControls';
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
  isUploadingUserHero?: boolean;
  heroRegenerateError?: string | null;
  readyTime: string | null;
  shareError: string | null;
  originalButtonRef: React.RefObject<HTMLButtonElement | null>;
  heroPhotoButtonRef: React.RefObject<HTMLButtonElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  userHeroFileInputRef?: React.RefObject<HTMLInputElement | null>;
  onOpenOriginalPhotos: () => void;
  onOpenHeroPhoto: () => void;
  onOpenIssueReview: () => void;
  onHeroRegenerate: () => void;
  onHeroCameraClick: () => void;
  onUserHeroClick?: () => void;
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onUserHeroFileChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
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
  isUploadingUserHero = false,
  heroRegenerateError = null,
  readyTime,
  shareError,
  originalButtonRef,
  heroPhotoButtonRef,
  fileInputRef,
  userHeroFileInputRef,
  onOpenOriginalPhotos,
  onOpenHeroPhoto,
  onOpenIssueReview,
  onHeroRegenerate,
  onHeroCameraClick,
  onUserHeroClick,
  onFileChange,
  onUserHeroFileChange,
  editorMetadataProps,
}: RecipeDetailHeroAndHeaderProps) {
  const { locale } = useLocale();
  const mealTypesForDisplay = (recipe.mealTypes ?? []).filter(Boolean);
  const heroSrc = getVersionedHeroUrl(recipe.imageUrl, heroRevision);
  const hasUsableHero = recipe.heroSource !== 'none' && Boolean(heroSrc) && failedHero !== heroSrc;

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
        {hasUsableHero ? (
          <img
            src={heroSrc!}
            onError={() => onFailedHero(heroSrc!)}
            alt={recipe.name}
            className="absolute inset-0 w-full h-full object-cover select-none pointer-events-none"
          />
        ) : (
          <RecipeCardPlaceholder iconSize={40} />
        )}
        {!isEditing && hasUsableHero && (
          <button
            type="button"
            ref={heroPhotoButtonRef}
            data-testid="detail-hero-photo-open"
            aria-label={t('recipes.viewPhoto', 'View photo', locale)}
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
              <span>{t('recipes.viewOriginal', 'View Original', locale)}</span>
            </button>
          )}
        {!isEditing && readyTime && (
          <span
            data-testid="recipe-ready-in"
            className="absolute top-4 left-4 inline-flex max-w-[calc(100%-2rem)] items-center gap-1.5 rounded-full bg-cream border border-chrome-line px-3 py-2 text-sm font-semibold text-ink-body shadow-sm"
          >
            <Clock size={14} aria-hidden="true" />
            {tWithVars('common.readyIn', 'Ready in {{time}}', { time: readyTime }, locale)}
          </span>
        )}
        {!isEditing &&
          recipe.importIssue &&
          (() => {
            const ready = recipe.importIssue.status === 'readyToReview';
            const accessibleLabel = ready
              ? t('recipes.importIssueReadyToReviewDescription', 'Recipe ready for review', locale)
              : t('recipes.importIssueReportedDescription', 'Recipe reported', locale);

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
          <RecipeHeroEditControls
            fileInputRef={fileInputRef}
            userHeroFileInputRef={userHeroFileInputRef}
            isHeroRefreshQueued={isHeroRefreshQueued}
            isRequestingHeroRefresh={isRequestingHeroRefresh}
            isUploadingUserHero={isUploadingUserHero}
            onHeroRegenerate={onHeroRegenerate}
            onHeroCameraClick={onHeroCameraClick}
            onUserHeroClick={onUserHeroClick}
            onFileChange={onFileChange}
            onUserHeroFileChange={onUserHeroFileChange}
          />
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
              {t(
                'recipes.heroRefreshQueuedTitle',
                'Hero refresh queued · Updates within 24h',
                locale
              )}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
              {t(
                'recipes.heroRefreshQueuedDetail',
                'Current photo stays visible until the new one is ready.',
                locale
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
                    {t(`recipes.filterMeal${mealType}`, mealType, locale)}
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
