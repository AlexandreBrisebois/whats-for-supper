import { test, expect } from './fixtures';
import { setupCommonRoutes, builders, MOCK_IDS } from './mock-api';
import { checkedExtra, groceryChecked } from './supper-grocery';
import { configureUsualInSettings, fixture } from './helpers/supper-servings-helpers';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

test.describe('unknown prior amount without review in French', () => {
  test.use({ appLocale: 'fr' });
  test('no prior-check cue and complete quantity remain usable at 320 px and enlarged text', async ({
    page,
  }, info) => {
    await fixture(page, false, 'null');
    await expect(page.getByTestId('grocery-portions-updating')).not.toBeVisible({ timeout: 10000 });
    await page.setViewportSize({ width: 320, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
    });
    const cue = page.getByTestId('grocery-check-review');
    await expect(cue).toHaveCount(0);
    const header = page.getByTestId('aisle-section-Pantry').getByRole('button').first();
    if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
    await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('600');
    await page.getByRole('button', { name: 'Recettes sources pour pasta', exact: true }).click();
    const checkbox = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'pasta' });
    const link = page.getByTestId('grocery-recipe-sources-region').getByRole('link');
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('prior-review-fr-source-320-enlarged.png') });
    await checkbox.scrollIntoViewIfNeeded();
    const viewport = await checkbox.evaluate((el) => {
      let scroll = el.parentElement;
      while (scroll && !['auto', 'scroll'].includes(getComputedStyle(scroll).overflowY))
        scroll = scroll.parentElement;
      const area = scroll!.getBoundingClientRect(),
        box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return {
        top: box.top,
        bottom: box.bottom,
        scrollTop: area.top,
        scrollBottom: area.bottom,
        ownsHit: hit === el || el.contains(hit),
      };
    });
    const measureText = () =>
      page
        .getByTestId('grocery-item-checkbox')
        .filter({ hasText: 'pasta' })
        .evaluate((el) => {
          const measure = (selector: string) => {
            const text = el.querySelector(selector)!;
            const box = text.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(text);
            const lines = Array.from(range.getClientRects()).map((r) => ({
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
            }));
            return {
              text: text.textContent,
              left: box.left,
              right: box.right,
              width: text.clientWidth,
              scrollWidth: text.scrollWidth,
              lines,
            };
          };
          return {
            label: measure('[data-testid="grocery-item-label"]'),
            quantity: measure('[data-testid="grocery-item-quantity-hint"]'),
          };
        });
    const textMetrics = await measureText();
    fs.writeFileSync(
      info.outputPath('prior-review-text.json'),
      JSON.stringify(textMetrics, null, 2)
    );
    const expectReadable = (metrics: typeof textMetrics) => {
      for (const text of [metrics.label, metrics.quantity]) {
        expect(text.scrollWidth).toBeLessThanOrEqual(text.width + 1);
        for (const line of text.lines) {
          expect(line.left).toBeGreaterThanOrEqual(text.left - 1);
          expect(line.right).toBeLessThanOrEqual(text.right + 1);
        }
      }
      expect(metrics.label.text).toBe('pasta');
      expect(metrics.quantity.text).toContain('600 g');
      expect(metrics.quantity.lines).toHaveLength(1);
    };
    expectReadable(textMetrics);
    const sourceText = await link.evaluate((el) => ({
      width: el.clientWidth,
      scrollWidth: el.scrollWidth,
    }));
    expect(sourceText.scrollWidth).toBeLessThanOrEqual(sourceText.width + 1);
    const footer = await page.getByTestId('grocery-extra-composer').boundingBox();
    fs.writeFileSync(
      info.outputPath('prior-review-viewport.json'),
      JSON.stringify({ viewport, footer }, null, 2)
    );
    expect(viewport.top).toBeGreaterThanOrEqual(viewport.scrollTop);
    expect(viewport.bottom).toBeLessThanOrEqual(Math.min(viewport.scrollBottom, footer!.y));
    expect(viewport.ownsHit).toBe(true);
    await expect(checkbox).toBeInViewport({ ratio: 1 });
    const check = await checkbox.boundingBox();
    expect(check!.width).toBeGreaterThanOrEqual(48);
    expect(check!.height).toBeGreaterThanOrEqual(48);
    expect(check!.x).toBeGreaterThanOrEqual(0);
    expect(check!.x + check!.width).toBeLessThanOrEqual(320);
    await page.screenshot({ path: info.outputPath('prior-review-fr-320-enlarged.png') });
    await checkbox.click();
    await expect(checkbox).toHaveAttribute('aria-checked', 'false');
    const uncheckedText = await measureText();
    expectReadable(uncheckedText);
    await checkbox.click();
    await expect(page.getByTestId('grocery-check-review')).toHaveCount(0);
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await checkbox.scrollIntoViewIfNeeded();
    await expect(checkbox).toHaveAttribute('aria-checked', 'true');
    await expect(checkbox).toBeInViewport({ ratio: 1 });
    const acknowledgedText = await measureText();
    fs.writeFileSync(
      info.outputPath('prior-review-postack-text.json'),
      JSON.stringify({ uncheckedText, acknowledgedText }, null, 2)
    );
    await page.screenshot({ path: info.outputPath('prior-review-fr-postack-320-enlarged.png') });
    expectReadable(acknowledgedText);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '16px';
    });
    const readWideStyle = () =>
      checkbox.evaluate((el) => ({
        rowPadding: getComputedStyle(el.parentElement!).paddingLeft,
        flexGrow: getComputedStyle(el).flexGrow,
        containerType: getComputedStyle(el.closest('[data-testid^="aisle-section"]')!)
          .containerType,
      }));
    await expect
      .poll(readWideStyle)
      .toEqual({ rowPadding: '6px', flexGrow: '1', containerType: 'inline-size' });
    const wideStyle = await readWideStyle();
    expectReadable(await measureText());
    fs.writeFileSync(
      info.outputPath('prior-review-wide-style.json'),
      JSON.stringify(wideStyle, null, 2)
    );
  });
});

