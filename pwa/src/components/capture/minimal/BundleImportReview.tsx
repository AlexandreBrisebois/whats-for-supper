import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CaptureHeader } from '../CaptureHeader';
import {
  AppreciationFieldset,
  CAPTURE_ALERT_CLASS,
  CAPTURE_DUPLICATE_CARD_CLASS,
  CAPTURE_FIELD_INPUT_BASE,
  CAPTURE_VIEW_EXISTING_BTN_CLASS,
} from './AppreciationFieldset';
import type { CaptureRating } from '@/hooks/useCapture';
import { t, tWithVars } from '@/locales';
import type {
  RecipeDto,
  RecipeShareBundleDto,
  SharedImageDto,
} from '@/lib/api/generated/models/index';

interface BundleImportReviewProps {
  parsedBundle: RecipeShareBundleDto;
  selectedBundleFileName: string | null;
  fileDuplicate: RecipeDto | null;
  bundleStepsExpanded: boolean;
  setBundleStepsExpanded: (updater: (prev: boolean) => boolean) => void;
  bundleRating: CaptureRating;
  setBundleRating: (value: CaptureRating) => void;
  bundleNotesId: string;
  bundleNotes: string;
  setBundleNotes: (value: string) => void;
  bundleImportError: string | null;
  isBundleSubmitting: boolean;
  isAnySubmitting: boolean;
  onCancel: () => void;
  onAcceptBundle: () => void;
  onViewDuplicate: (id: string | null) => void;
  locale: 'en' | 'fr';
}

