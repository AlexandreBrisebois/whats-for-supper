'use client';

import { ExternalLink, Images, PencilLine } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import type { Recipe } from '@/lib/api/recipes';
import { t } from '@/locales';

export interface CooksModeOriginalCardFallbackProps {
  recipe: Recipe;
  onOpenOriginals: () => void;
  onOpenDetails: () => void;
}

export function CooksModeOriginalCardFallback({
  recipe,
  onOpenOriginals,
  onOpenDetails,
}: CooksModeOriginalCardFallbackProps) {
  const { locale } = useLocale();
  const hasSavedImages = (recipe.imageCount ?? 0) > 0;
  const openUrl = !hasSavedImages && recipe.sourceUrl ? recipe.sourceUrl : null;

  const handleViewOriginal = () => {
    if (openUrl) {
      window.open(openUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    onOpenOriginals();
  };

  return (
    <div
      data-testid="cooks-mode-original-card-fallback"
      className="min-w-0 space-y-5 rounded-3xl border border-chrome-line bg-white p-6 text-ink-body"
    >
      <div className="space-y-2">
        <p role="status" className="text-lg font-bold text-ink-body">
          {t('cook.originalCardReadyTitle', 'Cook from your saved recipe card', locale)}
        </p>
        <p className="text-sm leading-relaxed text-ink-muted">
          {t(
            'cook.originalCardReadyBody',
            'View the original photo or link while you cook, or add ingredients and steps when you have a moment.',
            locale
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="primary"
          data-testid="cooks-mode-fallback-view-original"
          onClick={handleViewOriginal}
          className="min-h-12 min-w-0 gap-2 whitespace-normal text-left"
        >
          {openUrl ? (
            <ExternalLink size={16} aria-hidden="true" className="shrink-0" />
          ) : (
            <Images size={16} aria-hidden="true" className="shrink-0" />
          )}
          <span className="min-w-0 break-words">
            {t('recipes.viewOriginal', 'View Original', locale)}
          </span>
        </Button>
        <Button
          type="button"
          variant="secondary"
          data-testid="cooks-mode-fallback-add-details"
          onClick={onOpenDetails}
          className="min-h-12 min-w-0 gap-2 whitespace-normal text-left"
        >
          <PencilLine size={16} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 break-words">
            {t('cook.addIngredientsAndSteps', 'Add ingredients & steps', locale)}
          </span>
        </Button>
      </div>
    </div>
  );
}
