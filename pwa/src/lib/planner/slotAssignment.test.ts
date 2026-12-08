import { describe, expect, it } from 'vitest';
import * as slotAssignment from './slotAssignment';

describe('slotAssignment barrel', () => {
  it('re-exports all public planner slot symbols', () => {
    expect(slotAssignment.getPlannerSlot).toBeTypeOf('function');
    expect(slotAssignment.assignRecipeToEmptySlot).toBeTypeOf('function');
    expect(slotAssignment.findFirstOpenPlannerSlot).toBeTypeOf('function');
    expect(slotAssignment.resolveOccupiedSlot).toBeTypeOf('function');
    expect(slotAssignment.disposeReplacementOriginal).toBeTypeOf('function');
    expect(slotAssignment.deferToFollowingWeek).toBeTypeOf('function');
    expect(slotAssignment.moveTomorrow).toBeTypeOf('function');
    expect(slotAssignment.nextCivilDate).toBeTypeOf('function');
    expect(slotAssignment.formatTomorrowMoveConfirmation).toBeTypeOf('function');
    expect(slotAssignment.TomorrowMoveError).toBeTypeOf('function');
  });
});
