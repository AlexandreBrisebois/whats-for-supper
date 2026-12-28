'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import { DragHandle } from '@/components/ui/DragHandle';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import { DEFAULT_AISLE_ORDER } from '@/lib/grocery/aisleOrder';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { reorderAisleList, useAisleOrderDrag } from './useAisleOrderDrag';

type SaveStatus = 'idle' | 'saving' | 'saved';
type ErrorMode = 'load' | 'save' | null;

interface AisleOrderSheetProps {
  isOpen: boolean;
  onClose: () => void;
}

function ordersMatch(a: readonly GrocerySection[], b: readonly GrocerySection[]): boolean {
  return a.length === b.length && a.every((section, index) => section === b[index]);
}

export function AisleOrderSheet({ isOpen, onClose }: AisleOrderSheetProps) {
  if (!isOpen) return null;
  return <AisleOrderSheetDialog onClose={onClose} />;
}

function AisleOrderSheetDialog({ onClose }: { onClose: () => void }) {
  const { locale } = useLocale();
  const aisleOrder = useFamilyStore((state) => state.aisleOrder);
  const aisleOrderLoaded = useFamilyStore((state) => state.aisleOrderLoaded);
  const loadAisleOrder = useFamilyStore((state) => state.loadAisleOrder);
  const saveAisleOrder = useFamilyStore((state) => state.saveAisleOrder);

  const [reading, setReading] = useState(!aisleOrderLoaded);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [errorMode, setErrorMode] = useState<ErrorMode>(null);
  const [failedOrder, setFailedOrder] = useState<GrocerySection[] | null>(null);

  const headingId = useId();
  const subtitleId = useId();

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const saveSeqRef = useRef(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Partial<Record<GrocerySection, HTMLLIElement | null>>>({});

  const startLoad = useCallback(() => {
    const seq = ++loadSeqRef.current;
    void Promise.resolve(loadAisleOrder())
      .then(() => {
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setErrorMode(null);
      })
      .catch(() => {
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setErrorMode('load');
      })
      .finally(() => {
        if (mountedRef.current && seq === loadSeqRef.current) {
          setReading(false);
        }
      });
  }, [loadAisleOrder]);

  const retryLoad = useCallback(() => {
    setReading(true);
    setErrorMode(null);
    startLoad();
  }, [startLoad]);

  useEffect(() => {
    mountedRef.current = true;
    if (!aisleOrderLoaded) {
      startLoad();
    }
    return () => {
      mountedRef.current = false;
    };
  }, [aisleOrderLoaded, startLoad]);

  const persistOrder = useCallback(
    async (nextOrder: GrocerySection[]) => {
      const seq = ++saveSeqRef.current;
      setSaveStatus('saving');
      setErrorMode(null);
      setFailedOrder(null);
      try {
        await saveAisleOrder(nextOrder);
        if (!mountedRef.current || seq !== saveSeqRef.current) return;
        setSaveStatus('saved');
      } catch {
        if (!mountedRef.current || seq !== saveSeqRef.current) return;
        setSaveStatus('idle');
        setErrorMode('save');
        setFailedOrder(nextOrder);
      }
    },
    [saveAisleOrder]
  );

  const { dragState, startDrag, isDraggingRef } = useAisleOrderDrag({
    aisleOrder,
    rowRefs,
    scrollContainerRef,
    onCommit: (nextOrder) => {
      void persistOrder(nextOrder);
    },
  });

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      headingRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isDraggingRef.current) return;
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [role="button"][tabindex="0"], [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === headingRef.current)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDraggingRef, onClose]);

  const handleMove = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= aisleOrder.length) return;
    void persistOrder(reorderAisleList(aisleOrder, index, targetIndex));
  };

  const handleReset = () => {
    if (saveStatus === 'saving' || ordersMatch(aisleOrder, DEFAULT_AISLE_ORDER)) return;
    void persistOrder([...DEFAULT_AISLE_ORDER]);
  };

  const handleRetry = () => {
    if (errorMode === 'save' && failedOrder) {
      void persistOrder(failedOrder);
      return;
    }
    retryLoad();
  };

  const displayOrder = dragState?.previewOrder ?? aisleOrder;
  const isCustomOrder = !ordersMatch(aisleOrder, DEFAULT_AISLE_ORDER);
  const showInitialLoadError = errorMode === 'load' && !aisleOrderLoaded;
  const showInitialLoading = reading && !aisleOrderLoaded && !showInitialLoadError;

  const content = (
    <div
      data-testid="aisle-order-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[120] flex items-end justify-center overscroll-contain bg-charcoal/45 backdrop-blur-sm sm:items-center sm:p-6"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={subtitleId}
        data-testid="aisle-order-sheet"
        className="flex h-full w-full flex-col overflow-hidden overscroll-contain bg-cream sm:h-auto sm:max-h-[min(85dvh,100%)] sm:max-w-lg sm:rounded-3xl sm:border sm:border-chrome-line sm:shadow-2xl"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-chrome-line bg-white px-5 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:rounded-t-3xl sm:pt-4">
          <div className="min-w-0 flex-1">
            <h2
              ref={headingRef}
              id={headingId}
              tabIndex={-1}
              className="break-words font-heading text-xl font-bold text-ink-body focus:outline-none"
            >
              {t('grocery.aisleOrder.title', 'Store aisle order', locale)}
            </h2>
            <p id={subtitleId} className="mt-1 break-words text-sm font-medium text-ink-muted">
              {t('grocery.aisleOrder.subtitle', 'Applies for the whole household', locale)}
            </p>
            <div
              data-testid="aisle-order-status"
              aria-live="polite"
              className={cn(
                'mt-1 flex min-h-5 items-center gap-1.5 text-xs font-semibold transition-opacity duration-150 motion-reduce:transition-none',
                saveStatus === 'idle'
                  ? 'opacity-0'
                  : saveStatus === 'saved'
                    ? 'text-garden-ink opacity-100'
                    : 'text-ink-muted opacity-100'
              )}
            >
              {saveStatus === 'saved' && (
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {saveStatus === 'saving'
                  ? t('grocery.aisleOrder.saving', 'Saving order…', locale)
                  : saveStatus === 'saved'
                    ? t('grocery.aisleOrder.saved', 'Saved', locale)
                    : ''}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="aisle-order-close"
            aria-label={t('grocery.aisleOrder.close', 'Close aisle order', locale)}
            title={t('grocery.aisleOrder.close', 'Close aisle order', locale)}
            className="inline-flex h-12 w-12 min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-muted shadow-sm transition-colors hover:bg-charcoal/5 hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <div
          ref={scrollContainerRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
        >
          {errorMode && (
            <div
              data-testid="aisle-order-error"
              className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-sm text-ink-body"
            >
              <p role="alert" className="min-w-0 flex-1 font-medium text-hearth-ink">
                {errorMode === 'load'
                  ? t(
                      'grocery.aisleOrder.loadError',
                      "Couldn't load your saved aisle order.",
                      locale
                    )
                  : t('grocery.aisleOrder.saveError', "Couldn't save order. Reverted.", locale)}
              </p>
              <Button
                type="button"
                variant="primary"
                size="md"
                data-testid="aisle-order-retry"
                disabled={reading || saveStatus === 'saving'}
                onClick={handleRetry}
              >
                {t('grocery.aisleOrder.retry', 'Retry', locale)}
              </Button>
            </div>
          )}

          {showInitialLoading && (
            <p role="status" className="py-4 text-sm font-medium text-ink-muted">
              {t('grocery.aisleOrder.loading', 'Loading aisle order…', locale)}
            </p>
          )}

          {!showInitialLoading && !showInitialLoadError && (
            <ol
              role="list"
              aria-label={t('grocery.aisleOrder.listLabel', 'Grocery aisles', locale)}
              className="space-y-2"
            >
              {displayOrder.map((section, index) => {
                const localizedAisle = t(`grocery.aisles.${section}`, section, locale);
                const isDragged = dragState?.draggingSection === section;

                return (
                  <li
                    key={section}
                    ref={(node) => {
                      rowRefs.current[section] = node;
                    }}
                    data-testid={`aisle-order-row-${section}`}
                    data-dragging={isDragged ? 'true' : 'false'}
                    className={cn(
                      'flex min-h-14 items-center gap-2 rounded-2xl border py-2 pl-3 pr-2 transition-colors',
                      isDragged
                        ? 'border-garden-line bg-sage-50 shadow-md'
                        : 'border-chrome-line bg-white'
                    )}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-cream text-xs font-bold text-ink-body">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-sm font-semibold text-ink-body">
                      {localizedAisle}
                    </span>
                    <DragHandle
                      className="shrink-0"
                      start={(event) => startDrag(section, event)}
                      moveBySlot={(direction) => handleMove(index, direction)}
                      testId={`aisle-order-drag-handle-${section}`}
                      label={tWithVars(
                        'grocery.aisleOrder.holdToMove',
                        'Hold to drag {{aisle}}',
                        {
                          aisle: localizedAisle,
                        },
                        locale
                      )}
                      instructions={tWithVars(
                        'grocery.aisleOrder.dragInstructions',
                        'Hold to drag {{aisle}}, or use the Up and Down arrow keys to reorder.',
                        { aisle: localizedAisle },
                        locale
                      )}
                    />
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-chrome-line bg-white px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-b-3xl sm:pb-4">
          <Button
            type="button"
            variant="secondary"
            size="md"
            data-testid="aisle-order-reset"
            disabled={
              !isCustomOrder ||
              showInitialLoading ||
              showInitialLoadError ||
              saveStatus === 'saving'
            }
            onClick={handleReset}
          >
            {t('grocery.aisleOrder.reset', 'Reset to default', locale)}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            data-testid="aisle-order-done"
            onClick={onClose}
          >
            {t('grocery.aisleOrder.done', 'Done', locale)}
          </Button>
        </footer>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
