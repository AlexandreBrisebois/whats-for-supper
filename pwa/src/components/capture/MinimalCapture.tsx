'use client';

import { Globe, Image as ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RecipeDetailSheet } from '@/components/recipes/RecipeDetailSheet';
import { t } from '@/locales';
import {
  useMinimalCaptureController,
  type MinimalCaptureProps,
} from './minimal/useMinimalCaptureController';
import { BundleImportReview } from './minimal/BundleImportReview';
import { PhotoCaptureSection } from './minimal/PhotoCaptureSection';
import { UrlCaptureSection } from './minimal/UrlCaptureSection';
import { DescribeCaptureSection } from './minimal/DescribeCaptureSection';

export default function MinimalCapture(props: MinimalCaptureProps) {
  const preparedOnly = props.preparedOnly ?? false;
  const ctrl = useMinimalCaptureController(props);
  const { locale, ids, refs } = ctrl;

  if (ctrl.parsedBundle) {
    return (
      <>
        <BundleImportReview
          parsedBundle={ctrl.parsedBundle}
          selectedBundleFileName={ctrl.selectedBundleFileName}
          fileDuplicate={ctrl.fileDuplicate}
          bundleStepsExpanded={ctrl.bundleStepsExpanded}
          setBundleStepsExpanded={ctrl.setBundleStepsExpanded}
          bundleRating={ctrl.bundleRating}
          setBundleRating={ctrl.setBundleRating}
          bundleNotesId={ids.bundleNotesId}
          bundleNotes={ctrl.bundleNotes}
          setBundleNotes={ctrl.setBundleNotes}
          bundleImportError={ctrl.bundleImportError}
          isBundleSubmitting={ctrl.isBundleSubmitting}
          isAnySubmitting={ctrl.isAnySubmitting}
          onCancel={ctrl.handleCancelCapture}
          onAcceptBundle={ctrl.handleAcceptBundle}
          onViewDuplicate={ctrl.setDuplicateRecipeId}
          locale={locale}
        />
        {ctrl.duplicateRecipeId && (
          <RecipeDetailSheet
            recipeId={ctrl.duplicateRecipeId}
            plannerDayLabel={null}
            onClose={() => ctrl.setDuplicateRecipeId(null)}
            onUseForDay={async () => {}}
          />
        )}
      </>
    );
  }

  const hasPhotos = !preparedOnly && ctrl.images.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {!preparedOnly && ctrl.isUrlCapturing && (
        <div className="glass-overlay fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 animate-in fade-in duration-300 motion-reduce:animate-none">
          <div className="relative">
            <div className="absolute inset-0 animate-ping motion-reduce:animate-none rounded-full bg-hearth-fill/20" />
            <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-hearth-fill text-cream-100 shadow-xl">
              <Globe
                size={32}
                className="animate-pulse motion-reduce:animate-none"
                aria-hidden="true"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1 text-center px-6">
            <h3 className="font-heading text-xl font-bold text-ink-body">
              {t('capture.capturingLink', 'Capturing link...', locale)}
            </h3>
            <p className="text-sm text-ink-muted">
              {t('capture.fetchingRecipeHint', 'One moment while we fetch the recipe.', locale)}
            </p>
          </div>
        </div>
      )}

      {!preparedOnly && ctrl.showPhotoUploadOverlay && (
        <div
          data-testid="capture-photo-upload-overlay"
          className="glass-overlay fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 animate-in fade-in duration-300 motion-reduce:animate-none"
        >
          <div className="relative">
            <div className="absolute inset-0 animate-ping motion-reduce:animate-none rounded-full bg-hearth-fill/20" />
            <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-hearth-fill text-cream-100 shadow-xl">
              <ImageIcon
                size={32}
                className="animate-pulse motion-reduce:animate-none"
                aria-hidden="true"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1 px-6 text-center">
            <h3 className="font-heading text-xl font-bold text-ink-body">
              {t('capture.savingPhotosOverlay', 'Saving your photos…', locale)}
            </h3>
            <p data-testid="capture-upload-keep-open" className="text-sm text-ink-muted">
              {t(
                'capture.takeYouHomePhotos',
                'We’ll take you home as soon as they’re saved.',
                locale
              )}
            </p>
          </div>
        </div>
      )}

      {(preparedOnly || (!ctrl.showDescribe && !ctrl.showUrlReview)) && (
        <PhotoCaptureSection
          preparedOnly={preparedOnly}
          isGoto={ctrl.isGoto}
          pdfSelection={ctrl.pdfSelection}
          isAnySubmitting={ctrl.isAnySubmitting}
          isDragging={ctrl.isDragging}
          images={ctrl.images}
          photoEntries={ctrl.photoEntries}
          photoUrlMap={ctrl.photoUrlMap}
          selectedDishPhotoIndex={ctrl.selectedDishPhotoIndex}
          setSelectedDishPhotoIndex={ctrl.setSelectedDishPhotoIndex}
          removeImage={ctrl.removeImage}
          rating={ctrl.rating}
          setRating={ctrl.setRating}
          photoNotesId={ids.photoNotesId}
          notes={ctrl.notes}
          setNotes={ctrl.setNotes}
          error={ctrl.error}
          bundleImportError={ctrl.bundleImportError}
          fileInputRef={refs.fileInputRef}
          galleryInputRef={refs.galleryInputRef}
          recipeFileInputRef={refs.recipeFileInputRef}
          onCancel={ctrl.handleCancelCapture}
          onDragOver={ctrl.handleDragOver}
          onDragLeave={ctrl.handleDragLeave}
          onDrop={ctrl.handleDrop}
          onCapture={ctrl.handleCapture}
          onGallery={ctrl.handleGallery}
          onFileChange={ctrl.handleFileChange}
          onRecipeFileImport={ctrl.handleRecipeFileImport}
          onRecipeBundleFileChange={ctrl.handleRecipeBundleFileChange}
          onOpenUrlReview={() => {
            ctrl.setShowUrlReview(true);
            ctrl.setUrlInput('');
            ctrl.setBundleImportError(null);
          }}
          onOpenDescribe={() => {
            ctrl.setShowDescribe(true);
            ctrl.setBundleImportError(null);
          }}
          locale={locale}
        />
      )}

      {!preparedOnly && ctrl.showUrlReview && (
        <UrlCaptureSection
          urlInputId={ids.urlInputId}
          urlNotesId={ids.urlNotesId}
          urlInput={ctrl.urlInput}
          setUrlInput={ctrl.setUrlInput}
          urlDuplicate={ctrl.urlDuplicate}
          rating={ctrl.rating}
          setRating={ctrl.setRating}
          notes={ctrl.notes}
          setNotes={ctrl.setNotes}
          isUrlCapturing={ctrl.isUrlCapturing}
          isAnySubmitting={ctrl.isAnySubmitting}
          urlCaptureError={ctrl.urlCaptureError}
          onCancel={ctrl.handleCancelCapture}
          onSaveUrl={ctrl.handleUrlCapture}
          onViewDuplicate={ctrl.setDuplicateRecipeId}
          locale={locale}
        />
      )}

      {!preparedOnly && ctrl.showDescribe && (
        <DescribeCaptureSection
          describeNameId={ids.describeNameId}
          describeNotesId={ids.describeNotesId}
          describeName={ctrl.describeName}
          setDescribeName={ctrl.setDescribeName}
          describeText={ctrl.describeText}
          setDescribeText={ctrl.setDescribeText}
          describeDuplicate={ctrl.describeDuplicate}
          describeError={ctrl.describeError}
          isDescribing={ctrl.isDescribing}
          isAnySubmitting={ctrl.isAnySubmitting}
          onCancel={ctrl.handleCancelCapture}
          onSubmit={ctrl.handleDescribeSubmit}
          onViewDuplicate={ctrl.setDuplicateRecipeId}
          locale={locale}
        />
      )}

      {hasPhotos && !ctrl.showDescribe && !ctrl.showUrlReview && (
        <div
          data-testid="capture-save-dock"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-chrome-line bg-cream px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] animate-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none"
        >
          <div className="mx-auto w-full max-w-md">
            <Button
              variant="primary"
              fullWidth
              size="lg"
              data-testid="capture-save-btn"
              isLoading={ctrl.isSubmitting || ctrl.isPhotoSubmitPending}
              loadingText={t('capture.uploadingPhotos', 'Uploading Photos...', locale)}
              onClick={ctrl.handleSave}
              disabled={ctrl.isSubmitting || ctrl.isPhotoSubmitPending}
              className="rounded-[2rem] py-5 text-lg font-bold"
            >
              {t('capture.saveRecipe', 'Save Recipe', locale)}
            </Button>
          </div>
        </div>
      )}

      {ctrl.duplicateRecipeId && (
        <RecipeDetailSheet
          recipeId={ctrl.duplicateRecipeId}
          plannerDayLabel={null}
          onClose={() => ctrl.setDuplicateRecipeId(null)}
          onUseForDay={async () => {}}
        />
      )}
    </div>
  );
}
