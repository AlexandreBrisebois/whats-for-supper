#!/usr/bin/env node
// Render design SVGs to PNG slices (1440 px wide, <= 900 px tall) for visual review.
//
// Usage: node scripts/design/render_svgs.cjs [--out DIR] [--refs] [svg ...]
//   --out DIR  output folder (default: $DESIGN_RENDER_DIR or $TMPDIR/wfs-design-renders)
//   --refs     also render the visual-language reference boards and the
//              Discovery Pass the phone suite (the kids' turn reference)
// Defaults to the hosting-occasion-voting suites. Uses the PWA's Playwright install.
'use strict';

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

function parseArgs(argv) {
  const args = { out: null, refs: false, files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') args.out = argv[(i += 1)];
    else if (argv[i] === '--refs') args.refs = true;
    else args.files.push(path.resolve(argv[i]));
  }
  args.out =
    args.out ||
    process.env.DESIGN_RENDER_DIR ||
    path.join(process.env.TMPDIR || os.tmpdir(), 'wfs-design-renders');
  if (args.files.length === 0) args.files = DEFAULTS.slice();
  if (args.refs) args.files.push(...REFERENCES);
  return args;
}

function viewBox(svg) {
  const m = svg.match(/viewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*"/);
  if (!m) throw new Error('SVG has no viewBox');
  return { width: Math.ceil(Number(m[1])), height: Math.ceil(Number(m[2])) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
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
