import { describe, expect, it } from 'vitest';
import {
  buildCookProgressKey,
  buildPlainIngredientKey,
  buildProjectedIngredientKey,
  compareChecklistItems,
  countCheckedIngredients,
  pruneExpiredCookGathered,
} from './ingredientChecklist';

describe('ingredientChecklist helpers', () => {
  it('builds identical progress keys for assigned, preview, and undated contexts', () => {
    expect(
      buildCookProgressKey('rec-1', {
        context: 'assigned',
        supperDate: '2026-12-16',
        occurrenceId: 'occ-1',
      })
    ).toBe(JSON.stringify(['rec-1', '2026-12-16', 'assigned', 'occ-1']));

    expect(
      buildCookProgressKey('rec-1', {
        context: 'proposed',
        supperDate: '2026-12-16',
      })
    ).toBe(JSON.stringify(['rec-1', '2026-12-16', 'proposed', null]));

    expect(buildCookProgressKey('rec-1', null)).toBe('rec-1');
    expect(buildCookProgressKey('rec-1', undefined)).toBe('rec-1');
  });

  it('builds projected and plain ingredient keys matching CooksMode', () => {
    expect(buildProjectedIngredientKey(2, '4 cloves garlic')).toBe('2:4 cloves garlic');
    expect(buildProjectedIngredientKey(0, null)).toBe('0:');
    expect(buildPlainIngredientKey(1, '1 tsp salt')).toBe('1:1 tsp salt');
  });

  it('sorts flat checklist items alphabetically by sortName rather than leading quantity', () => {
    const items = [
      { key: '0:4 tbsp olive oil', text: '4 tbsp olive oil', sortName: 'olive oil' },
      { key: '1:500 g chicken thighs', text: '500 g chicken thighs', sortName: 'chicken thighs' },
      { key: '2:1 tsp kosher salt', text: '1 tsp kosher salt', sortName: 'kosher salt' },
      { key: '3:2 cups chicken broth', text: '2 cups chicken broth', sortName: 'chicken broth' },
      { key: '4:4 cloves garlic', text: '4 cloves garlic', sortName: 'garlic' },
    ];
    expect([...items].sort(compareChecklistItems).map((item) => item.sortName)).toEqual([
      'chicken broth',
      'chicken thighs',
      'garlic',
      'kosher salt',
      'olive oil',
    ]);
  });

  it('counts checked ingredients with and without a loaded validKeys list', () => {
    const gathered = { '0:broth': true, '1:salt': false, '9:stale': true };
    expect(countCheckedIngredients(gathered)).toBe(2);
    expect(countCheckedIngredients(gathered, ['0:broth', '1:salt'])).toBe(1);
  });

  it('prunes expired past supperDate entries and empty maps while keeping today, future, and undated keys', () => {
    const pastKey = buildCookProgressKey('rec-1', {
      context: 'assigned',
      supperDate: '2026-12-15',
      occurrenceId: 'occ-past',
    });
    const todayKey = buildCookProgressKey('rec-1', {
      context: 'assigned',
      supperDate: '2026-12-16',
      occurrenceId: 'occ-today',
    });
    const futureKey = buildCookProgressKey('rec-2', {
      context: 'assigned',
      supperDate: '2026-12-18',
      occurrenceId: 'occ-future',
    });
    const emptyTodayKey = buildCookProgressKey('rec-3', {
      context: 'assigned',
      supperDate: '2026-12-16',
      occurrenceId: 'occ-empty',
    });

    const result = pruneExpiredCookGathered(
      {
        [pastKey]: { '0:old': true },
        [todayKey]: { '0:broth': true, '1:salt': false },
        [futureKey]: { '0:carrots': true },
        [emptyTodayKey]: { '0:oil': false },
        'undated-rec': { '0:pasta': true },
      },
      '2026-12-16'
    );

    expect(result).toEqual({
      [todayKey]: { '0:broth': true },
      [futureKey]: { '0:carrots': true },
      'undated-rec': { '0:pasta': true },
    });
  });
});
