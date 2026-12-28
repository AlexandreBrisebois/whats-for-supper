'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useLocale } from '@/components/common/LocaleProvider';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { cn } from '@/lib/utils';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';
import { AisleOrderSheet } from './grocery-list/AisleOrderSheet';
import { GroceryAisleSection } from './grocery-list/GroceryAisleSection';
import { GroceryExtraComposer } from './grocery-list/GroceryExtraComposer';
import { GroceryEmptyState, GroceryListHeader } from './grocery-list/GroceryListHeader';
import { UnlistedMealIngredientsNotice } from './grocery-list/UnlistedMealIngredientsNotice';
import {
  groupExtrasBySection,
  groupItemsBySection,
  type GroceryListProps,
} from './grocery-list/helpers';
import { useGroceryAisleCollapse } from './grocery-list/useGroceryAisleCollapse';
import { useGroceryCheckFocus } from './grocery-list/useGroceryCheckFocus';
import { useGroceryExtras } from './grocery-list/useGroceryExtras';
import { useGroceryReclassify } from './grocery-list/useGroceryReclassify';
import { useGroceryRowSync } from './grocery-list/useGroceryRowSync';
import { useGrocerySourceReview } from './grocery-list/useGrocerySourceReview';

const EMPTY_EXTRAS: NonNullable<GroceryListProps['extras']> = [];

