// Capability selection using Next.js route ownership and reverse-import tracing.
// Uncertain, deleted, generated, or global inputs conservatively select all suites.
const fs = require('node:fs');
const path = require('node:path');
const { suites, inventory, validateInventory } = require('./e2e-suites.cjs');

const all = Object.keys(suites);
const defaultRoot = path.resolve(__dirname, '../..');

const appRoutes = {
  home: all,
  planner: ['planning', 'tonight', 'household'],
  recipes: ['recipes', 'tonight', 'planning'],
  capture: ['household', 'recipes'],
  discovery: ['recipes', 'tonight'],
  'browse-all-stack': ['recipes'],
  settings: ['household'],
  profile: ['household'],
};

const mockApiRouteSuites = {
  discovery: ['recipes', 'tonight'],
  family: ['household'],
  grocery: ['planning'],
  'hosting-guest': ['planning', 'household'],
  'hosting-host': ['planning', 'household'],
  management: ['household'],
  recipes: ['tonight', 'planning', 'recipes'],
  schedule: ['tonight', 'planning', 'household'],
  'system-capture': ['household', 'recipes'],
};

const builderDomainSuites = {
  family: ['household'],
  grocery: ['planning'],
  hosting: ['planning', 'household'],
  recipes: ['tonight', 'planning', 'recipes'],
  schedule: ['tonight', 'planning', 'household'],
};

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm;
const SOURCE_EXTS = ['.ts', '.tsx', '.js', '.jsx'];
const ROUTE_LEAF_RE = /^(?:page|loading|error|layout|template)\.tsx$/;

function isTestSource(relPath) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relPath);
}

function classifyAppEntry(relPath) {
  if (!relPath.startsWith('pwa/src/app/')) return null;
  const sub = relPath.slice('pwa/src/app/'.length);
  const parts = sub.split('/');
  const leaf = parts.at(-1);
  if (leaf === 'route.ts' || leaf === 'route.tsx') return all;
  if (!ROUTE_LEAF_RE.test(leaf)) return null;

  // Root app/layout.tsx, app/page.tsx, app/error.tsx, app/(app)/layout.tsx affect all suites.
  if (parts.length === 1) return all;
  if (parts[0] === '(app)') {
    if (parts.length === 2) return all;
    return appRoutes[parts[1]] || all;
  }
  if (parts[0] === '(auth)') {
    return ['household'];
  }
  if (parts[0] === 'hosting') {
    return ['planning', 'household'];
  }
  return all;
}

function resolveImportTarget(fromRel, specifier, existingSet) {
  let base = null;
  if (specifier.startsWith('@/')) {
    base = 'pwa/src/' + specifier.slice(2);
  } else if (specifier.startsWith('.')) {
    base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier));
  } else {
    return null;
  }
  if (existingSet.has(base)) return base;
  for (const ext of SOURCE_EXTS) {
    if (existingSet.has(base + ext)) return base + ext;
  }
  for (const ext of SOURCE_EXTS) {
    const idx = `${base}/index${ext}`;
    if (existingSet.has(idx)) return idx;
  }
  return null;
}

function buildReverseImportGraph(rootDir) {
  const srcRoot = path.join(rootDir, 'pwa/src');
  const existingSet = new Set();
  const files = [];

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).split(path.sep).join('/');
      if (rel.startsWith('pwa/src/lib/api/generated/')) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (SOURCE_EXTS.some(ext => entry.name.endsWith(ext))) {
        existingSet.add(rel);
        if (!isTestSource(rel)) files.push({ full, rel });
      }
    }
  }
  walk(srcRoot);

  const reverseImporters = new Map();
  const forwardImports = new Map();
  for (const { full, rel } of files) {
    let content = '';
    try {
      content = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    IMPORT_RE.lastIndex = 0;
    let match;
    const targets = new Set();
    while ((match = IMPORT_RE.exec(content)) !== null) {
      const target = resolveImportTarget(rel, match[1], existingSet);
      if (target && target !== rel) {
        targets.add(target);
        if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
        reverseImporters.get(target).add(rel);
      }
    }
    forwardImports.set(rel, targets);
  }
  return { existingSet, reverseImporters, forwardImports };
}

