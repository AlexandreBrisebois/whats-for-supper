import type { IngredientContext } from '@/lib/api/recipes';

export interface ChecklistItemLike {
  key: string;
  text: string;
  sortName?: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function buildCookProgressKey(
  recipeId: string,
  ingredientContext?: IngredientContext | null
): string {
  if (!ingredientContext) return recipeId;
  return JSON.stringify([
    recipeId,
    ingredientContext.supperDate,
    ingredientContext.context,
    ingredientContext.context === 'assigned' ? ingredientContext.occurrenceId : null,
  ]);
}

export function buildProjectedIngredientKey(index: number, originalText?: string | null): string {
  return `${index}:${originalText ?? ''}`;
}

export function buildPlainIngredientKey(index: number, text: string): string {
  return `${index}:${text}`;
}

export function compareChecklistItems(left: ChecklistItemLike, right: ChecklistItemLike): number {
  const leftName = (left.sortName ?? left.text).trim();
  const rightName = (right.sortName ?? right.text).trim();
  const diff = leftName.localeCompare(rightName, undefined, {
    sensitivity: 'base',
    numeric: true,
  });
  return diff !== 0 ? diff : left.key.localeCompare(right.key);
}

export function countCheckedIngredients(
  gathered: Record<string, boolean>,
  validKeys?: readonly string[]
): number {
  if (validKeys) {
    let count = 0;
    for (const key of validKeys) {
      if (gathered[key]) count += 1;
    }
    return count;
  }
  let count = 0;
  for (const checked of Object.values(gathered)) {
    if (checked) count += 1;
  }
  return count;
}

export function localTodayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function extractSupperDateFromProgressKey(progressKey: string): string | null {
  if (!progressKey.startsWith('[')) return null;
  try {
    const parsed: unknown = JSON.parse(progressKey);
    if (Array.isArray(parsed) && typeof parsed[1] === 'string' && ISO_DATE_RE.test(parsed[1])) {
      return parsed[1];
    }
  } catch {
    return null;
  }
  return null;
}

export function pruneExpiredCookGathered(
  cookGathered: Record<string, Record<string, boolean>>,
  todayIso: string = localTodayIso()
): Record<string, Record<string, boolean>> {
  const pruned: Record<string, Record<string, boolean>> = {};
  for (const [progressKey, items] of Object.entries(cookGathered)) {
    if (!items || typeof items !== 'object') continue;
    const supperDate = extractSupperDateFromProgressKey(progressKey);
    if (supperDate && supperDate < todayIso) continue;
    const activeItems: Record<string, boolean> = {};
    let hasActive = false;
    for (const [itemKey, checked] of Object.entries(items)) {
      if (checked) {
        activeItems[itemKey] = true;
        hasActive = true;
      }
    }
    if (hasActive) {
      pruned[progressKey] = activeItems;
    }
  }
  return pruned;
}
