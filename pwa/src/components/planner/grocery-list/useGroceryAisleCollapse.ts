import { useEffect, useMemo, useState } from 'react';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import type { GroceryExtraDto, GroceryLineItemDto } from '@/lib/api/generated/models/index';

function setsEqual(a: ReadonlySet<GrocerySection>, b: ReadonlySet<GrocerySection>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

interface UseGroceryAisleCollapseParams {
  aisleOrder: readonly GrocerySection[];
  grouped: Partial<Record<GrocerySection, GroceryLineItemDto[]>>;
  extrasBySection: Partial<Record<GrocerySection, GroceryExtraDto[]>>;
  groceryState: Record<string, boolean>;
  dismissPortionsSummary: () => void;
}

export function useGroceryAisleCollapse({
  aisleOrder,
  grouped,
  extrasBySection,
  groceryState,
  dismissPortionsSummary,
}: UseGroceryAisleCollapseParams) {
  const completedAisles = useMemo(
    () =>
      new Set(
        aisleOrder.filter((aisle) => {
          const aisleItems = grouped[aisle] ?? [];
          const aisleExtras = extrasBySection[aisle] ?? [];
          return (
            aisleItems.length + aisleExtras.length > 0 &&
            aisleItems.every((item) => groceryState[item.rowId ?? '']) &&
            aisleExtras.every((extra) => extra.checked)
          );
        })
      ),
    [aisleOrder, extrasBySection, grouped, groceryState]
  );

  const [collapsedAisles, setCollapsedAisles] = useState<Set<GrocerySection>>(
    () => new Set(completedAisles)
  );
  const [previousCompletedAisles, setPreviousCompletedAisles] =
    useState<Set<GrocerySection>>(completedAisles);

  if (!setsEqual(previousCompletedAisles, completedAisles)) {
    setPreviousCompletedAisles(completedAisles);
    setCollapsedAisles((current) => {
      let next: Set<GrocerySection> | null = null;
      completedAisles.forEach((aisle) => {
        if (!previousCompletedAisles.has(aisle) && !current.has(aisle)) {
          next ??= new Set(current);
          next.add(aisle);
        }
      });
      previousCompletedAisles.forEach((aisle) => {
        if (!completedAisles.has(aisle) && current.has(aisle)) {
          next ??= new Set(current);
          next.delete(aisle);
        }
      });
      return next ?? current;
    });
  }

  useEffect(() => {
    const collapseCompletedAislesOnReturn = () => {
      if (document.visibilityState !== 'visible') return;

      setCollapsedAisles((current) => {
        const next = new Set(current);
        let changed = false;
        completedAisles.forEach((aisle) => {
          if (!next.has(aisle)) {
            next.add(aisle);
            changed = true;
          }
        });
        return changed ? next : current;
      });
    };

    document.addEventListener('visibilitychange', collapseCompletedAislesOnReturn);
    return () => document.removeEventListener('visibilitychange', collapseCompletedAislesOnReturn);
  }, [completedAisles]);

  const toggleAisle = (aisle: GrocerySection) => {
    dismissPortionsSummary();
    setCollapsedAisles((current) => {
      const next = new Set(current);
      if (next.has(aisle)) next.delete(aisle);
      else next.add(aisle);
      return next;
    });
  };

  return { collapsedAisles, toggleAisle };
}
