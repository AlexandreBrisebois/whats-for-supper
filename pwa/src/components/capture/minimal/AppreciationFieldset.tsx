import { t } from '@/locales';
import { RecipeRatingControl } from '@/components/recipes/RecipeRatingControl';
import type { CaptureRating } from '@/hooks/useCapture';

export const CAPTURE_FIELD_INPUT_BASE =
  'w-full border border-icon-affordance bg-white text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body focus:ring-2 focus:ring-hearth-fill/20 transition-all';

export const CAPTURE_DUPLICATE_CARD_CLASS =
  'w-full rounded-2xl border border-sunlight-line bg-ochre-50 px-4 py-3 text-sm text-sunlight-ink flex flex-col gap-2 items-center';

export const CAPTURE_VIEW_EXISTING_BTN_CLASS =
  'inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl px-4 text-sm font-semibold text-sunlight-ink underline underline-offset-4 hover:bg-ochre-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body';

export const CAPTURE_ALERT_CLASS =
  'rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm font-medium text-hearth-ink';

export const CAPTURE_SECONDARY_ACTION_BTN_CLASS =
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-3 text-sm font-semibold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body';

interface AppreciationFieldsetProps {
  value: CaptureRating;
  onChange: (value: CaptureRating) => void;
  disabled?: boolean;
  testIdPrefix?: string;
  locale: 'en' | 'fr';
}

export function AppreciationFieldset({
  value,
  onChange,
  disabled = false,
  testIdPrefix = 'capture-rating',
  locale,
}: AppreciationFieldsetProps) {
  return (
    <fieldset className="flex flex-col gap-3 px-2">
      <legend className="mb-3 text-sm font-bold text-ink-body">
        {t('recipes.rating', 'Rating', locale)}
      </legend>
      <RecipeRatingControl
        value={value}
        onChange={onChange}
        disabled={disabled}
        testIdPrefix={testIdPrefix}
      />
    </fieldset>
  );
}
