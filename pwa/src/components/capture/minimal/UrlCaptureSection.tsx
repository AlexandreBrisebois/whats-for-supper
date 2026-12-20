import { CaptureHeader } from '../CaptureHeader';
import { CaptureSaveDock } from './CaptureSaveDock';
import {
  AppreciationFieldset,
  CAPTURE_ALERT_CLASS,
  CAPTURE_DUPLICATE_CARD_CLASS,
  CAPTURE_FIELD_INPUT_BASE,
  CAPTURE_VIEW_EXISTING_BTN_CLASS,
} from './AppreciationFieldset';
import type { CaptureRating } from '@/hooks/useCapture';
import { t, tWithVars } from '@/locales';
import type { RecipeDto } from '@/lib/api/generated/models/index';

interface UrlCaptureSectionProps {
  urlInputId: string;
  urlNotesId: string;
  urlInput: string;
  setUrlInput: (value: string) => void;
  urlDuplicate: RecipeDto | null;
  rating: CaptureRating;
  setRating: (value: CaptureRating) => void;
  notes: string;
  setNotes: (value: string) => void;
  isUrlCapturing: boolean;
  isAnySubmitting: boolean;
  urlCaptureError: string | null;
  isPrepareNow: boolean;
  onPrepareNowChange: (checked: boolean) => void;
  onCancel: () => void;
  onSaveUrl: (url: string) => void;
  onViewDuplicate: (id: string | null) => void;
  locale: 'en' | 'fr';
}

export function UrlCaptureSection({
  urlInputId,
  urlNotesId,
  urlInput,
  setUrlInput,
  urlDuplicate,
  rating,
  setRating,
  notes,
  setNotes,
  isUrlCapturing,
  isAnySubmitting,
  urlCaptureError,
  isPrepareNow,
  onPrepareNowChange,
  onCancel,
  onSaveUrl,
  onViewDuplicate,
  locale,
}: UrlCaptureSectionProps) {
  return (
    <div className="flex flex-col gap-8">
      <CaptureHeader
        title={t('capture.pasteRecipeLink', 'Paste recipe link', locale)}
        subtitle={t('capture.fetchOnceSaved', "We'll fetch the details once you save.", locale)}
        headingTestId="capture-url-review-heading"
        onCancel={onCancel}
        cancelDisabled={isAnySubmitting}
      />

      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3 px-2">
          <label htmlFor={urlInputId} className="text-sm font-bold text-ink-body">
            {t('capture.linkUrl', 'Link URL', locale)}
          </label>
          <textarea
            id={urlInputId}
            data-testid="capture-url-input"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder={t('capture.pasteLinkPlaceholder', 'Paste a recipe link here...', locale)}
            className={`${CAPTURE_FIELD_INPUT_BASE} min-h-[100px] resize-y rounded-3xl p-5 font-mono leading-relaxed`}
          />
          {urlDuplicate && (
            <div data-testid="duplicate-recipe-warning" className={CAPTURE_DUPLICATE_CARD_CLASS}>
              <span>
                {tWithVars(
                  'capture.duplicateUrl',
                  'You already have a recipe from this link: {{name}}',
                  { name: urlDuplicate.name || '' },
                  locale
                )}
              </span>
              <button
                type="button"
                data-testid="view-existing-recipe-btn"
                onClick={() => onViewDuplicate(urlDuplicate.id || null)}
                className={CAPTURE_VIEW_EXISTING_BTN_CLASS}
              >
                {t('capture.viewExistingRecipe', 'View existing recipe', locale)}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-6">
          <AppreciationFieldset
            value={rating}
            onChange={setRating}
            disabled={isUrlCapturing}
            locale={locale}
          />

          <div className="flex flex-col gap-3 px-2">
            <label htmlFor={urlNotesId} className="text-sm font-bold text-ink-body">
              {t('capture.notes', 'Notes (Optional)', locale)}
            </label>
            <textarea
              id={urlNotesId}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t('capture.notesPlaceholder', 'Any tweaks for next time?', locale)}
              className={`${CAPTURE_FIELD_INPUT_BASE} min-h-[120px] resize-y rounded-3xl p-5`}
            />
          </div>
        </div>

        <CaptureSaveDock
          primaryTestId="capture-url-save-btn"
          onSave={() => onSaveUrl(urlInput.trim())}
          isPrepareNow={isPrepareNow}
          onPrepareNowChange={onPrepareNowChange}
          isLoading={isUrlCapturing}
          disabled={!urlInput.trim() || isUrlCapturing}
          locale={locale}
        />
      </div>

      {urlCaptureError && (
        <p
          role="alert"
          data-testid="capture-url-error"
          className={`${CAPTURE_ALERT_CLASS} text-center animate-in shake duration-300 motion-reduce:animate-none`}
        >
          {urlCaptureError}
        </p>
      )}
    </div>
  );
}
