#!/usr/bin/env node
// Render design SVGs to PNG slices (1440 px wide, <= 900 px tall) for visual review.
//
// Usage: node scripts/design/render_svgs.cjs [--out DIR] [--refs] [--changed] [--all] [svg ...]
//   --out DIR  output folder (default: $DESIGN_RENDER_DIR or $TMPDIR/wfs-design-renders)
//   --refs     also render the visual-language reference boards and the
//              Discovery Pass the phone suite (the kids' turn reference)
//   --changed  render only modified/untracked SVGs under docs/design/visual-language
//   --all      render all foundational boards (01..04) and all designs/*.svg suites
// Defaults to the hosting-occasion-voting suites. Uses the PWA's Playwright install.
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const VL = path.join(ROOT, 'docs/design/visual-language');
const DESIGNS = path.join(VL, 'designs');
const DEFAULTS = [
  'hosting-occasion-voting-guest-suite.svg',
  'hosting-occasion-voting-suite.svg',
  'hosting-occasion-voting-journeys.svg',
].map((f) => path.join(DESIGNS, f));
const REFERENCES = [
  path.join(VL, '01-foundations-roles-and-type.svg'),
  path.join(VL, '02-surfaces-controls-and-recovery.svg'),
  path.join(VL, '03-domain-supper-plan-and-week.svg'),
  path.join(VL, '04-domain-recipe-cards-and-detail.svg'),
  path.join(DESIGNS, 'pass-the-phone-handoff-suite.svg'),
];
const SLICE = 900;

function changedSvgs() {
  const out = execFileSync(
    'git',
    ['status', '--porcelain', '--', 'docs/design/visual-language'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const files = [];
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    let rel = line.slice(3).trim();
    if (rel.includes(' -> ')) rel = rel.split(' -> ').pop().trim();
    rel = rel.replace(/^"|"$/g, '');
    if (!rel.endsWith('.svg')) continue;
    const abs = path.resolve(ROOT, rel);
    if (fs.existsSync(abs)) files.push(abs);
  }
  return files;
}

function allSvgs() {
  const foundational = fs
    .readdirSync(VL)
    .filter((f) => /^0[1-4]-.*\.svg$/.test(f))
    .sort()
    .map((f) => path.join(VL, f));
  const suites = fs
    .readdirSync(DESIGNS)
    .filter((f) => f.endsWith('.svg'))
    .sort()
    .map((f) => path.join(DESIGNS, f));
  return [...foundational, ...suites];
}

function parseArgs(argv) {
  const args = { out: null, refs: false, changed: false, all: false, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') args.out = argv[(i += 1)];
    else if (argv[i] === '--refs') args.refs = true;
    else if (argv[i] === '--changed') args.changed = true;
    else if (argv[i] === '--all') args.all = true;
    else args.files.push(path.resolve(argv[i]));
  }
  args.out =
    args.out ||
    process.env.DESIGN_RENDER_DIR ||
    path.join(process.env.TMPDIR || os.tmpdir(), 'wfs-design-renders');
  if (args.all) args.files.push(...allSvgs());
  if (args.changed) args.files.push(...changedSvgs());
  if (!args.all && !args.changed && args.files.length === 0) args.files = DEFAULTS.slice();
  if (args.refs) args.files.push(...REFERENCES);
  args.files = [...new Set(args.files)];
  return args;
}

function viewBox(svg) {
  const m = svg.match(/viewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*"/);
  if (!m) throw new Error('SVG has no viewBox');
  return { width: Math.ceil(Number(m[1])), height: Math.ceil(Number(m[2])) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.changed && args.files.length === 0) {
    console.log('design:render --changed — no modified design SVGs found');
    return;
  }
  const { chromium } = require(path.join(ROOT, 'pwa/node_modules/playwright'));
  fs.mkdirSync(args.out, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const file of args.files) {
      const { width, height } = viewBox(fs.readFileSync(file, 'utf8'));
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(`file://${file}`);
      const base = path.basename(file, '.svg');
      const count = Math.ceil(height / SLICE);
      for (let i = 0; i < count; i += 1) {
        const y = i * SLICE;
        const out = path.join(args.out, `${base}-${String(i + 1).padStart(2, '0')}.png`);
        await page.screenshot({
          path: out,
          clip: { x: 0, y, width, height: Math.min(SLICE, height - y) },
        });
        console.log(`${out}  (y ${y}–${Math.min(y + SLICE, height)})`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
