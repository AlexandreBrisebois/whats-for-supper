import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { t, tWithVars } from '@/locales';
import {
  CooksModeIngredientsPrep,
  type CooksModeIngredientsPrepProps,
} from './CooksModeIngredientsPrep';

export interface CooksModeIngredientsSheetProps extends CooksModeIngredientsPrepProps {
  triggerRef: RefObject<HTMLButtonElement | null>;
  amountsPill?: ReactNode;
  onClose: () => void;
}

export function CooksModeIngredientsSheet({
  triggerRef,
  onClose,
  ...prepProps
}: CooksModeIngredientsSheetProps) {
  const { locale } = useLocale();
  const handleClose = () => {
    onClose();
    requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  };

  const { panelRef, onKeyDown } = useDialogFocus(handleClose);
  useOverlayBackDismiss({ onDismiss: handleClose });

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-charcoal/45 pt-2 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        ref={panelRef as RefObject<HTMLDivElement>}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label={t('cook.ingredients', 'Ingredients', locale)}
        data-testid="cooks-mode-ingredients-sheet"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[94dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-chrome-line bg-white shadow-2xl"
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-chrome-line px-4 py-1.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-heading text-base font-bold leading-tight text-ink-body sm:text-lg">
              <span className="break-words">{t('cook.ingredients', 'Ingredients', locale)}</span>
              {prepProps.displayedServings != null ? (
                <span
                  data-testid="cooking-portion-context"
                  className={`break-words font-semibold ${prepProps.showOriginalAmounts ? 'text-hearth-ink' : 'text-ink-muted'}`}
                >
                  ·{' '}
                  {tWithVars(
                    'recipes.portionCount',
                    '{{count}} portions',
                    {
                      count: prepProps.displayedServings,
                    },
                    locale
                  )}
                </span>
              ) : prepProps.hasIngredientContext ? (
                <span data-testid="cooking-portion-context" className="sr-only" />
              ) : null}
            </h3>
            {prepProps.amountsPill}
          </div>
          <button
            type="button"
            aria-label={t('common.close', 'Close', locale)}
            onClick={handleClose}
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body shadow-sm transition hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div
          data-testid="cooks-mode-ingredients-sheet-scroll"
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-1.5"
        >
          <CooksModeIngredientsPrep {...prepProps} spreadColumn hideHeader />
        </div>
      </div>
    </div>,
    document.body
  );
}
