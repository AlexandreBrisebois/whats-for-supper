import { familyBuilders } from './builders/family';
import { groceryBuilders } from './builders/grocery';
import { hostingBuilders } from './builders/hosting';
import { recipeBuilders } from './builders/recipes';
import { scheduleBuilders } from './builders/schedule';

export { currentMonday, deriveSupperPlan, toDateStr } from './builders/common';

/**
 * Schema-compliant builders for mock data.
 * Domain-specific builders live under `pwa/src/testing/builders/` to avoid
 * cross-team contention and narrow E2E impact selection.
 */
export const builders = {
  ...groceryBuilders,
  ...scheduleBuilders,
  ...recipeBuilders,
  ...familyBuilders,
  ...hostingBuilders,
};
