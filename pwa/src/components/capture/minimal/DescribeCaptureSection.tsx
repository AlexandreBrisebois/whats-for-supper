import { CaptureHeader } from '../CaptureHeader';
import { CaptureSaveDock, type CaptureDockAction } from './CaptureSaveDock';
import {
  CAPTURE_ALERT_CLASS,
  CAPTURE_DUPLICATE_CARD_CLASS,
  CAPTURE_FIELD_INPUT_BASE,
  CAPTURE_VIEW_EXISTING_BTN_CLASS,
} from './AppreciationFieldset';
import { t } from '@/locales';
import type { RecipeDto } from '@/lib/api/generated/models/index';

interface DescribeCaptureSectionProps {
  describeNameId: string;
  describeNotesId: string;
  describeName: string;
  setDescribeName: (value: string) => void;
  describeText: string;
  setDescribeText: (value: string) => void;
  describeDuplicate: RecipeDto | null;
  describeError: string | null;
  isDescribing: boolean;
  pendingDescribeAction?: CaptureDockAction | null;
  isAnySubmitting: boolean;
  savedCount?: number;
  isNoRush: boolean;
  showPrepareNowHint: boolean;
  onNoRushChange: (checked: boolean) => void;
  onCancel: () => void;
  onSubmit: (action?: CaptureDockAction) => void;
  onViewDuplicate: (id: string | null) => void;
  locale: 'en' | 'fr';
}

export function DescribeCaptureSection({
  describeNameId,
  describeNotesId,
  describeName,
  setDescribeName,
  describeText,
  setDescribeText,
  describeDuplicate,
  describeError,
  isDescribing,
  pendingDescribeAction = null,
  isAnySubmitting,
  savedCount = 0,
  isNoRush,
  showPrepareNowHint,
  onNoRushChange,
  onCancel,
  onSubmit,
  onViewDuplicate,
  locale,
}: DescribeCaptureSectionProps) {
  return (
    <div className="flex flex-col gap-6">
      <CaptureHeader
        title={t('capture.describeRecipe', 'Describe a recipe', locale)}
        subtitle={t(
          'capture.describeSubtext',
          "Give it a name and we'll draft the full recipe with AI.",
          locale
        )}
        savedCount={savedCount}
        onCancel={onCancel}
        cancelDisabled={isAnySubmitting}
      />

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor={describeNameId} className="text-sm font-bold text-ink-body">
            {t('capture.recipeName', 'Recipe name', locale)}{' '}
            <span className="text-hearth-ink" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id={describeNameId}
            type="text"
            required
            value={describeName}
            onChange={(e) => setDescribeName(e.target.value)}
            placeholder={t('capture.recipeNamePlaceholder', 'e.g. Our family spaghetti', locale)}
            className={`${CAPTURE_FIELD_INPUT_BASE} rounded-2xl px-5 py-4`}
          />
          {describeDuplicate && (
            <div data-testid="duplicate-recipe-warning" className={CAPTURE_DUPLICATE_CARD_CLASS}>
              <span>
                {t(
                  'capture.duplicateName',
                  'A recipe with this name already exists in your library.',
                  locale
                )}
              </span>
              <button
                type="button"
                data-testid="view-existing-recipe-btn"
                onClick={() => onViewDuplicate(describeDuplicate.id || null)}
                className={CAPTURE_VIEW_EXISTING_BTN_CLASS}
              >
                {t('capture.viewExistingRecipe', 'View existing recipe', locale)}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={describeNotesId} className="text-sm font-bold text-ink-body">
            {t('capture.descriptionLabel', 'Description', locale)}{' '}
            <span className="text-ink-muted font-normal">
              {t('capture.optionalSuffix', '(optional)', locale)}
            </span>
          </label>
          <textarea
            id={describeNotesId}
            value={describeText}
            onChange={(e) => setDescribeText(e.target.value)}
            placeholder={t(
              'capture.descriptionPlaceholder',
              'Any details: key ingredients, cooking style, family notes…',
              locale
            )}
            className={`${CAPTURE_FIELD_INPUT_BASE} min-h-[120px] resize-y rounded-2xl px-5 py-4`}
          />
        </div>
      </div>

      {describeError && (
        <p role="alert" className={CAPTURE_ALERT_CLASS}>
          {describeError}
        </p>
      )}

      <CaptureSaveDock
        primaryTestId="capture-synthesize-btn"
        onSave={() => onSubmit('save')}
        onAddAnother={() => onSubmit('addAnother')}
        isNoRush={isNoRush}
        showPrepareNowHint={showPrepareNowHint}
        onNoRushChange={onNoRushChange}
        isLoading={isDescribing}
        loadingAction={pendingDescribeAction}
        loadingText={t('capture.buildingRecipe', 'Building your recipe…', locale)}
        disabled={!describeName.trim() || isDescribing}
        locale={locale}
      />
    </div>
  );
}
