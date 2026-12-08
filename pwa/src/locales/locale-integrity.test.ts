import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import enCapture from './en/capture.json';
import enCommon from './en/common.json';
import enDemoReset from './en/demo-reset.json';
import enGrocery from './en/grocery.json';
import enHome from './en/home.json';
import enHostingGuest from './en/hosting-guest.json';
import enHostingHost from './en/hosting-host.json';
import enHousehold from './en/household.json';
import enPlanner from './en/planner.json';
import enRecipes from './en/recipes.json';
import frCapture from './fr/capture.json';
import frCommon from './fr/common.json';
import frDemoReset from './fr/demo-reset.json';
import frGrocery from './fr/grocery.json';
import frHome from './fr/home.json';
import frHostingGuest from './fr/hosting-guest.json';
import frHostingHost from './fr/hosting-host.json';
import frHousehold from './fr/household.json';
import frPlanner from './fr/planner.json';
import frRecipes from './fr/recipes.json';

type TranslationTable = Record<string, unknown>;

const DOMAIN_PAIRS: Array<[string, TranslationTable, TranslationTable]> = [
  ['common', enCommon, frCommon],
  ['household', enHousehold, frHousehold],
  ['home', enHome, frHome],
  ['planner', enPlanner, frPlanner],
  ['grocery', enGrocery, frGrocery],
  ['recipes', enRecipes, frRecipes],
  ['capture', enCapture, frCapture],
  ['demo-reset', enDemoReset, frDemoReset],
  ['hosting-host', enHostingHost, frHostingHost],
  ['hosting-guest', enHostingGuest, frHostingGuest],
];

function flatten(obj: TranslationTable, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(obj).flatMap(([key, value]) => {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return Object.entries(flatten(value as TranslationTable, nextPrefix));
      }
      return [[nextPrefix, String(value)]];
    })
  );
}

function mergeTranslations(...tables: TranslationTable[]): TranslationTable {
  return tables.reduce<TranslationTable>((merged, table) => {
    for (const [key, value] of Object.entries(table)) {
      const existing = merged[key];
      if (
        existing &&
        value &&
        typeof existing === 'object' &&
        typeof value === 'object' &&
        !Array.isArray(existing) &&
        !Array.isArray(value)
      ) {
        merged[key] = mergeTranslations(existing as TranslationTable, value as TranslationTable);
      } else {
        merged[key] = value;
      }
    }
    return merged;
  }, {});
}

function walkFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return walkFiles(fullPath);
    if (!/\.(tsx?|jsx?)$/.test(entry.name) || /\.test\./.test(entry.name)) return [];
    return [fullPath];
  });
}

function usedTranslationKeys(): string[] {
  const srcRoot = path.resolve(__dirname, '..');
  const files = [
    ...walkFiles(path.join(srcRoot, 'app')),
    ...walkFiles(path.join(srcRoot, 'components')),
  ];
  const keys = new Set<string>();
  const callPattern = /\bt(?:WithVars)?\(\s*['"]([^'"]+)['"]/g;

  for (const file of files) {
    const contents = fs.readFileSync(file, 'utf8');
    for (const match of contents.matchAll(callPattern)) {
      if (match[1]) keys.add(match[1]);
    }
  }

  return [...keys].sort();
}

const DYNAMIC_KEY_PREFIXES = [
  'capture.pdf.',
  'home.captureActivity.steps.',
  'previewFeatures.flags.',
  'recipes.filterMain',
  'recipes.filterMeal',
  'recipes.units.',
  'grocery.aisles.',
] as const;

function allSourceContents(): string {
  const srcRoot = path.resolve(__dirname, '..');
  const files = walkFiles(srcRoot).filter((file) => !file.startsWith(__dirname + path.sep));
  return files.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
}

describe('locale integrity', () => {
  const en = flatten(mergeTranslations(...DOMAIN_PAIRS.map(([, table]) => table)));
  const fr = flatten(mergeTranslations(...DOMAIN_PAIRS.map(([, , table]) => table)));

  it.each(DOMAIN_PAIRS)(
    'keeps %s domain EN/FR files in structural parity',
    (_domain, enDoc, frDoc) => {
      expect(Object.keys(flatten(frDoc)).sort()).toEqual(Object.keys(flatten(enDoc)).sort());
    }
  );

  it('keeps English and French catalogs in structural parity', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
  });

  it('has catalog entries for every UI translation key', () => {
    const usedKeys = usedTranslationKeys();
    expect(usedKeys.filter((key) => !(key in en))).toEqual([]);
    expect(usedKeys.filter((key) => !(key in fr))).toEqual([]);
  });

  it('has no orphaned catalog entries unused by application source', () => {
    const source = allSourceContents();
    const orphaned = Object.keys(en)
      .filter(
        (key) =>
          !source.includes(key) && !DYNAMIC_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
      )
      .sort();
    expect(orphaned).toEqual([]);
  });

  it('contains no banned ontology or UX copy phrases', () => {
    const copyRulesPath = path.resolve(__dirname, '../../../scripts/design/copy-rules.json');
    const copyRules = JSON.parse(fs.readFileSync(copyRulesPath, 'utf8')) as {
      banned: Array<{ phrase: string; scope?: string[] }>;
    };
    const localeRules = copyRules.banned.filter((rule) => rule.scope?.includes('locales'));
    expect(localeRules.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const [lang, catalog] of [
      ['en', en],
      ['fr', fr],
    ] as const) {
      for (const [key, value] of Object.entries(catalog)) {
        for (const rule of localeRules) {
          if (value.includes(rule.phrase)) {
            violations.push(`${lang}.${key}: contains banned phrase '${rule.phrase}'`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