// One continuous user journey; shared schedule/recipe/serving owners retain all writes.
for (const appLocale of ['en', 'fr'] as const) {
  test.describe(`combined supper journey ${appLocale}`, () => {
    test.use({ appLocale, reducedMotion: 'reduce', dateOnlyClock: true });
    for (const [width, height, enlarged, configured] of [
      [390, 844, false, true],
      [820, 1180, false, false],
      [320, 844, true, false],
    ] as const) {
      test(`${configured ? 'usual four' : 'automatic unavailable'} ${width}px ${enlarged ? '200 percent' : 'normal'} Search to prepared Friday`, async ({
        page,
      }, info) => {
        info.setTimeout(90_000);
        // Keep development tooling out of product geometry and pointer acceptance.
        await page.addInitScript(() => {
          const style = document.createElement('style');
          style.textContent = 'nextjs-portal{display:none}';
          document.addEventListener('DOMContentLoaded', () => document.head.append(style), {
            once: true,
          });
        });
        await page.setViewportSize({ width, height });
        const id = MOCK_IDS.RECIPE_SPAGHETTI;
        const reference = '2026-05-04';
        const calendar = builders.deploymentCalendar({
          today: '2026-05-05',
          capturedAtUtc: '2026-05-05T12:00:00Z',
          nextDayAtUtc: '2026-05-06T00:00:00Z',
        });
        const options = {
          delayed: false,
          knownRecipe: { id, basis: 2, quantity: 200, ingredient: 'pasta', unit: 'g' },
        };
        const control = await setupCommonRoutes(page, calendar, { supperServings: options });
        await page.context().addCookies([
          {
            name: 'x-family-member-id',
            value: MOCK_IDS.MEMBER_ALEX,
            url: process.env.BASE_URL || 'http://127.0.0.1:3000',
          },
        ]);
        await page.goto('/planner');
        if (!configured) {
          // Original/unavailable quantities require an honestly empty persisted roster now.
          // Retain the existing identity cookie, as a client can after the last member is deleted.
          const membersLeft = await page.evaluate(async (selectedId) => {
            const members = (await (await fetch('/api/family')).json()).data as Array<{
              id: string;
            }>;
            const ordered = [
              ...members.filter((m) => m.id !== selectedId),
              ...members.filter((m) => m.id === selectedId),
            ];
            for (const member of ordered) {
              const response = await fetch(`/api/family/${member.id}`, { method: 'DELETE' });
              if (!response.ok) throw new Error('Could not establish empty-family fixture');
            }
            return (await (await fetch('/api/family')).json()).data;
          }, MOCK_IDS.MEMBER_ALEX);
          expect(membersLeft).toEqual([]);
          await page.reload();
        }
        const candidate = builders.recipe({
          id,
          servings: 2,
          ingredients: ['200 g pasta'],
          recipeInstructions: ['Add 200 g pasta. Serve.'] as any,
          notes: 'Save some for lunch.',
          sourceType: 'url' as any,
          sourceUrl: 'https://example.com/spaghetti',
        });
        await page.evaluate(
          async ({ id, other, candidate, reference }) => {
            await fetch(`/api/recipes/${id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                servings: candidate.servings,
                ingredients: candidate.ingredients,
                recipeInstructions: candidate.recipeInstructions,
                notes: candidate.notes,
              }),
            });
            await fetch(`/api/schedule/assign?referenceWeekStartDate=${reference}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ weekOffset: 0, dayIndex: 1, recipeId: other }),
            });
          },
          { id, other: MOCK_IDS.RECIPE_CHICKEN, candidate, reference }
        );
        await page.route(`**/api/recipes/${id}`, async (route) => {
          if (route.request().method() !== 'GET') return route.fallback();
          return route.fulfill({ json: { recipe: { ...candidate, imageCount: 1 } } });
        });
        if (configured) {
          await page.reload();
          await configureUsualInSettings(page, 4);
          await page.goto('/planner');
        }
        const read = () =>
          page.evaluate(
            async (reference) =>
              (await (await fetch(`/api/schedule?referenceWeekStartDate=${reference}`)).json())
                .data,
            reference
          );
        const before = await read();
        const writes: { path: string; method: string; body: any }[] = [];
        page.on('request', (request) => {
          const pathname = new URL(request.url()).pathname;
          if (
            !['GET', 'HEAD'].includes(request.method()) &&
            /\/api\/(schedule|recipes)/.test(pathname) &&
            pathname !== '/api/recipes/search'
          )
            writes.push({ path: pathname, method: request.method(), body: request.postDataJSON() });
        });
        // Search is a read-only boundary fixture; recipe detail and all mutations use shared owners.
        await page.route('**/api/recipes/search', (route) =>
          route.fulfill({
            json: {
              data: {
                results: [{ ...candidate, isPromotionEligible: false, reasons: [] }],
                appliedFilters: {},
                searchMode: 'explicit',
                resultPath: 'lexical-only',
                nextCursor: null,
              },
            },
          })
        );
        if (appLocale === 'en' && configured) {
          // Exercise a full navigation after more elapsed native time than the entry
          // assertion's five-second bound. A civil-date fixture must keep Motion's
          // performance clock aligned with the new document's native animation timeline.
          await delay(6100);
        }
        await page.goto(
          `/recipes?focus=search&addToDay=4&weekOffset=0&referenceWeekStartDate=${reference}`
        );
        const searchInput = page.getByRole('main').getByTestId('recipe-search-input');
        await searchInput.fill('spaghetti');
        await searchInput.press('Enter');
        const card = configured
          ? page.getByTestId('stack-card-front')
          : page.getByTestId('browse-list-recipe-card').first();
        await expect(card).toHaveAttribute('data-recipe-id', id);
        await card.focus();
        await card.press('Enter');
        await expect(page.getByTestId('recipe-portion-context')).toHaveCount(0);
        await expect(page.getByTestId('action-add-to-day')).toContainText(
          appLocale === 'fr' ? '8 mai' : 'May 8'
        );
        await expect(page.getByTestId('recipe-ingredient-projection')).toContainText(
          configured ? '400 g pasta' : '200 g pasta'
        );
        expect(writes).toEqual([]);
        expect((await read()).days[4].plan.kind).toBe('empty');
        await page.getByTestId('action-add-to-day').click();
        await expect(page).toHaveURL(/planner\?(?:success=1&)?dayIndex=4/);
        await expect(page.getByTestId('day-card-4')).toContainText(candidate.name!);
        expect(writes.filter((write) => write.path.endsWith('/assign'))).toHaveLength(1);
        await page.getByTestId('grocery-tab').click();
        const openPantry = async () => {
          const section = page.getByRole('button', { name: /Pantry|Épicerie/ });
          if ((await section.count()) && (await section.getAttribute('aria-expanded')) === 'false')
            await section.click();
        };
        await openPantry();
        await page.getByTestId('grocery-item-checkbox').filter({ hasText: 'pasta' }).click();
        await checkedExtra(page, reference);
        await page
          .getByRole('button', {
            name: appLocale === 'fr' ? 'Fermer la liste de courses' : 'Close grocery list',
            exact: true,
          })
          .click();

        const directory = test.info().outputPath('combined');
        fs.mkdirSync(directory, { recursive: true });
        const prefix = `${appLocale}-${width}-${enlarged ? '200' : '100'}`;
        const evidence: any[] = [];
        async function capture(surface: string, testid: string, labels: string, target?: string) {
          const root =
            surface === 'normal'
              ? page.getByTestId('planner-action-row').locator('..')
              : page.getByTestId(testid);
          await expect(root).toBeVisible();
          if (surface === 'normal')
            await expect
              .poll(() =>
                root.locator('..').evaluate((element) => {
                  const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
                  return Math.abs(matrix.m41) + Math.abs(matrix.m42);
                })
              )
              .toBeLessThan(0.1);
          if (enlarged) {
            await root.evaluate((element) => {
              const nodes = [
                element,
                ...element.querySelectorAll<HTMLElement>('*'),
              ] as HTMLElement[];
              const values = nodes.map(
                (node) =>
                  [
                    parseFloat(getComputedStyle(node).fontSize),
                    parseFloat(getComputedStyle(node).lineHeight),
                  ] as const
              );
              nodes.forEach((node, index) => {
                const pair = values[index];
                if (!pair) return;
                node.style.fontSize = `${pair[0] * 2}px`;
                if (Number.isFinite(pair[1])) node.style.lineHeight = `${pair[1] * 2}px`;
              });
            });
            // transition-all can interpolate the newly applied font sizes. Measure the final text.
            await expect
              .poll(() =>
                root.evaluate((element) =>
                  [element, ...element.querySelectorAll<HTMLElement>('*')].every((value) => {
                    const node = value as HTMLElement;
                    const computed = getComputedStyle(node);
                    return (['fontSize', 'lineHeight'] as const).every(
                      (property) =>
                        !node.style[property] ||
                        Math.abs(
                          parseFloat(computed[property]) - parseFloat(node.style[property])
                        ) < 0.1
                    );
                  })
                )
              )
              .toBe(true);
          }
          if (surface === 'partial') {
            // Quiet detail keeps the unresolved ingredient itself as ordinary reading content.
            const ingredient = root
              .getByTestId('recipe-ingredient-projection')
              .getByText('current sauce', { exact: true });
            await ingredient.evaluate((element) => element.scrollIntoView({ block: 'center' }));
            await expect
              .poll(async () => {
                const area = await root.getByTestId('recipe-detail-reading').boundingBox();
                const box = await ingredient.boundingBox();
                return (
                  area != null &&
                  box != null &&
                  box.y >= area.y &&
                  box.y + box.height <= area.y + area.height
                );
              })
              .toBe(true);
          } else if (surface === 'normal') {
            await root
              .getByTestId('portions-mode-strip')
              .evaluate((element) => element.scrollIntoView({ block: 'center' }));
          } else if (target)
            await page
              .getByTestId(target)
              .first()
              .evaluate((element) => element.scrollIntoView({ block: 'center' }));
          const dock =
            surface === 'normal' || surface === 'prepared'
              ? await page.getByTestId('app-bottom-navigation').boundingBox()
              : null;
          const metrics = await root.evaluate(
            (element, selector) => ({
              documentWidth: document.documentElement.scrollWidth,
              width: innerWidth,
              height: innerHeight,
              surfaceWidth: element.clientWidth,
              surfaceScrollWidth: element.scrollWidth,
              labels: [...element.querySelectorAll<HTMLElement>(selector)].map((label) => {
                const box = label.getBoundingClientRect();
                const range = document.createRange();
                const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
                const rects: any[] = [];
                let node;
                while ((node = walker.nextNode())) {
                  if (!node.textContent?.trim()) continue;
                  range.selectNodeContents(node);
                  for (const rect of range.getClientRects())
                    rects.push({
                      left: rect.left,
                      right: rect.right,
                      top: rect.top,
                      bottom: rect.bottom,
                    });
                }
                return {
                  text: label.textContent,
                  fontSize: getComputedStyle(label).fontSize,
                  inlineFontSize: label.style.fontSize,
                  lineHeight: getComputedStyle(label).lineHeight,
                  inlineLineHeight: label.style.lineHeight,
                  left: box.left,
                  right: box.right,
                  top: box.top,
                  bottom: box.bottom,
                  clientWidth: label.clientWidth,
                  scrollWidth: label.scrollWidth,
                  clientHeight: label.clientHeight,
                  scrollHeight: label.scrollHeight,
                  rects,
                };
              }),
              scrollers: [...element.querySelectorAll<HTMLElement>('*')]
                .filter(
                  (node) =>
                    ['auto', 'scroll'].includes(getComputedStyle(node).overflowY) &&
                    node.scrollHeight > node.clientHeight
                )
                .map((node) => {
                  const original = node.scrollTop;
                  node.scrollTop = node.scrollHeight;
                  const bottom = node.scrollTop;
                  node.scrollTop = 0;
                  const top = node.scrollTop;
                  node.scrollTop = original;
                  return {
                    testid: node.dataset.testid,
                    clientHeight: node.clientHeight,
                    scrollHeight: node.scrollHeight,
                    top,
                    bottom,
                    reachedBottom: Math.abs(bottom + node.clientHeight - node.scrollHeight) <= 2,
                  };
                }),
            }),
            labels
          );
          fs.writeFileSync(
            path.join(directory, `${prefix}-${surface}-metrics.json`),
            JSON.stringify(metrics, null, 2)
          );
          expect(metrics.documentWidth).toBeLessThanOrEqual(width);
          expect(metrics.surfaceScrollWidth).toBeLessThanOrEqual(metrics.surfaceWidth + 1);
          expect(metrics.labels.length).toBeGreaterThan(0);
          for (const label of metrics.labels) {
            expect(label.rects.length, `${surface}: ${JSON.stringify(label)}`).toBeGreaterThan(0);
            expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1);
            expect(label.scrollHeight).toBeLessThanOrEqual(label.clientHeight + 1);
            for (const rect of label.rects) {
              expect(rect.left).toBeGreaterThanOrEqual(Math.max(0, label.left) - 1);
              expect(rect.right).toBeLessThanOrEqual(Math.min(label.right, width) + 1);
              expect(rect.top).toBeGreaterThanOrEqual(label.top - 1);
              expect(rect.bottom).toBeLessThanOrEqual(label.bottom + 1);
              if (surface === 'prepared' || surface === 'normal') {
                expect(rect.top).toBeGreaterThanOrEqual(0);
                expect(rect.bottom).toBeLessThanOrEqual(dock?.y ?? height);
              }
            }
          }
          for (const scroller of metrics.scrollers) {
            expect(scroller.clientHeight).toBeGreaterThan(0);
            expect(scroller.top).toBe(0);
            expect(scroller.reachedBottom).toBe(true);
          }
          evidence.push({ surface, ...metrics, dock });
          await page.screenshot({
            path: path.join(directory, `${prefix}-${surface}.png`),
            animations: 'disabled',
          });
          if (surface === 'partial') {
            await expect(root.getByTestId('recipe-instruction-limitation')).toHaveCount(0);
            const instructions = root.getByText('Add 200 g pasta. Serve.', { exact: true });
            await instructions.evaluate((element) => element.scrollIntoView({ block: 'center' }));
            const area = await root.getByTestId('recipe-detail-reading').boundingBox();
            const box = await instructions.boundingBox();
            expect(box!.y).toBeGreaterThanOrEqual(area!.y);
            expect(box!.y + box!.height).toBeLessThanOrEqual(area!.y + area!.height);
            evidence.push({ surface: 'partial-steps', area, instructions: box });
            await page.screenshot({
              path: path.join(directory, `${prefix}-partial-steps.png`),
              animations: 'disabled',
            });
          }
        }
        await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
        await expect(page.getByTestId('ask-family-cta')).toBeVisible();
        await capture(
          'normal',
          'planner-page',
          '[data-testid="ask-family-cta"], [data-testid="portions-mode-strip"]'
        );
        options.delayed = true;
        await page.getByTestId('at-the-table-mode').click();
        if (!configured) await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('');
        await page.getByTestId('portion-input-2026-05-08').fill('6');
        await expect(page.getByTestId('portions-editor')).not.toContainText(candidate.name!);
        await page.getByTestId('save-portions').click();
        await expect(page.getByTestId('portions-editor')).toHaveCount(0);
        await page.getByTestId('grocery-tab').click();
        await expect(page.getByTestId('grocery-portions-updating')).toBeVisible();
        options.delayed = false;
        control.finishRefresh();
        await expect(page.getByTestId('grocery-portions-updating')).toHaveCount(0, {
          timeout: 10000,
        });
        await expect(
          page.getByTestId('toast').filter({
            hasText: appLocale === 'fr' ? /Liste de courses mise à jour/ : /Shopping list updated/,
          })
        ).toHaveCount(1);
        await openPantry();
        await expect(
          page.getByTestId('grocery-item-quantity-hint').filter({ hasText: '600' })
        ).toContainText('600 g');
        await expect(
          page.getByTestId('grocery-item-quantity-hint').filter({ hasText: '600' })
        ).toBeVisible();
        const scaled = await read();
        expect(groceryChecked(scaled)).toBe(false);
        expect(scaled.groceryExtras.find((extra: any) => extra.name === 'unrelated').checked).toBe(
          true
        );
        await capture(
          'shopping',
          'grocery-checklist',
          '[data-testid="grocery-item-quantity-hint"]',
          'grocery-item-quantity-hint'
        );
        await page
          .getByRole('button', {
            name: appLocale === 'fr' ? 'Fermer la liste de courses' : 'Close grocery list',
            exact: true,
          })
          .click();
        await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
        await page.getByTestId('action-cooks-mode').click();
        await expect(page.getByTestId('cooking-portion-context')).toContainText('6 portions');
        await expect(page.getByTestId('cooks-mode-overlay')).toContainText('600 g pasta');
        await page.getByTestId('cooks-mode-step-next').click();
        await expect(page.getByTestId('cooks-mode-overlay')).toContainText(
          'Add 200 g pasta. Serve.'
        );
        await expect(page.getByTestId('cooking-instruction-limitation')).toHaveCount(1);
        await page
          .getByRole('button', {
            name:
              appLocale === 'fr' ? 'Marquer la recette comme cuisinée' : 'Mark recipe as cooked',
          })
          .click();
        await expect(page.getByTestId('cooks-mode-overlay')).toHaveCount(0);
        const prepared = await read();
        expect(prepared.days[1]).toEqual(before.days[1]);
        expect(prepared.days[4].preparation).toMatchObject({
          preparedOn: '2026-05-05',
          servings: 6,
          originalServings: 2,
        });
        expect(writes.filter((write) => write.path.endsWith('/prepare'))).toHaveLength(1);
        Object.assign(calendar, {
          today: '2026-05-08',
          capturedAtUtc: '2026-05-08T12:00:00Z',
          nextDayAtUtc: '2026-05-09T00:00:00Z',
        });
        await page.goto('/planner');
        await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
        await expect(page.getByTestId('day-card-4')).toContainText(
          appLocale === 'fr' ? 'Préparé' : 'Prepared'
        );
        await capture(
          'prepared',
          'day-card-4',
          '[data-testid="preparation-status"]',
          'preparation-status'
        );
        await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
        await page.getByTestId('action-cooks-mode').click();
        await expect(page.getByTestId('cooking-portion-context')).toContainText('6 portions');
        await expect(
          page.getByTestId('cooks-mode-overlay').getByTestId('preparation-status')
        ).toContainText(appLocale === 'fr' ? 'mardi' : 'Tuesday');
        await page.getByTestId('cooks-mode-step-next').click();
        await expect(
          page.getByRole('button', {
            name:
              appLocale === 'fr' ? 'Marquer la recette comme cuisinée' : 'Mark recipe as cooked',
          })
        ).toHaveCount(0);
        await page.getByTestId('close-cooks-mode').click();
        // Presentation-only partial response; real amount/coherence math is separately covered by API/PostgreSQL.
        const projectionPattern = `**/api/recipes/${id}/ingredient-projection*`;
        const partial = await page.evaluate(
          async ({ id, occurrence }) =>
            (
              await fetch(
                `/api/recipes/${id}/ingredient-projection?supperDate=2026-05-08&context=assigned&occurrenceId=${occurrence}`
              )
            ).json(),
          { id, occurrence: prepared.days[4].occurrenceId }
        );
        partial.status = 'partial';
        partial.lines.push({
          originalText: 'current sauce',
          name: 'current sauce',
          quantity: null,
          unitText: null,
          status: 'unresolved',
          issues: ['unreliable_amount'],
        });
        await page.route(projectionPattern, (route) => route.fulfill({ json: partial }));
        await page.getByTestId('action-close-sheet').click();
        await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
        await expect(page.getByTestId('recipe-ingredient-projection')).toContainText(
          'current sauce'
        );
        await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('600 g pasta');
        await expect(page.getByTestId('recipe-detail-sheet')).not.toContainText(
          appLocale === 'fr' ? 'Certaines quantités' : 'Some amounts need review'
        );
        for (const affordance of ['action-set-goto', 'action-view-original']) {
          const action = page.getByTestId('recipe-detail-sheet').getByTestId(affordance);
          await action.evaluate((element) => element.scrollIntoView({ block: 'center' }));
          await expect(action).toBeInViewport();
        }
        await capture(
          'partial',
          'recipe-detail-sheet',
          '[data-testid="recipe-ingredient-projection"], #recipe-instructions-heading',
          'recipe-ingredient-projection'
        );
        await page.unroute(projectionPattern);
        const final = await page.evaluate(
          async ({ id, reference }) => ({
            recipe: (await (await fetch(`/api/recipes/${id}`)).json()).recipe,
            servings: (
              await (
                await fetch(`/api/schedule/servings?referenceWeekStartDate=${reference}`)
              ).json()
            ).data,
          }),
          { id, reference }
        );
        expect(final.recipe.servings).toBe(2);
        expect(final.recipe.ingredients).toEqual(['200 g pasta']);
        expect(final.servings.defaultServings).toBe(configured ? 4 : null);
        expect(final.servings.defaultServingsSource).toBe(configured ? 'explicit' : 'family');
        expect(writes.filter((write) => write.path.endsWith('/assign'))).toHaveLength(1);
        expect(writes.filter((write) => write.path.endsWith('/prepare'))).toHaveLength(1);
        fs.writeFileSync(
          path.join(directory, `${prefix}-metrics.json`),
          JSON.stringify({ configured, evidence, writes, final }, null, 2)
        );
      });
    }
  });
}
