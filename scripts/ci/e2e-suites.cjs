const fs = require('node:fs');
const path = require('node:path');

const suites = {
  tonight: [
    'action-pivot', 'cooking-dishes', 'home-goto', 'home-race', 'home-recipe', 'home-recipe-pivots', 'home-recipe-voting', 'cook-mode-steps',
    'cooking-instruction-recovery', 'cooking-step-scaling', 'meal-outcome-close', 'tomorrow-push',
    'tonight-replacement-recovery',
  ],
  planning: [
    'bilingual-grocery',
    'deployment-calendar', 'grocery', 'grocery-patch-failure', 'grocery-reclassification', 'grocery-recipe-sources', 'grocery-sse-sync', 'hosting-occasion-voting', 'plan-later', 'planner', 'planner-readability', 'planner-drag', 'planner-quick-replace', 'planner-cooked-disposition', 'planner-dishes', 'planner-dishes-moves', 'planner-full-cycle',
    'planner-non-cooking-days', 'planner-reconciliation',
    'planner-smart-defaults-week-offset', 'planner-voting-identity', 'planner-portions-refinement',
    'prepared-supper', 'role-smart-add-or-replace', 'supper-servings', 'supper-servings-drafts', 'supper-servings-lifecycle', 'supper-servings-grocery', 'supper-servings-french', 'supper-servings-context', 'supper-servings-movement',
  ],
  recipes: [
    'structured-package',
    'browse-all-stack', 'browse-stack', 'stack-gestures', 'discovery', 'discovery-french-convergence', 'discovery-handoff', 'discovery-quick-votes', 'goto-layout', 'recipe-hero-actions',
    'recipe-notes-recovery', 'recipe-original-viewer', 'recipe-recovery',
    'recipe-share', 'recipes', 'recipes-detail-and-filters', 'recipes-stack-stability', 'search-hardening', 'search-invalidation-recovery',
    'sharing-fidelity', 'unified-recipes', 'unified-recipes-controls', 'unified-recipes-stack', 'unified-recipes-planning',
    'recipe-detail-layout', 'recipe-ingredient-preview', 'quiet-portions-layout',
  ],
  household: [
    'aisle-order-settings', 'auth-flow', 'welcome-demo', 'capture-activity-recovery', 'capture-flow', 'demo-mode',
    'demo-management-access', 'demo-reset',
    'identity-persistence', 'install-identity', 'member-creation', 'onboarding',
    'online-recovery', 'pdf-capture', 'profile', 'recipe-import-reporting',
    'settings', 'settings-portions-and-reindex', 'telemetry-retirement', 'url-capture-recovery', 'utility-flows',
  ],
};

// Live-service qualification is explicitly excluded from mocked PR suites.
// Its dedicated environment/configuration remains unchanged.
const live = inventory().filter(name => name.endsWith('-live.spec.ts'))
  .map(name => name.slice(0, -'.spec.ts'.length));

function validateInventory(files) {
  const assigned = [...Object.values(suites).flat(), ...live].map(n => `${n}.spec.ts`);
  const duplicates = assigned.filter((name, i) => assigned.indexOf(name) !== i);
  const missing = files.filter(name => !assigned.includes(name));
  const stale = assigned.filter(name => !files.includes(name));
  if (duplicates.length || missing.length || stale.length) {
    throw new Error(`E2E suite inventory: duplicates=${duplicates}; unassigned=${missing}; stale=${stale}`);
  }
}

function selectSuite(name, files) {
  validateInventory(files);
  if (name === 'all') return Object.values(suites).flat().map(n => `**/${n}.spec.ts`);
  if (!Object.hasOwn(suites, name)) throw new Error(`Unknown E2E suite: ${name}`);
  return suites[name].map(n => `**/${n}.spec.ts`);
}

function inventory() {
  return fs.readdirSync(path.resolve(__dirname, '../../pwa/e2e'))
    .filter(name => name.endsWith('.spec.ts'));
}

module.exports = { suites, live, selectSuite, validateInventory, inventory };
if (require.main === module) {
  validateInventory(inventory());
  console.log('E2E inventory is complete and disjoint:', Object.keys(suites).join(', '));
}
