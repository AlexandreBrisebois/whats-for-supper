import { Camera, Image as ImageIcon, X, Star, PenLine, Globe, ArrowLeft, Plus } from 'lucide-react';
import { CaptureHeader } from '../CaptureHeader';
import {
  AppreciationFieldset,
  CAPTURE_ALERT_CLASS,
  CAPTURE_FIELD_INPUT_BASE,
  CAPTURE_SECONDARY_ACTION_BTN_CLASS,
} from './AppreciationFieldset';
import type { CaptureRating } from '@/hooks/useCapture';
import { t, tWithVars } from '@/locales';

interface PhotoCaptureSectionProps {
  preparedOnly: boolean;
  isGoto: boolean;
  pdfSelection: unknown;
  isAnySubmitting: boolean;
  isDragging: boolean;
  images: File[];
  photoEntries: Array<{ file: File; key: string }>;
  photoUrlMap: Record<string, string>;
  selectedDishPhotoIndex: number | null;
  setSelectedDishPhotoIndex: (idx: number) => void;
  removeImage: (idx: number) => void;
  rating: CaptureRating;
  setRating: (value: CaptureRating) => void;
  photoNotesId: string;
  notes: string;
  setNotes: (value: string) => void;
  error: string | null;
  bundleImportError: string | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  galleryInputRef: React.RefObject<HTMLInputElement | null>;
  recipeFileInputRef: React.RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onCapture: () => void;
  onGallery: () => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRecipeFileImport: () => void;
  onRecipeBundleFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenUrlReview: () => void;
  onOpenDescribe: () => void;
  locale: 'en' | 'fr';
}