export function BundleImportReview({
  parsedBundle,
  selectedBundleFileName,
  fileDuplicate,
  bundleStepsExpanded,
  setBundleStepsExpanded,
  bundleRating,
  setBundleRating,
  bundleNotesId,
  bundleNotes,
  setBundleNotes,
  bundleImportError,
  isBundleSubmitting,
  isAnySubmitting,
  onCancel,
  onAcceptBundle,
  onViewDuplicate,
  locale,
}: BundleImportReviewProps) {
  const hero = (parsedBundle.hero as SharedImageDto | null | undefined) ?? null;
  const originalCount = parsedBundle.originals?.length ?? 0;
  const ingredients = parsedBundle.recipe?.ingredients ?? [];
  const instructions = parsedBundle.recipe?.instructions ?? [];
  const hasPreviewContent = ingredients.length > 0 || instructions.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <CaptureHeader
        title={t('capture.importRecipeFile', 'Import recipe file', locale)}
        subtitle={tWithVars(
          'capture.readyToImport',
          '{{name}} is ready to import.',
          {
            name:
              selectedBundleFileName ||
              t('capture.sharedRecipeFileFallback', 'Shared recipe file', locale),
          },
          locale
        )}
        onCancel={onCancel}
        cancelDisabled={isAnySubmitting}
      />

      <div
        data-testid="bundle-preview-card"
        className="overflow-hidden rounded-[2rem] border border-chrome-line bg-white shadow-sm"
      >
        {hero?.base64 && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`data:${hero.mimeType};base64,${hero.base64}`}
            alt={
              parsedBundle.recipe?.name ||
              t('capture.sharedRecipeFileFallback', 'Shared recipe file', locale)
            }
            className="h-52 w-full object-cover"
          />
        )}
        <div className="flex flex-col gap-3 p-5">
          <h2
            data-testid="bundle-preview-name"
            className="font-heading text-xl font-bold text-ink-body"
          >
            {parsedBundle.recipe?.name}
          </h2>
          {parsedBundle.recipe?.sourceUrl && (
            <p data-testid="bundle-preview-source-url" className="text-sm text-ink-muted">
              {parsedBundle.recipe.sourceUrl}
            </p>
          )}
          {parsedBundle.recipe?.sourceName && (
            <p data-testid="bundle-preview-source-name" className="text-sm text-ink-muted">
              {parsedBundle.recipe.sourceName}
            </p>
          )}
          {originalCount > 0 && (
            <p data-testid="bundle-preview-original-count" className="text-sm text-ink-muted">
              {originalCount === 1
                ? t('capture.originalPhotosOne', '1 original photo', locale)
                : tWithVars(
                    'capture.originalPhotosMany',
                    '{{count}} original photos',
                    { count: originalCount },
                    locale
                  )}
            </p>
          )}

          {hasPreviewContent && (
            <div className="mt-1">
              <button
                type="button"
                data-testid="bundle-preview-steps-toggle"
                aria-expanded={bundleStepsExpanded}
                onClick={() => setBundleStepsExpanded((prev) => !prev)}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl px-2 text-sm font-semibold text-garden-ink transition-colors hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className={`transition-transform ${bundleStepsExpanded ? 'rotate-180' : ''}`}
                />
                <span>
                  {bundleStepsExpanded
                    ? t('capture.hidePreview', 'Hide preview', locale)
                    : t('capture.previewSteps', 'Preview steps', locale)}
                </span>
              </button>

              {bundleStepsExpanded && (
                <div className="mt-3 flex flex-col gap-4 border-t border-chrome-line pt-4">
                  {ingredients.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-garden-ink">
                        {t('recipes.ingredients', 'Ingredients', locale)}
                      </h3>
                      <ul className="flex flex-col gap-1.5">
                        {ingredients.map((ingredient, iIdx) => (
                          <li key={iIdx} className="text-sm text-ink-body leading-relaxed">
                            {ingredient}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {instructions.map((section, sIdx) => (
                    <div key={sIdx} className="flex flex-col gap-2">
                      {section.name && (
                        <h3
                          data-testid="bundle-preview-section-title"
                          className="text-xs font-bold uppercase tracking-[0.06em] text-garden-ink"
                        >
                          {section.name}
                        </h3>
                      )}
                      <ol className="flex flex-col gap-2.5">
                        {section.itemListElement?.map((step, tIdx) => (
                          <li
                            key={tIdx}
                            className="flex items-start gap-2.5 text-sm text-ink-body leading-relaxed"
                          >
                            <span
                              aria-hidden="true"
                              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-garden-line bg-sage-50 text-xs font-bold text-garden-ink"
                            >
                              {tIdx + 1}
                            </span>
                            <span data-testid="bundle-preview-step-text">{step.text}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {fileDuplicate && (
        <div data-testid="duplicate-recipe-warning" className={CAPTURE_DUPLICATE_CARD_CLASS}>
          <span>
            {t('capture.duplicateExists', 'This recipe already exists in your library.', locale)}
          </span>
          <button
            type="button"
            data-testid="view-existing-recipe-btn"
            onClick={() => onViewDuplicate(fileDuplicate.id || null)}
            className={CAPTURE_VIEW_EXISTING_BTN_CLASS}
          >
            {t('capture.viewExistingRecipe', 'View existing recipe', locale)}
          </button>
        </div>
      )}

      <AppreciationFieldset
        value={bundleRating}
        onChange={setBundleRating}
        disabled={isBundleSubmitting}
        testIdPrefix="bundle-rating"
        locale={locale}
      />

      <div className="flex flex-col gap-3 px-2">
        <label htmlFor={bundleNotesId} className="text-sm font-bold text-ink-body">
          {t('capture.notes', 'Notes (Optional)', locale)}
        </label>
        <textarea
          id={bundleNotesId}
          data-testid="bundle-notes-input"
          value={bundleNotes}
          disabled={isBundleSubmitting}
          onChange={(e) => setBundleNotes(e.target.value)}
          placeholder={t('capture.notesPlaceholder', 'Any tweaks for next time?', locale)}
          className={`${CAPTURE_FIELD_INPUT_BASE} min-h-[120px] resize-y rounded-3xl p-5`}
        />
      </div>

      {bundleImportError && (
        <p role="alert" data-testid="bundle-import-error" className={CAPTURE_ALERT_CLASS}>
          {bundleImportError}
        </p>
      )}

      <Button
        variant="primary"
        fullWidth
        size="lg"
        data-testid="accept-bundle-btn"
        onClick={onAcceptBundle}
        disabled={isBundleSubmitting}
        isLoading={isBundleSubmitting}
        className="rounded-[2rem] py-6 text-lg font-bold"
      >
        {t('capture.importRecipeBtn', 'Import recipe', locale)}
      </Button>
    </div>
  );
}
