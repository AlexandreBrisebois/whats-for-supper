import { CaptureHeader } from '../CaptureHeader';
import { CaptureSaveDock, type CaptureDockAction } from './CaptureSaveDock';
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
  pendingUrlAction?: CaptureDockAction | null;
  isAnySubmitting: boolean;
  urlCaptureError: string | null;
  savedCount?: number;
  isNoRush: boolean;
  showPrepareNowHint: boolean;
  onNoRushChange: (checked: boolean) => void;
  onCancel: () => void;
  onSaveUrl: (url: string, action?: CaptureDockAction) => void;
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
  pendingUrlAction = null,
  isAnySubmitting,
  urlCaptureError,
  savedCount = 0,
  isNoRush,
  showPrepareNowHint,
  onNoRushChange,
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
        savedCount={savedCount}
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
          onSave={() => onSaveUrl(urlInput.trim(), 'save')}
          onAddAnother={() => onSaveUrl(urlInput.trim(), 'addAnother')}
          isNoRush={isNoRush}
          showPrepareNowHint={showPrepareNowHint}
          onNoRushChange={onNoRushChange}
          isLoading={isUrlCapturing}
          loadingAction={pendingUrlAction}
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
