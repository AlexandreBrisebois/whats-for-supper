const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selectSuites } = require('./select-e2e.cjs');

const all = ['tonight', 'planning', 'recipes', 'household'];

test('known test changes select their owning suites', () => {
  assert.deepEqual(selectSuites(['pwa/e2e/unified-recipes-planning.spec.ts']), ['recipes']);
  assert.deepEqual(selectSuites(['pwa/e2e/planner.spec.ts']), ['planning']);
  assert.deepEqual(selectSuites(['pwa/e2e/grocery.spec.ts', 'pwa/e2e/capture-flow.spec.ts']), ['planning', 'household']);
});

test('route selection includes known cross-feature consumers', () => {
  assert.deepEqual(selectSuites(['pwa/src/app/(app)/planner/page.tsx']), ['tonight', 'planning', 'household']);
  assert.deepEqual(selectSuites(['pwa/src/app/(app)/capture/page.tsx']), ['recipes', 'household']);
  assert.deepEqual(selectSuites(['pwa/src/app/(app)/profile/page.tsx']), ['household']);
  assert.deepEqual(selectSuites(['pwa/src/app/hosting/[token]/page.tsx']), ['planning', 'household']);
});

test('reverse-import tracing narrows isolated components, stores, and unit tests to owning routes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfs-select-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (rel, body) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, 'utf8');
  };

  write('pwa/src/app/(app)/profile/page.tsx', "import { ProfileLeaf } from '@/components/profile/ProfileLeaf';\nexport default function Page() { return ProfileLeaf(); }\n");
  write('pwa/src/components/profile/ProfileLeaf.tsx', "import { formatLabel } from './helper';\nexport function ProfileLeaf() { return formatLabel(); }\n");
  write('pwa/src/components/profile/helper.ts', "export const formatLabel = () => 'ok';\n");
  write('pwa/src/components/profile/ProfileLeaf.test.tsx', "import { ProfileLeaf } from './ProfileLeaf';\n");

  write('pwa/src/app/(app)/discovery/page.tsx', "import { SwipeDeck } from '@/components/discovery/SwipeDeck';\nexport default function Discovery() { return SwipeDeck(); }\n");
  write('pwa/src/components/discovery/SwipeDeck.tsx', "import { SharedBadge } from '@/components/common/SharedBadge';\nexport const SwipeDeck = () => SharedBadge();\n");
  write('pwa/src/components/common/SharedBadge.tsx', "import { cycleA } from './cycleA';\nexport const SharedBadge = () => cycleA();\n");
  write('pwa/src/components/common/cycleA.ts', "import { SharedBadge } from './SharedBadge';\nexport const cycleA = () => typeof SharedBadge;\n");
  write('pwa/src/app/(app)/profile/settings/page.tsx', "import { SharedBadge } from '@/components/common/SharedBadge';\nexport default function Settings() { return SharedBadge(); }\n");

  write('pwa/src/app/(app)/layout.tsx', "import { AppNav } from '@/components/common/AppNav';\nexport default function Layout() { return AppNav(); }\n");
  write('pwa/src/components/common/AppNav.tsx', "export const AppNav = () => null;\n");
  write('pwa/src/components/orphan/Unreferenced.tsx', "export const Unreferenced = () => null;\n");

  // Multi-hop leaf -> Profile route -> ['household']; unit tests under pwa/src/ do not trigger Playwright E2E
  assert.deepEqual(selectSuites(['pwa/src/components/profile/helper.ts'], false, dir), ['household']);
  assert.deepEqual(selectSuites(['pwa/src/components/profile/ProfileLeaf.test.tsx'], false, dir), []);

  // Component shared between discovery (['tonight', 'recipes']) and profile/settings (['household']) unions cleanly and handles cycles
  assert.deepEqual(selectSuites(['pwa/src/components/common/SharedBadge.tsx'], false, dir), ['tonight', 'recipes', 'household']);

  // Global layout dependency and orphan/deleted components conservatively select all suites
  assert.deepEqual(selectSuites(['pwa/src/components/common/AppNav.tsx'], false, dir), all);
  assert.deepEqual(selectSuites(['pwa/src/components/orphan/Unreferenced.tsx'], false, dir), all);
  assert.deepEqual(selectSuites(['pwa/src/components/profile/Deleted.tsx'], false, dir), all);
});

test('real repository isolated leaf components narrow instead of running all E2E', () => {
  assert.deepEqual(selectSuites(['pwa/src/components/hosting/HostingGuestShell.tsx']), ['planning', 'household']);
  assert.deepEqual(selectSuites(['pwa/src/components/hosting/HostingVoteCard.tsx']), ['tonight', 'planning', 'household']);
  assert.deepEqual(selectSuites(['pwa/src/components/profile/UsualPortionsSection.tsx']), ['household']);
  assert.deepEqual(selectSuites(['pwa/src/components/profile/ContrastSelection.tsx']), ['household']);
});

test('shared and unknown PWA inputs retain complete coverage', () => {
  for (const file of [
    'pwa/e2e/fixtures.ts',
    'pwa/src/store/weekStore.ts',
    'pwa/new-file.ts',
    'pwa/package-lock.json',
    'pwa/playwright.config.ts',
    '.nvmrc',
    'specs/openapi.yaml',
    'specs/openapi/paths/recipes.yaml',
    '.github/workflows/validate.yml',
    'scripts/ci/select-e2e.cjs',
  ]) {
    assert.deepEqual(selectSuites([file]), all, file);
  }
});

test('recipes route narrows away household and src unit tests select no E2E', () => {
  assert.deepEqual(selectSuites(['pwa/src/app/(app)/recipes/page.tsx']), ['tonight', 'planning', 'recipes']);
  assert.deepEqual(selectSuites(['pwa/src/app/(app)/recipes/page.test.tsx']), []);
  assert.deepEqual(selectSuites(['pwa/src/components/home/HomeCommandCenter.test.tsx']), []);
});

test('unrelated paths select no E2E; explicit full validation selects everything', () => {
  assert.deepEqual(selectSuites(['docs/user-guide.md', 'api/database/schema.sql']), []);
  assert.deepEqual(selectSuites([], true), all);
});

test('domain mock-api routes and domain builders narrow E2E suites', () => {
  assert.deepEqual(selectSuites(['pwa/e2e/mock-api/routes/grocery.ts']), ['planning']);
  assert.deepEqual(selectSuites(['pwa/e2e/mock-api/routes/hosting-host/mutate.ts']), ['planning', 'household']);
  assert.deepEqual(selectSuites(['pwa/e2e/mock-api/routes/bootstrap.ts']), all);
  assert.deepEqual(selectSuites(['pwa/src/testing/builders/hosting.ts']), ['planning', 'household']);
  assert.deepEqual(selectSuites(['pwa/src/testing/builders/grocery.ts']), ['planning']);
  assert.deepEqual(selectSuites(['pwa/src/testing/builders/common.ts']), all);
});
