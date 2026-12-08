import { describe, expect, it, vi } from 'vitest';

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? '')),
}));

import { classifyPlanningDay } from './classifyPlanningDay';

describe('classifyPlanningDay', () => {
  const today = '2026-05-06';

  it('classifies editable empty days for status 0 and undefined status without removalToken', () => {
    const withZero = classifyPlanningDay(
      { date: '2026-05-07', status: 0, plan: { kind: 'empty' } } as any,
      today,
      'r-1'
    );
    expect(withZero.isEditableEmpty).toBe(true);
    expect(withZero.hasReviewPlanBadge).toBe(false);
    expect(withZero.daySummary).toBe('No supper planned');

    const withUndefined = classifyPlanningDay(
      { date: '2026-05-07', plan: { kind: 'empty' } } as any,
      today,
      'r-1'
    );
    expect(withUndefined.isEditableEmpty).toBe(true);
    expect(withUndefined.hasReviewPlanBadge).toBe(false);
    expect(withUndefined.daySummary).toBe('No supper planned');
  });

  it('does not treat undefined status on a past empty day as a non-zero status badge', () => {
    const pastUndefined = classifyPlanningDay(
      { date: '2026-05-04', plan: { kind: 'empty' } } as any,
      today,
      'r-1'
    );
    expect(pastUndefined.isPast).toBe(true);
    expect(pastUndefined.isReadOnly).toBe(true);
    expect(pastUndefined.isEditableEmpty).toBe(false);
    expect(pastUndefined.hasReviewPlanBadge).toBe(false);
    expect(pastUndefined.daySummary).toBe('No supper planned');
  });

  it('blocks isEditableEmpty when removalToken is present or status is non-zero', () => {
    const withToken = classifyPlanningDay(
      { date: '2026-05-07', status: 0, removalToken: 'tok-1', plan: { kind: 'empty' } } as any,
      today
    );
    expect(withToken.isEditableEmpty).toBe(false);
    expect(withToken.hasReviewPlanBadge).toBe(true);
    expect(withToken.daySummary).toBe('Review plan');

    const withStatus = classifyPlanningDay(
      { date: '2026-05-07', status: 3, plan: { kind: 'empty' } } as any,
      today
    );
    expect(withStatus.isEditableEmpty).toBe(false);
    expect(withStatus.hasReviewPlanBadge).toBe(true);
  });

  it('classifies voting, prepared, and editable non-cooking/mystery days', () => {
    const voting = classifyPlanningDay({ date: '2026-05-07', status: 4 } as any, today);
    expect(voting.isVoting).toBe(true);
    expect(voting.isReadOnly).toBe(true);

    const prepared = classifyPlanningDay(
      {
        date: '2026-05-07',
        status: 2,
        plan: {
          kind: 'meal',
          dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Ziti', image: '' } }],
        },
      } as any,
      today
    );
    expect(prepared.isPrepared).toBe(true);
    expect(prepared.isReadOnly).toBe(true);
    expect(prepared.canAddOrReplace).toBe(false);

    const nonCooking = classifyPlanningDay(
      {
        date: '2026-05-07',
        status: 3,
        plan: { kind: 'notCooking', notCooking: { kind: 'order_in', customLabel: 'Thai' } },
      } as any,
      today
    );
    expect(nonCooking.isEditableNonCooking).toBe(true);
    expect(nonCooking.daySummary).toBe('Take Out · Thai');
  });

  it('detects alreadyInMeal via mealIncludesRecipe for meal and chosen hosting plans', () => {
    const mealDay = {
      date: '2026-05-07',
      status: 0,
      plan: {
        kind: 'meal',
        dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Soup', image: '' } }],
      },
    } as any;
    expect(classifyPlanningDay(mealDay, today, 'r-1').alreadyInMeal).toBe(true);
    expect(classifyPlanningDay(mealDay, today, 'r-2').alreadyInMeal).toBe(false);
    expect(classifyPlanningDay(mealDay, today, null).alreadyInMeal).toBe(false);

    const hostingChosen = {
      date: '2026-05-08',
      status: 0,
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: 'Feast',
        status: 'chosen',
        dishes: [{ role: 'main', recipe: { id: 'r-3', name: 'Roast', image: '' } }],
      },
    } as any;
    const classified = classifyPlanningDay(hostingChosen, today, 'r-3');
    expect(classified.isHostingChosen).toBe(true);
    expect(classified.alreadyInMeal).toBe(true);
    expect(classified.canAddOrReplace).toBe(true);
  });
});
