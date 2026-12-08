import { fixtureGroceryId } from '../grocery-fixtures';
import type { GroceryExtraDto, GroceryLineItemDto } from '../../lib/api/generated/models/index';
import { MOCK_IDS } from '../mock-ids';
import { currentMonday, toDateStr } from './common';

export const groceryBuilders = {
  groceryExtra: (overrides: Partial<GroceryExtraDto> = {}): GroceryExtraDto => ({
    id: MOCK_IDS.GROCERY_EXTRA as any,
    lineageId: MOCK_IDS.GROCERY_EXTRA as any,
    name: 'Coffee',
    normalizedKey: 'coffee',
    grocerySection: 'Grocery' as any,
    checked: false,
    occurrenceWeekStartDate: '2026-05-04' as any,
    readOnly: false,
    source: 'extra',
    version: 1,
    ...overrides,
  }),

  /**
   * Converts a list of ingredient display names into GroceryLineItemDto objects.
   * Each ingredient defaults to the 'Pantry' section unless a section map is provided.
   * Use this to populate `groceryItems` on mock schedule responses.
   */
  groceryItems: (
    names: string[],
    sectionMap: Record<string, string> = {}
  ): Array<GroceryLineItemDto & { displayName: string; section: string }> =>
    names.map((name) => ({
      rowId: fixtureGroceryId(name),
      rowVersion: '1',
      weekStartDate: toDateStr(currentMonday()) as any,
      source: 'recipe',
      demandIdentity: `fixture:${name}`,
      displayName: name,
      normalizedKey: name.toLowerCase().replace(/\s+/g, '_'),
      section: sectionMap[name] ?? 'Pantry',
      quantity: null,
      unitText: null,
      recipeIds: [],
    })),
};
