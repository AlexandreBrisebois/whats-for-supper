import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { t } from '@/locales';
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
  const handleClose = () => {
    onClose();
    requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  };

  const { panelRef, onKeyDown } = useDialogFocus(handleClose);
  useOverlayBackDismiss({ onDismiss: handleClose });

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-charcoal/45 pt-10 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        ref={panelRef as RefObject<HTMLDivElement>}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label={t('cook.ingredients', 'Ingredients')}
        data-testid="cooks-mode-ingredients-sheet"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[82dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-chrome-line bg-cream shadow-2xl"
      >
        <div className="flex items-center justify-end px-4 pt-3">
          <button
            type="button"
            aria-label={t('common.close', 'Close')}
            onClick={handleClose}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body shadow-sm transition hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-1">
          <CooksModeIngredientsPrep {...prepProps} spreadColumn />
        </div>
      </div>
    </div>,
    document.body
  );
}