function traceSuitesForPwaSource(relFile, rootDir, graphCache) {
  if (relFile.startsWith('pwa/src/lib/api/generated/')) return all;
  if (relFile === 'pwa/src/middleware.ts' || relFile === 'pwa/src/proxy.ts') return all;

  const directEntry = classifyAppEntry(relFile.replace(/\.test(?=\.tsx$)/, ''));
  if (directEntry && /^pwa\/src\/app\/.*\/(?:page|loading|error)(?:\.test)?\.tsx$/.test(relFile)) {
    return directEntry;
  }

  const graph = graphCache.graph || (graphCache.graph = buildReverseImportGraph(rootDir));
  const fullPath = path.join(rootDir, relFile);
  if (!fs.existsSync(fullPath)) return all;

  const seeds = [];
  if (isTestSource(relFile)) {
    const companion = relFile.replace(/\.(?:test|spec)(?=\.[cm]?[jt]sx?$)/, '');
    if (graph.existingSet.has(companion)) seeds.push(companion);
    try {
      const text = fs.readFileSync(fullPath, 'utf8');
      IMPORT_RE.lastIndex = 0;
      let match;
      while ((match = IMPORT_RE.exec(text)) !== null) {
        const resolved = resolveImportTarget(relFile, match[1], graph.existingSet);
        if (resolved) seeds.push(resolved);
      }
    } catch {
      return all;
    }
    if (!seeds.length) return all;
  } else {
    if (!graph.existingSet.has(relFile)) return all;
    seeds.push(relFile);
  }

  const visited = new Set(seeds);
  const queue = [...seeds];
  const matchedSuites = new Set();
  let reachedEntry = false;

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === 'pwa/src/middleware.ts' || current === 'pwa/src/proxy.ts') return all;
    const entrySuites = classifyAppEntry(current);
    if (entrySuites) {
      reachedEntry = true;
      for (const s of entrySuites) matchedSuites.add(s);
      if (matchedSuites.size === all.length) return all;
    }
    const importers = graph.reverseImporters.get(current);
    if (!importers) continue;
    for (const importer of importers) {
      if (!visited.has(importer)) {
        visited.add(importer);
        queue.push(importer);
      }
    }
  }

  if (!reachedEntry) return all;
  return all.filter(name => matchedSuites.has(name));
}

function selectSuites(files, full = false, rootDir = defaultRoot) {
  if (full) return all;
  const selected = new Set();
  const graphCache = { graph: null };
  for (const rawFile of files) {
    const file = rawFile?.trim();
    if (!file) continue;
    if (
      file === '.nvmrc' ||
      file === 'specs/openapi.yaml' ||
      file.startsWith('specs/openapi/') ||
      file.startsWith('.github/workflows/') ||
      file.startsWith('scripts/ci/')
    ) {
      return all;
    }
    if (!file.startsWith('pwa/')) continue;
    const spec = /^pwa\/e2e\/(.+)\.spec\.ts$/.exec(file);
    if (spec) {
      const owner = all.find(name => suites[name].includes(spec[1]));
      // Live qualification is separate, but uncertain impact keeps the broad gate.
      if (!owner) return all;
      selected.add(owner);
      continue;
    }
    const mockRoute = /^pwa\/e2e\/mock-api\/routes\/([^/]+?)(?:\.ts|\/.*)?$/.exec(file);
    if (mockRoute) {
      const mapped = mockApiRouteSuites[mockRoute[1]];
      if (!mapped) return all;
      for (const s of mapped) selected.add(s);
      continue;
    }
    const builderDomain = /^pwa\/src\/testing\/builders\/([^/]+)\.ts$/.exec(file);
    if (builderDomain) {
      const mapped = builderDomainSuites[builderDomain[1]];
      if (!mapped) return all;
      for (const s of mapped) selected.add(s);
      continue;
    }
    if (!file.startsWith('pwa/src/')) return all;
    if (isTestSource(file)) continue;
    const traced = traceSuitesForPwaSource(file, rootDir, graphCache);
    for (const suite of traced) selected.add(suite);
  }
  return all.filter(name => selected.has(name));
}

function selectFiles(files, full = false, rootDir = defaultRoot) {
  validateInventory(inventory());
  const selected = selectSuites(files, full, rootDir);
  return {
    suites: selected,
    fullInventory: selected.length === all.length,
    files: selected.flatMap(name => suites[name].map(spec => `${spec}.spec.ts`)),
  };
}

module.exports = { selectSuites, selectFiles };
if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    input += chunk;
  });
  process.stdin.on('end', () =>
    console.log(
      JSON.stringify(
        (process.argv.includes('--files') ? selectFiles : selectSuites)(
          input.trim().split('\n'),
          process.env.FULL_VALIDATION === 'true'
        )
      )
    )
  );
}
