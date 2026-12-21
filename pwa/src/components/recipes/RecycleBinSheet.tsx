'use client';

import { useEffect, useState } from 'react';
import { X, RotateCcw, Trash2 } from 'lucide-react';
import { getTrashItems, restoreRecipe, purgeRecipe, type TrashItem } from '@/lib/api/recipes';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { useDialogFocus } from '@/hooks/useDialogFocus';

interface RecycleBinSheetProps {
  onClose: () => void;
}

interface PinDialogState {
  recipeId: string;
  pin: string;
  error: string | null;
  isSubmitting: boolean;
}

export function RecycleBinSheet({ onClose }: RecycleBinSheetProps) {
  const { locale } = useLocale();
  const { panelRef, onKeyDown } = useDialogFocus(onClose);
  const [items, setItems] = useState<TrashItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [restoreErrors, setRestoreErrors] = useState<Set<string>>(new Set());
  const [restoringIds, setRestoringIds] = useState<Set<string>>(new Set());
  const [pinDialog, setPinDialog] = useState<PinDialogState | null>(null);

  useEffect(() => {
    let isActive = true;

    void (async () => {
      setIsLoading(true);
      setLoadError(false);
      try {
        const result = await getTrashItems();
        if (!isActive) return;
        setItems(result);
      } catch (error) {
        if (!isActive) return;
        console.error('Failed to load trash items', error);
        setLoadError(true);
      } finally {
        if (isActive) setIsLoading(false);
      }
    })();

    return () => {
      isActive = false;
    };
  }, [readAttempt]);

  const handleRestore = async (id: string) => {
    setRestoreErrors((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    setRestoringIds((prev) => new Set(prev).add(id));
    try {
      await restoreRecipe(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (error) {
      console.error('Failed to restore recipe', error);
      setRestoreErrors((previous) => new Set(previous).add(id));
    } finally {
      setRestoringIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const openPinDialog = (recipeId: string) => {
    setPinDialog({ recipeId, pin: '', error: null, isSubmitting: false });
  };

  const closePinDialog = () => {
    setPinDialog(null);
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinDialog) return;

    setPinDialog((prev) => prev && { ...prev, isSubmitting: true, error: null });

    try {
      await purgeRecipe(pinDialog.recipeId, pinDialog.pin);
      setItems((prev) => prev.filter((item) => item.id !== pinDialog.recipeId));
      setPinDialog(null);
    } catch (error: any) {
      console.error('Purge failed', error);
      setPinDialog((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          isSubmitting: false,
          error: t(
            'recipes.purgeError',
            'Incorrect PIN or permanent delete is not available.',
            locale
          ),
        };
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-charcoal/45 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={panelRef as React.RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-label={t('recipes.recycleBin', 'Recycle Bin', locale)}
        onKeyDown={onKeyDown}
        className="w-full max-w-lg rounded-t-[2rem] border-t border-chrome-line bg-cream p-6 shadow-2xl max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-heading text-lg font-black tracking-tight text-ink-body">
            {t('recipes.recycleBin', 'Recycle Bin', locale)}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white border border-chrome-line text-ink-muted hover:bg-charcoal-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            aria-label={t('common.close', 'Close', locale)}
          >
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          {isLoading ? (
            <div className="flex h-32 items-center justify-center text-ink-muted text-sm">
              {t('common.loading', 'Loading…', locale)}
            </div>
          ) : loadError ? (
            <div className="py-6 text-sm text-ink-body">
              <p role="alert">
                {t('recipes.trashLoadError', 'Could not load the Recycle Bin.', locale)}
              </p>
              <button
                type="button"
                data-testid="trash-retry"
                onClick={() => setReadAttempt((attempt) => attempt + 1)}
                className="mt-4 min-h-12 rounded-full bg-hearth-fill hover:bg-hearth-fill-hover active:bg-hearth-fill-active px-5 py-3 text-sm font-semibold text-cream-100"
              >
                {t('common.retry', 'Retry', locale)}
              </button>
            </div>
          ) : (
            <ul data-testid="trash-list" className="flex flex-col gap-3">
              {items.length === 0 ? (
                <li
                  data-testid="trash-empty-state"
                  className="flex h-32 items-center justify-center text-center text-ink-muted text-sm"
                >
                  {t('recipes.trashEmpty', 'Your Recycle Bin is empty.', locale)}
                </li>
              ) : (
                items.map((item) => (
                  <li
                    key={item.id}
                    data-testid={`trash-item-${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-chrome-line bg-white p-4"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="font-bold text-ink-body truncate">
                        {item.name ?? t('recipes.unknownRecipe', 'Unknown Recipe', locale)}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {new Date(item.deletedAt).toLocaleDateString(
                          locale === 'fr' ? 'fr-CA' : 'en-CA'
                        )}
                      </span>
                      {restoreErrors.has(item.id) && (
                        <p role="alert" className="text-sm font-medium text-hearth-ink">
                          {t(
                            'recipes.restoreError',
                            'Could not restore this recipe. Try again.',
                            locale
                          )}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid={`action-restore-${item.id}`}
                        onClick={() => void handleRestore(item.id)}
                        disabled={restoringIds.has(item.id)}
                        className="inline-flex min-h-12 items-center gap-1.5 rounded-full bg-hearth-fill hover:bg-hearth-fill-hover active:bg-hearth-fill-active px-4 py-2 text-xs font-semibold text-cream-100 shadow-sm disabled:opacity-50"
                      >
                        <RotateCcw size={12} />
                        {t('recipes.restore', 'Restore', locale)}
                      </button>
                      <button
                        type="button"
                        data-testid={`action-purge-${item.id}`}
                        onClick={() => openPinDialog(item.id)}
                        className="inline-flex min-h-12 items-center gap-1.5 rounded-full border border-hearth-line bg-terracotta-50 px-4 py-2 text-xs font-semibold text-hearth-ink shadow-sm hover:bg-terracotta-100 transition-colors"
                      >
                        <Trash2 size={12} />
                        {t('recipes.purge', 'Delete', locale)}
                      </button>
                    </div>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
      </div>

      {pinDialog && (
        <div
          className="absolute inset-0 z-60 flex items-center justify-center bg-charcoal/60 backdrop-blur-sm"
          onClick={(e) => e.stopPropagation()}
        >
          <form
            data-testid="elevated-pin-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('recipes.confirmDelete', 'Permanently Delete Recipe', locale)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                closePinDialog();
              }
            }}
            onSubmit={(e) => void handlePinSubmit(e)}
            className="w-full max-w-sm rounded-3xl border border-chrome-line bg-cream p-6 shadow-2xl mx-4 flex flex-col gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-heading text-base font-black tracking-tight text-ink-body">
              {t('recipes.confirmDelete', 'Permanently Delete Recipe', locale)}
            </h3>
            <p className="text-sm text-ink-muted">
              {t(
                'recipes.confirmDeleteDescription',
                'This action cannot be undone. Enter your PIN to confirm.',
                locale
              )}
            </p>
            <input
              data-testid="elevated-pin-input"
              type="password"
              value={pinDialog.pin}
              onChange={(e) =>
                setPinDialog((prev) => prev && { ...prev, pin: e.target.value, error: null })
              }
              placeholder={t('recipes.pinPlaceholder', 'Enter PIN', locale)}
              className="min-h-12 w-full rounded-2xl border border-chrome-line bg-white px-4 py-3 text-sm font-medium text-ink-body placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-terracotta/40"
              autoFocus
            />
            {pinDialog.error && (
              <p data-testid="elevated-pin-error" className="text-xs font-medium text-hearth-ink">
                {pinDialog.error}
              </p>
            )}
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                data-testid="elevated-pin-cancel"
                onClick={closePinDialog}
                className="min-h-12 rounded-full border border-chrome-line bg-white px-4 py-2 text-sm font-semibold text-ink-muted hover:bg-charcoal-100 transition-colors"
              >
                {t('common.cancel', 'Cancel', locale)}
              </button>
              <button
                type="submit"
                disabled={pinDialog.isSubmitting || !pinDialog.pin}
                className="min-h-12 rounded-full bg-hearth-fill hover:bg-hearth-fill-hover active:bg-hearth-fill-active px-5 py-2 text-sm font-semibold text-cream-100 shadow-sm disabled:opacity-50 transition-colors"
              >
                {pinDialog.isSubmitting
                  ? t('common.deleting', 'Deleting…', locale)
                  : t('recipes.confirmDeleteButton', 'Delete Forever', locale)}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
