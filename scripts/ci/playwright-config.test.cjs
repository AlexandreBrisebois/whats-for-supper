const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../../pwa/playwright.config.ts'), 'utf8');

test('playwright never retries a failed test', () => {
  assert.match(source, /^\s*retries: 0,$/m);
  assert.equal(source.match(/retries/g).length, 1);
});

test('playwright keeps traces for failures without relying on retries', () => {
  assert.match(source, /trace: 'retain-on-failure',/);
  assert.doesNotMatch(source, /on-first-retry/);
});