export function GroceryList({
  weekOffset,
  items,
  extras = EMPTY_EXTRAS,
  onClose,
  isEmbedded,
}: GroceryListProps) {
  const { locale } = useLocale();
  useScreenWakeLock(!isEmbedded);
  const aisleOrder = useFamilyStore((state) => state.aisleOrder);
  const aisleOrderLoaded = useFamilyStore((state) => state.aisleOrderLoaded);
  const loadAisleOrder = useFamilyStore((state) => state.loadAisleOrder);
  const weekStartDate = useWeekStore((state) => state.weekStartDate);
  const schedule = useWeekStore((state) => state.schedule);
  const referenceWeekStartDate = useWeekStore((state) => state.calendar?.referenceWeekStartDate);
  const currentWeekStartDate = useWeekStore((state) => state.calendar?.currentWeekStartDate);
  const hasPendingOnly = useMemo(() => {
    let hasPending = false;
    let hasSaved = false;
    for (const day of schedule ?? []) {
      const hasMeal = day.plan?.kind === 'meal' || Boolean(day.recipe?.id);
      if (!hasMeal) continue;
      if (day._isPending) {
        hasPending = true;
      } else {
        hasSaved = true;
      }
    }
    return hasPending && !hasSaved;
  }, [schedule]);

  useEffect(() => {
    if (!aisleOrderLoaded) {
      Promise.resolve(loadAisleOrder()).catch(() => {});
    }
  }, [aisleOrderLoaded, loadAisleOrder]);

  const [aisleOrderOpen, setAisleOrderOpen] = useState(false);
  const { checklistRef, scrollRef, setHeadingNode, preserveCheckFocus, focusAisleOrderTrigger } =
    useGroceryCheckFocus(weekStartDate);

  const {
    groceryState,
    servingRefresh,
    refreshError,
    errorItems,
    dismissPortionsSummary,
    retryPortions,
    handleToggle,
  } = useGroceryRowSync({
    weekOffset,
    weekStartDate,
    referenceWeekStartDate,
    isEmbedded,
  });

  const {
    reclassifyOpen,
    setReclassifyOpen,
    reclassifyErrors,
    pendingReclassifications,
    handleReclassify,
  } = useGroceryReclassify(weekOffset);

  const {
    composerIsEligible,
    suggestionsEnabled,
    extraName,
    setExtraName,
    suggestions,
    suggestionsOpen,
    setSuggestionsOpen,
    setComposerFocused,
    suggestionError,
    addState,
    editingExtra,
    editingName,
    setEditingName,
    pendingExtras,
    storePendingExtras,
    extraErrors,
    activeSuggestion,
    setComposerContainerNode,
    setComposerInputNode,
    registerEditButton,
    mutateExtra,
    handleDeleteExtra,
    handleAddExtra,
    handleComposerBlurCapture,
    handleSelectSuggestion,
    handleComposerKeyDown,
    startEditExtra,
  } = useGroceryExtras({
    weekStartDate,
    currentWeekStartDate,
    dismissPortionsSummary,
    preserveCheckFocus,
    setReclassifyOpen,
  });

  const extrasBySection = useMemo(
    () => groupExtrasBySection(extras, aisleOrder),
    [extras, aisleOrder]
  );
  const grouped = useMemo(() => groupItemsBySection(items, aisleOrder), [items, aisleOrder]);

  const { reviewKey, setReviewKey, sourceTitles, sourceReturnParams } = useGrocerySourceReview({
    weekOffset,
    weekStartDate,
    referenceWeekStartDate,
    items,
    grouped,
  });

  const { collapsedAisles, toggleAisle } = useGroceryAisleCollapse({
    aisleOrder,
    grouped,
    extrasBySection,
    groceryState,
    dismissPortionsSummary,
  });

  const toggleReclassifyPicker = (pickerKey: string) => {
    dismissPortionsSummary();
    setReclassifyOpen((current) => (current === pickerKey ? null : pickerKey));
  };

  const handleCloseAisleOrder = useCallback(() => {
    setAisleOrderOpen(false);
    focusAisleOrderTrigger();
  }, [focusAisleOrderTrigger]);

  return (
    <div
      ref={checklistRef}
      className={cn('flex flex-col bg-cream', isEmbedded ? 'h-full' : 'fixed inset-0 z-[100]')}
      data-testid="grocery-checklist"
    >
      <GroceryListHeader
        isEmbedded={isEmbedded}
        onClose={onClose}
        onOpenAisleOrder={() => setAisleOrderOpen(true)}
        setHeadingNode={setHeadingNode}
        servingRefresh={servingRefresh}
        refreshError={refreshError}
        onRetryPortions={() => void retryPortions()}
      />

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto bg-cream/50"
        style={{ overflowAnchor: 'none' }}
      >
        <div
          className={cn(
            'mx-auto',
            isEmbedded ? 'max-w-full pt-2 pb-20 px-[16px]' : 'max-w-2xl py-8 px-[16px] sm:px-6'
          )}
        >
          <UnlistedMealIngredientsNotice />

          <AnimatePresence mode="wait">
            {Object.keys(grouped).length === 0 && extras.length === 0 ? (
              <GroceryEmptyState onClose={onClose} hasPendingOnly={hasPendingOnly} />
            ) : (
              <div className="space-y-8">
                {aisleOrder.map((aisle) => {
                  const aisleItems = grouped[aisle] || [];
                  const aisleExtras = extrasBySection[aisle] ?? [];
                  if (aisleItems.length === 0 && aisleExtras.length === 0) return null;

                  return (
                    <GroceryAisleSection
                      key={aisle}
                      aisle={aisle}
                      aisleItems={aisleItems}
                      aisleExtras={aisleExtras}
                      locale={locale}
                      groceryState={groceryState}
                      isCollapsed={collapsedAisles.has(aisle)}
                      onToggleAisle={toggleAisle}
                      errorItems={errorItems}
                      reclassifyOpen={reclassifyOpen}
                      reclassifyErrors={reclassifyErrors}
                      pendingReclassifications={pendingReclassifications}
                      onToggleReclassifyPicker={toggleReclassifyPicker}
                      onCloseReclassifyPicker={() => setReclassifyOpen(null)}
                      onReclassifyItem={(item, section) => void handleReclassify(item, section)}
                      onToggleItem={(item) => void handleToggle(item)}
                      reviewKey={reviewKey}
                      onSetReviewKey={setReviewKey}
                      sourceReturnParams={sourceReturnParams}
                      sourceTitles={sourceTitles}
                      pendingExtras={pendingExtras}
                      storePendingExtras={storePendingExtras}
                      extraErrors={extraErrors}
                      editingExtra={editingExtra}
                      editingName={editingName}
                      onEditingNameChange={setEditingName}
                      onStartEditExtra={startEditExtra}
                      onMutateExtra={(extra, change, control) =>
                        void mutateExtra(extra, change, control)
                      }
                      onDeleteExtra={(extra) => void handleDeleteExtra(extra)}
                      preserveCheckFocus={preserveCheckFocus}
                      registerEditButton={registerEditButton}
                    />
                  );
                })}
              </div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {composerIsEligible && (
        <GroceryExtraComposer
          extraName={extraName}
          suggestionsEnabled={suggestionsEnabled}
          suggestions={suggestions}
          suggestionsOpen={suggestionsOpen}
          activeSuggestion={activeSuggestion}
          addState={addState}
          suggestionError={suggestionError}
          setComposerContainerNode={setComposerContainerNode}
          setComposerInputNode={setComposerInputNode}
          onFocusCapture={() => setComposerFocused(true)}
          onBlurCapture={handleComposerBlurCapture}
          onExtraNameChange={setExtraName}
          onInputFocus={() =>
            suggestionsEnabled && suggestions.length > 0 && setSuggestionsOpen(true)
          }
          onInputKeyDown={handleComposerKeyDown}
          onSelectSuggestion={handleSelectSuggestion}
          onSubmitExtra={() => void handleAddExtra()}
        />
      )}

      <AisleOrderSheet isOpen={aisleOrderOpen} onClose={handleCloseAisleOrder} />
    </div>
  );
}
