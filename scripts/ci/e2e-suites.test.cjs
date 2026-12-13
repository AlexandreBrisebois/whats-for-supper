const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suites, selectSuite, validateInventory, inventory } = require('./e2e-suites.cjs');

test('ordinary package editor belongs to recipes', () => {
  assert.ok(suites.recipes.includes('structured-package'));
  assert.ok(selectSuite('recipes', inventory()).includes('**/structured-package.spec.ts'));
});

test('retirement coverage removes legacy telemetry producer qualifications', () => {
  for (const name of ['telemetry-opening', 'telemetry-navigation', 'telemetry-errors', 'telemetry-retirement']) {
    assert.ok(Object.values(suites).every(files => !files.includes(name)));
  }
});

test('every current spec belongs to exactly one suite', () => {
  validateInventory(inventory());
  const selected = Object.keys(suites).flatMap(name => selectSuite(name, inventory()));
  assert.equal(new Set(selected).size, selected.length);
  assert.equal(selected.length, inventory().length);
});
test('dated portions and recipe-detail acceptance have explicit capability owners', () => {
  for (const name of [
    'prepared-supper', 'supper-servings', 'supper-servings-context', 'supper-servings-movement',
  ]) {
    assert.ok(suites.planning.includes(name), `${name} belongs to planning`);
  }
  assert.ok(suites.recipes.includes('recipes'));
});

test('duplicate capability ownership fails closed', () => {
  suites.tonight.push('planner');
  try {
    assert.throws(() => validateInventory(inventory()), /duplicates=planner\.spec\.ts/);
  } finally {
    suites.tonight.pop();
  }
});

test('unknown, newly added and removed files fail closed', () => {
  assert.throws(() => selectSuite('typo', inventory()), /Unknown/);
  assert.throws(() => validateInventory([...inventory(), 'new.spec.ts']), /unassigned=new/);
  assert.throws(() => validateInventory(inventory().slice(1)), /stale=.+spec.ts/);
});

test('explicit filtered production feedback uses the complete mocked inventory', () => {
  const selected = selectSuite('all', inventory());
  assert.equal(selected.length, Object.values(suites).flat().length);
});


test('refinement browser specs retain capability ownership', () => {
  assert.ok(suites.recipes.includes('recipe-ingredient-preview'));
  assert.ok(suites.planning.includes('supper-servings'));
  assert.ok(suites.planning.includes('grocery'));
  validateInventory(inventory());
});

test('no browser spec or helper skips a test', () => {
  const root = path.resolve(__dirname, '../../pwa/e2e');
  const offenders = fs.readdirSync(root, { recursive: true })
    .filter(name => name.endsWith('.ts'))
    .filter(name => /\b(?:test|describe)\.(?:skip|fixme)\b/.test(fs.readFileSync(path.join(root, name), 'utf8')));
  assert.deepEqual(offenders, []);
});