export function PhotoCaptureSection({
  preparedOnly,
  isGoto,
  pdfSelection,
  isAnySubmitting,
  isDragging,
  images,
  photoEntries,
  photoUrlMap,
  selectedDishPhotoIndex,
  setSelectedDishPhotoIndex,
  removeImage,
  rating,
  setRating,
  photoNotesId,
  notes,
  setNotes,
  error,
  bundleImportError,
  fileInputRef,
  galleryInputRef,
  recipeFileInputRef,
  onCancel,
  onDragOver,
  onDragLeave,
  onDrop,
  onCapture,
  onGallery,
  onFileChange,
  onRecipeFileImport,
  onRecipeBundleFileChange,
  onOpenUrlReview,
  onOpenDescribe,
  locale,
}: PhotoCaptureSectionProps) {
  const hasPhotos = !preparedOnly && images.length > 0;

  return (
    <div className={hasPhotos ? 'flex flex-col gap-6' : 'flex flex-col gap-8'}>
      {(preparedOnly || !pdfSelection) && (
        <CaptureHeader
          title={t('capture.addRecipe', 'Add a recipe', locale)}
          onCancel={onCancel}
          cancelDisabled={isAnySubmitting}
        />
      )}

      {!preparedOnly && (
        <div
          data-testid="capture-area"
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={`flex flex-col items-center text-center transition-all duration-300 motion-reduce:transition-none border-2 border-dashed ${
            hasPhotos ? 'gap-3 rounded-[2.5rem] p-6' : 'gap-6 rounded-[3rem] p-12'
          } ${
            isDragging
              ? 'bg-terracotta-50 border-hearth-fill scale-[1.02] motion-reduce:scale-100 shadow-xl'
              : 'bg-terracotta-50/40 border-hearth-line hover:bg-terracotta-50/70'
          }`}
        >
          <button
            type="button"
            data-testid="capture-take-photo-btn"
            onClick={onCapture}
            aria-label={
              hasPhotos
                ? t('capture.takeAnotherPhoto', 'Take another photo', locale)
                : t('capture.takePhoto', 'Take a photo', locale)
            }
            className={`flex items-center justify-center rounded-full bg-hearth-fill hover:bg-hearth-fill-hover active:bg-hearth-fill-active text-cream-100 shadow-xl ring-4 ring-white active:scale-95 motion-reduce:active:scale-100 transition-transform focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body ${
              hasPhotos ? 'h-20 w-20' : 'h-28 w-28'
            }`}
          >
            <Camera size={hasPhotos ? 30 : 40} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="capture-pick-gallery-btn"
            onClick={onGallery}
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-hearth-ink transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <ImageIcon size={16} aria-hidden="true" />
            {hasPhotos
              ? t('capture.addFromGallery', 'Add from Gallery', locale)
              : t('capture.pickFromGallery', 'Pick from Gallery', locale)}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            aria-label={t('capture.takePhoto', 'Take a photo', locale)}
            title={t('capture.takePhoto', 'Take a photo', locale)}
            onChange={onFileChange}
          />
          <input
            ref={galleryInputRef}
            data-testid="capture-gallery-input"
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            aria-label={t('capture.choosePhotosTitle', 'Choose photos from your library', locale)}
            title={t('capture.choosePhotosTitle', 'Choose photos from your library', locale)}
            onChange={onFileChange}
          />
        </div>
      )}

      {(preparedOnly || images.length === 0) && (
        <div className="flex flex-col gap-3 rounded-[2rem] border border-chrome-line bg-white p-5 shadow-sm">
          {!preparedOnly && (
            <>
              <button
                type="button"
                data-testid="capture-secondary-action-link"
                onClick={onOpenUrlReview}
                className={CAPTURE_SECONDARY_ACTION_BTN_CLASS}
              >
                <Globe size={16} aria-hidden="true" />
                {t('capture.pasteRecipeLink', 'Paste recipe link', locale)}
              </button>

              <button
                type="button"
                data-testid="capture-secondary-action-describe"
                onClick={onOpenDescribe}
                className={CAPTURE_SECONDARY_ACTION_BTN_CLASS}
              >
                <PenLine size={16} aria-hidden="true" />
                {t('capture.describeRecipe', 'Describe a recipe', locale)}
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="capture-secondary-action-import"
            onClick={onRecipeFileImport}
            className={CAPTURE_SECONDARY_ACTION_BTN_CLASS}
          >
            <ArrowLeft size={16} className="rotate-180" aria-hidden="true" />
            <span data-testid="import-recipe-file-btn">
              {preparedOnly
                ? t('demoContext.importPrepared', 'Import a shared recipe (.txt)', locale)
                : t('capture.importRecipeFile', 'Import recipe file', locale)}
            </span>
          </button>
          <input
            ref={recipeFileInputRef}
            data-testid={preparedOnly ? 'import-prepared-file-input' : 'import-recipe-file-input'}
            type="file"
            accept={
              preparedOnly
                ? '.txt,.recipe,.json,text/plain,application/json'
                : isGoto
                  ? '.txt,text/plain'
                  : '.txt,text/plain,.pdf,application/pdf'
            }
            aria-label={
              preparedOnly
                ? t('demoContext.importPrepared', 'Import a shared recipe (.txt)', locale)
                : t('capture.importRecipeFile', 'Import recipe file', locale)
            }
            title={
              preparedOnly
                ? t('demoContext.importPrepared', 'Import a shared recipe (.txt)', locale)
                : t('capture.importRecipeFile', 'Import recipe file', locale)
            }
            className="hidden"
            onChange={onRecipeBundleFileChange}
          />
          {bundleImportError && (
            <p role="alert" data-testid="bundle-import-error" className={CAPTURE_ALERT_CLASS}>
              {bundleImportError}
            </p>
          )}
        </div>
      )}

      {hasPhotos && (
        <div className="flex flex-col gap-6 pb-28 animate-in slide-in-from-bottom-4 duration-500 motion-reduce:animate-none">
          <div className="flex items-center justify-between px-2">
            <h3
              data-testid="capture-photos-count"
              className="font-heading text-lg font-bold text-ink-body"
            >
              {tWithVars(
                'capture.photosCount',
                `Photos (${images.length})`,
                { count: images.length },
                locale
              )}
            </h3>
            <button
              type="button"
              onClick={() => images.forEach(() => removeImage(0))}
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl px-4 text-xs font-semibold text-hearth-ink hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              {t('capture.clearAll', 'Clear All', locale)}
            </button>
          </div>

          <div className="flex flex-wrap gap-4">
            {photoEntries.map(({ key }, idx) => {
              const photoUrl = photoUrlMap[key];
              return (
                <div key={key} className="group relative h-28 w-28 flex-shrink-0">
                  <button
                    type="button"
                    data-testid={`capture-photo-thumb-${idx}`}
                    aria-pressed={idx === selectedDishPhotoIndex}
                    aria-label={tWithVars(
                      'capture.selectMainDishPhoto',
                      'Select photo {{number}} as main dish photo',
                      { number: idx + 1 },
                      locale
                    )}
                    onClick={() => setSelectedDishPhotoIndex(idx)}
                    className={`relative h-full w-full overflow-hidden rounded-2xl shadow-sm ring-2 transition-all active:scale-95 motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${idx === selectedDishPhotoIndex ? 'ring-hearth-fill scale-105 motion-reduce:scale-100 z-10 shadow-lg' : 'ring-chrome-line'}`}
                  >
                    {photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={photoUrl}
                        alt={tWithVars(
                          'capture.capturePreviewAlt',
                          'Capture preview {{number}}',
                          { number: idx + 1 },
                          locale
                        )}
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                    <div
                      className={`absolute left-1 top-1 flex h-7 w-7 items-center justify-center rounded-full transition-all ${idx === selectedDishPhotoIndex ? 'bg-hearth-fill text-cream-100 shadow-lg scale-110 motion-reduce:scale-100 opacity-100' : 'opacity-0 bg-white/80 text-ink-body'}`}
                    >
                      <Star
                        size={16}
                        aria-hidden="true"
                        fill={idx === selectedDishPhotoIndex ? 'currentColor' : 'none'}
                        strokeWidth={idx === selectedDishPhotoIndex ? 0 : 2}
                      />
                    </div>
                    {idx === selectedDishPhotoIndex && (
                      <div className="absolute bottom-0 left-0 right-0 bg-hearth-fill py-1 text-center">
                        <span className="text-xs font-semibold text-cream-100">
                          {t('capture.mainDish', 'Main Dish', locale)}
                        </span>
                      </div>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeImage(idx)}
                    aria-label={tWithVars(
                      'capture.removePhotoAt',
                      'Remove photo {{number}}',
                      { number: idx + 1 },
                      locale
                    )}
                    title={t('capture.removePhoto', 'Remove photo', locale)}
                    className="absolute -right-1 -top-1 z-20 flex h-12 w-12 items-center justify-center rounded-full transition-opacity opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-body text-cream-100 shadow-sm">
                      <X size={14} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              data-testid="capture-add-photo-tile"
              onClick={onCapture}
              aria-label={t('capture.takeAnotherPhoto', 'Take another photo', locale)}
              className="flex h-28 w-28 flex-shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-hearth-line bg-terracotta-50/40 px-2 text-center text-hearth-ink transition-all hover:bg-terracotta-50/80 active:scale-95 motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <Plus size={24} strokeWidth={2.25} aria-hidden="true" />
              <span className="text-xs font-semibold leading-tight">
                {t('capture.addPhoto', 'Add photo', locale)}
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-6 mt-2">
            <AppreciationFieldset value={rating} onChange={setRating} locale={locale} />

            <div className="flex flex-col gap-3 px-2">
              <label htmlFor={photoNotesId} className="text-sm font-bold text-ink-body">
                {t('capture.notes', 'Notes (Optional)', locale)}
              </label>
              <textarea
                id={photoNotesId}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('capture.notesPlaceholder', 'Any tweaks for next time?', locale)}
                className={`${CAPTURE_FIELD_INPUT_BASE} min-h-[120px] resize-y rounded-3xl p-5`}
              />
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className={`${CAPTURE_ALERT_CLASS} text-center animate-in shake duration-300 motion-reduce:animate-none`}
            >
              {error}
            </p>
          )}
        </div>
      )}

      {!hasPhotos && error && (
        <p
          role="alert"
          className={`${CAPTURE_ALERT_CLASS} text-center animate-in shake duration-300 motion-reduce:animate-none`}
        >
          {error}
        </p>
      )}
    </div>
  );
}
