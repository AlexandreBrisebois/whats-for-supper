'use client';

import { useState } from 'react';
import { Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { useDemoMode } from '@/components/demo/DemoModeProvider';
import type { Recipe } from '@/lib/api/recipes';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export interface RecipeAiUpgradeActionsProps {
  recipe: Recipe;
  isAiFilling: boolean;
  aiFillFeedback: 'queued' | 'error' | null;
  onFillMissing: () => Promise<void>;
  onRereadOriginal: () => Promise<void>;
}

function isRecipeFullyProcessedAndIndexed(recipe: Recipe): boolean {
  if (!recipe.isReady || recipe.indexStatus !== 'ready' || recipe.embeddingStatus !== 'ready') {
    return false;
  }

  const hasIngredients =
    (recipe.ingredientLines?.length ?? 0) > 0 || (recipe.ingredients?.length ?? 0) > 0;
  const hasInstructions =
    (recipe.instructionSections?.some((section) => (section.steps?.length ?? 0) > 0) ?? false) ||
    (Array.isArray(recipe.recipeInstructions) && recipe.recipeInstructions.length > 0);

  return Boolean(recipe.name?.trim()) && hasIngredients && hasInstructions;
}

export function RecipeAiUpgradeActions({
  recipe,
  isAiFilling,
  aiFillFeedback,
  onFillMissing,
  onRereadOriginal,
}: RecipeAiUpgradeActionsProps) {
  const { locale } = useLocale();
  const { aiStatus } = useAiCapability();
  const { mode } = useDemoMode();
  const [confirmingReread, setConfirmingReread] = useState(false);

  if (aiStatus !== 'active' || mode !== false) {
    return null;
  }

  if (isRecipeFullyProcessedAndIndexed(recipe) && !isAiFilling && aiFillFeedback === null) {
    return null;
  }

  const hasOriginal = recipe.imageCount > 0 || Boolean(recipe.sourceUrl?.trim());

  return (
    <div
      data-testid="recipe-ai-upgrade-actions"
      className="mb-5 flex flex-col gap-3 rounded-2xl border border-chrome-line bg-cream/60 p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="recipe-ai-fill-missing-btn"
          disabled={isAiFilling}
          onClick={() => void onFillMissing()}
          className="inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-full border border-chrome-line bg-white px-4 py-2 text-sm font-semibold text-ink-body transition hover:bg-cream disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          {isAiFilling ? (
            <Loader2
              size={16}
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <Sparkles size={16} aria-hidden="true" className="shrink-0" />
          )}
          <span>{t('recipes.aiFillMissing', 'Fill in missing details', locale)}</span>
        </button>

        {hasOriginal && !confirmingReread && (
          <button
            type="button"
            data-testid="recipe-ai-reread-btn"
            disabled={isAiFilling}
            onClick={() => setConfirmingReread(true)}
            className="inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-full border border-chrome-line bg-white px-4 py-2 text-sm font-semibold text-ink-body transition hover:bg-cream disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <RefreshCw size={16} aria-hidden="true" className="shrink-0" />
            <span>{t('recipes.aiRereadOriginal', 'Re-read from original', locale)}</span>
          </button>
        )}
      </div>

      {hasOriginal && confirmingReread && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sunlight-line bg-ochre-50 p-3 text-sm text-ink-body">
          <p className="min-w-0 flex-1 font-medium">
            {t(
              'recipes.aiRereadConfirmHint',
              'This replaces ingredients and steps with a fresh read while keeping your notes and photo.',
              locale
            )}
          </p>
          <button
            type="button"
            data-testid="recipe-ai-reread-confirm"
            disabled={isAiFilling}
            onClick={() => {
              setConfirmingReread(false);
              void onRereadOriginal();
            }}
            className="inline-flex min-h-12 min-w-0 items-center justify-center rounded-full bg-hearth-fill px-4 py-2 text-sm font-bold text-white hover:bg-hearth-fill-hover disabled:opacity-60"
          >
            {t('recipes.aiRereadConfirmBtn', 'Confirm re-read', locale)}
          </button>
          <button
            type="button"
            disabled={isAiFilling}
            onClick={() => setConfirmingReread(false)}
            className="inline-flex min-h-12 min-w-0 items-center justify-center rounded-full border border-chrome-line bg-white px-4 py-2 text-sm font-semibold text-ink-body"
          >
            {t('common.cancel', 'Cancel', locale)}
          </button>
        </div>
      )}

      {aiFillFeedback === 'queued' && (
        <p role="status" className="text-sm font-semibold text-garden-ink">
          {t('recipes.aiFillQueued', 'Updating recipe details in the background.', locale)}
        </p>
      )}
      {aiFillFeedback === 'error' && (
        <p role="alert" className="text-sm font-semibold text-hearth-ink">
          {t(
            'recipes.aiFillError',
            'Could not update recipe details right now. Try again.',
            locale
          )}
        </p>
      )}
    </div>
  );
}
