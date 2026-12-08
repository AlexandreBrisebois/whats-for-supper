const fs = require('node:fs');
const path = require('node:path');

const suites = {
  tonight: [
    'action-pivot', 'cooking-dishes', 'home-goto', 'home-recipe', 'home-recipe-pivots', 'home-recipe-voting', 'cook-mode-steps',
    'cooking-instruction-recovery',
  ],
  planning: [
    'deployment-calendar', 'grocery', 'hosting-guest', 'hosting-host', 'planner', 'planner-drag', 'planner-quick-replace', 'planner-dishes', 'planner-dishes-moves',
    'planner-non-cooking-days', 'planner-voting-identity',
    'prepared-supper', 'role-smart-add-or-replace', 'supper-servings', 'supper-servings-context', 'supper-servings-movement',
  ],
  recipes: [
    'structured-package',
    'browse-all-stack', 'stack-gestures', 'discovery', 'discovery-handoff',
    'recipe-recovery',
    'recipes', 'search-invalidation-recovery',
    'sharing-fidelity', 'unified-recipes-controls', 'unified-recipes-stack', 'unified-recipes-planning',
    'recipe-ingredient-preview',
  ],
  household: [
    'aisle-order-settings', 'auth-flow', 'welcome-demo', 'capture-activity-recovery', 'capture-flow', 'demo-mode',
    'demo-reset',
    'install-identity', 'onboarding',
    'pdf-capture', 'profile', 'recipe-import-reporting',
    'settings', 'settings-portions-and-reindex',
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
