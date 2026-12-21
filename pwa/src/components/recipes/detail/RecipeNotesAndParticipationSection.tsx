import { Calendar, Check, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RecipeRatingControl } from '../RecipeRatingControl';
import { DiscoveryToggleCard } from '../DiscoveryToggleCard';
import { editRecipeNotes, retryRecipeNotes } from '@/store/recipeNotesStore';
import { getLocale, t } from '@/locales';
import type { Locale } from '@/lib/i18n';
import { useLocale } from '@/components/common/LocaleProvider';

function formatCookedDate(
  value: string | null | undefined,
  locale?: Locale
): {
  isoDate: string;
  label: string;
} | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const isoDate = parsed.toISOString().slice(0, 10);
  const intlLocale = (locale ?? getLocale()) === 'fr' ? 'fr-CA' : 'en-CA';
  const label = new Intl.DateTimeFormat(intlLocale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parsed);
  return { isoDate, label };
}

export interface RecipeNotesAndParticipationSectionProps {
  recipeId: string;
  isEditing: boolean;
  rating: number;
  onRatingChange: (next: number) => void;
  notes: string;
  notesStatus?: string;
  notesSaved: boolean;
  isDiscoverable: boolean;
  inCooldown?: boolean;
  lastCookedDate?: string | null;
  isUpdatingDiscovery: boolean;
  onToggleDiscovery: () => Promise<void>;
  editError: string | null;
}

export function RecipeNotesAndParticipationSection({
  recipeId,
  isEditing,
  rating,
  onRatingChange,
  notes,
  notesStatus,
  notesSaved,
  isDiscoverable,
  inCooldown = false,
  lastCookedDate = null,
  isUpdatingDiscovery,
  onToggleDiscovery,
  editError,
}: RecipeNotesAndParticipationSectionProps) {
  const { locale } = useLocale();
  const formattedCookedDate = formatCookedDate(lastCookedDate, locale);
  const effectiveInCooldown = inCooldown && !isDiscoverable;
  return (
    <>
      <section className="mt-8" aria-labelledby="recipe-rating-heading">
        <h3 id="recipe-rating-heading" className="mb-3 text-xl font-semibold text-ink-body">
          {t('recipes.rating', 'Rating', locale)}
        </h3>
        <RecipeRatingControl
          value={rating}
          onChange={onRatingChange}
          disabled={isEditing}
          testIdPrefix="recipe-rating"
          selectorTestId="recipe-rating-selector"
          allowClear={false}
        />
      </section>
      <section
        tabIndex={-1}
        role="region"
        aria-label={t('recipes.familyNotes', 'Family notes', locale)}
        data-testid="recipe-family-notes"
        className="mt-8 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-garden-ink"
      >
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label htmlFor="recipe-notes-input" className="text-xl font-semibold text-ink-body">
              {t('recipes.notes', 'Notes', locale)}
            </label>
            {(notesStatus === 'pending' || notesStatus === 'saving') && (
              <span role="status" className="text-xs text-ink-muted">
                {t('recipes.notesSaving', 'Saving…', locale)}
              </span>
            )}
            {notesSaved && (
              <span
                data-testid="recipe-notes-saved"
                role="status"
                className="flex items-center gap-1 text-sm font-medium text-garden-ink"
              >
                <Check size={11} strokeWidth={3} />
                {t('recipes.notesSaved', 'Saved', locale)}
              </span>
            )}
          </div>
          <textarea
            id="recipe-notes-input"
            data-testid="recipe-notes-input"
            aria-describedby={notesStatus === 'error' ? 'recipe-notes-error' : undefined}
            value={notes}
            onChange={(event) => {
              editRecipeNotes(recipeId, event.target.value);
            }}
            className="min-h-28 w-full rounded-[1.5rem] border border-chrome-line bg-white/90 px-4 py-3 text-sm text-ink-body shadow-sm outline-none transition focus:border-hearth-line focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hearth-fill"
          />
          {notesStatus === 'error' && (
            <div
              id="recipe-notes-error"
              role="alert"
              className="mt-2 flex flex-wrap items-center gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-3 text-sm text-ink-body"
            >
              <span className="min-w-0 flex-1">
                {t(
                  'recipes.notesError',
                  'Notes could not be saved. Your draft is retained.',
                  locale
                )}
              </span>
              <Button
                type="button"
                variant="primary"
                size="md"
                data-testid="recipe-notes-retry"
                onClick={() => void retryRecipeNotes(recipeId)}
              >
                {t('recipes.notesRetry', 'Retry save', locale)}
              </Button>
            </div>
          )}
        </div>
      </section>
      <div className="mt-8 space-y-3">
        {!isEditing && (
          <>
            <div
              data-testid="recipe-cook-status"
              className={`rounded-[1.5rem] border px-[16px] py-[12px] text-ink-body ${
                effectiveInCooldown
                  ? 'border-sunlight-line bg-ochre-50'
                  : 'border-chrome-line bg-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Calendar
                    size={16}
                    className="shrink-0 text-icon-affordance"
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-ink-muted">
                    {t('recipes.lastCookedLabel', 'Last cooked', locale)}
                  </span>
                  {formattedCookedDate ? (
                    <time
                      dateTime={formattedCookedDate.isoDate}
                      className="text-sm font-bold text-ink-body"
                    >
                      {formattedCookedDate.label}
                    </time>
                  ) : effectiveInCooldown ? (
                    <span className="text-sm font-bold text-ink-body">
                      {t('recipes.recentlyCooked', 'Recently cooked', locale)}
                    </span>
                  ) : (
                    <span className="text-sm font-semibold text-ink-muted">
                      {t('recipes.neverCooked', 'Never cooked yet', locale)}
                    </span>
                  )}
                </div>
                {effectiveInCooldown && (
                  <span
                    data-testid="recipe-cooldown-badge"
                    className="inline-flex items-center gap-1.5 rounded-full border border-sunlight-line bg-ochre-100 px-3 py-1 text-xs font-bold text-sunlight-ink"
                  >
                    <Clock size={14} aria-hidden="true" />
                    {t('recipes.inCooldown', 'In cooldown', locale)}
                  </span>
                )}
              </div>
              {effectiveInCooldown && (
                <p className="mt-1.5 text-xs font-medium text-sunlight-ink">
                  {t(
                    'recipes.cooldownHint',
                    'Resting from Discovery voting · still searchable',
                    locale
                  )}
                </p>
              )}
            </div>
            <DiscoveryToggleCard
              compactReading
              descriptionClassName="text-ink-muted"
              isDiscoverable={isDiscoverable}
              onToggle={onToggleDiscovery}
              isLoading={isUpdatingDiscovery}
            />
          </>
        )}
      </div>

      {editError && (
        <p
          role="alert"
          className="mb-4 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm font-bold text-ink-body"
        >
          {editError}
        </p>
      )}
    </>
  );
}
