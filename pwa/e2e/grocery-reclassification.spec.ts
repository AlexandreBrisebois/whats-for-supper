import { test, expect } from './fixtures';
import { builders } from './mock-api';
import { setupGroceryPage } from './grocery-helpers';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

for (const appLocale of ['en', 'fr'] as const) {
  test.describe(`shopping control continuity ${appLocale}`, () => {
    test.use({ appLocale, hasTouch: true });
    for (const width of [390, 768, 320]) {
      for (const action of ['pointer', 'touch', 'Enter', 'Space'] as const) {
        if (width === 320 && (action === 'pointer' || action === 'touch')) continue;
        test(`${action} keeps extra focus and viewport at ${width}px`, async ({ page }) => {
          const { groceryExtras } = await setupGroceryPage(page);
          await page.setViewportSize({ width, height: 700 });
          if (width === 320) await page.addStyleTag({ content: 'html { font-size: 200%; }' });
          for (let index = 0; index < 14; index++)
            groceryExtras.push({
              ...builders.groceryExtra({
                id: `05000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
                name: `Shopping extra ${index}`,
                normalizedKey: `extra-${index}`,
                grocerySection: 'Grocery',
                checked: false,
              }),
            });
          await page.reload();
          await page.getByTestId('grocery-tab').click();
          if (width === 320) await page.addStyleTag({ content: 'html { font-size: 200%; }' });
          const row = page.locator('[data-extra-id="05000000-0000-4000-8000-000000000004"]');
          const check = row.getByTestId('grocery-extra-checkbox');
          await check.scrollIntoViewIfNeeded();
          const scroll = page.getByTestId('grocery-checklist').locator('.overflow-y-auto').first();
          await check.focus();
          // Pointer actionability may scroll before activation. Capture the real
          // shopper's viewport at click dispatch, before React changes the list.
          await check.evaluate((element) =>
            element.addEventListener(
              'click',
              () => {
                (window as any).__checkStartScroll = element
                  .closest('[data-testid="grocery-checklist"]')!
                  .querySelector('.overflow-y-auto')!.scrollTop;
              },
              { capture: true, once: true }
            )
          );
          let writes = 0;
          page.on('request', (request) => {
            if (
              request.method() === 'PATCH' &&
              new URL(request.url()).pathname ===
                '/api/grocery-extras/05000000-0000-4000-8000-000000000004'
            )
              writes++;
          });
          const saved = page.waitForResponse(
            (response) =>
              response.request().method() === 'PATCH' &&
              new URL(response.url()).pathname ===
                '/api/grocery-extras/05000000-0000-4000-8000-000000000004'
          );
          if (action === 'pointer') await check.click();
          else if (action === 'touch') await check.tap();
          else await check.press(action);
          await saved;
          await expect(check).toHaveAttribute('aria-checked', 'true');
          await expect(row.getByRole('status')).toHaveCount(0);
          if (action === 'Enter' || action === 'Space') await expect(check).toBeFocused();
          await expect(row.getByRole('button').last()).not.toBeFocused();
          const before = await page.evaluate(() => (window as any).__checkStartScroll as number);
          expect(before).toEqual(expect.any(Number));
          expect(
            Math.abs((await scroll.evaluate((element) => element.scrollTop)) - before)
          ).toBeLessThanOrEqual(1);
          expect(writes).toBe(1);
          await expect(page.getByRole('group', { name: /Choose section|Choisir/ })).toHaveCount(0);

          const normal = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Pasta' });
          await normal.scrollIntoViewIfNeeded();
          await normal.focus();
          await normal.evaluate(
            (element, eventType) => {
              (window as any).__normalCheckNode = element;
              element.addEventListener(
                eventType,
                () => {
                  (window as any).__normalStartScroll = element
                    .closest('[data-testid="grocery-checklist"]')!
                    .querySelector('.overflow-y-auto')!.scrollTop;
                },
                { capture: true, once: true }
              );
            },
            action === 'Enter' || action === 'Space' ? 'keydown' : 'click'
          );
          const normalSaved = page.waitForResponse(
            (response) =>
              response.request().method() === 'PATCH' &&
              /\/grocery\/item$/.test(new URL(response.url()).pathname)
          );
          if (action === 'pointer') await normal.click();
          else if (action === 'touch') await normal.tap();
          else await normal.press(action);
          await normalSaved;
          await expect(normal).toHaveAttribute('aria-checked', 'true');
          if (action === 'Enter' || action === 'Space') await expect(normal).toBeFocused();
          expect(
            await normal.evaluate((element) => element === (window as any).__normalCheckNode)
          ).toBe(true);
          const normalBefore = await page.evaluate(
            () => (window as any).__normalStartScroll as number
          );
          expect(
            Math.abs((await scroll.evaluate((element) => element.scrollTop)) - normalBefore)
          ).toBeLessThanOrEqual(1);
          expect(
            await page
              .getByTestId('aisle-section-Pantry')
              .getByTestId('grocery-item-label')
              .allTextContents()
          ).toEqual(['Tomato Sauce', 'Pasta']);
        });
      }
    }

    test('category tags share placement while normal and extra scopes stay distinct', async ({
      page,
    }, testInfo) => {
      const { groceryExtras } = await setupGroceryPage(page);
      for (const suffix of ['31', '32'])
        groceryExtras.push({
          ...builders.groceryExtra({
            id: `05000000-0000-4000-8000-0000000000${suffix}`,
            name: 'Pasta',
            normalizedKey: 'pasta',
            grocerySection: 'Pantry',
            checked: false,
          }),
        });
      await page.reload();
      await page.getByTestId('grocery-tab').click();
      const normal = page
        .getByTestId('reclassify-btn')
        .filter({ has: page.locator('svg') })
        .and(page.locator('[data-item-name="Pasta"]'));
      const extra = page.locator('[data-extra-id="05000000-0000-4000-8000-000000000031"]');
      const other = page.locator('[data-extra-id="05000000-0000-4000-8000-000000000032"]');
      const label = appLocale === 'en' ? 'Change section for Pasta' : 'Changer le rayon pour Pasta';
      const extraTag = extra.getByRole('button', { name: label });
      await expect(normal).toHaveAccessibleName(label);
      for (const tag of [normal, extraTag]) {
        const box = await tag.evaluate((element) => {
          const button = element.getBoundingClientRect();
          const icon = element.querySelector('svg')!.getBoundingClientRect();
          const row =
            element.closest('[data-testid="grocery-row-actions"]')?.parentElement ??
            element.parentElement!;
          const check = row.querySelector('[role="checkbox"] svg')!.getBoundingClientRect();
          return {
            width: icon.width,
            offset: Math.abs(icon.x + icon.width / 2 - button.x - button.width / 2),
            target: button.width,
            alignment: Math.abs(check.y + check.height / 2 - icon.y - icon.height / 2),
          };
        });
        expect(box.width).toBe(16);
        expect(box.offset).toBeLessThanOrEqual(1);
        expect(box.target).toBeGreaterThanOrEqual(44);
        expect(box.alignment).toBeLessThanOrEqual(1);
      }
      const writes: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'PATCH') writes.push(new URL(request.url()).pathname);
      });
      await normal.click();
      await page.getByTestId('section-picker').getByTestId('section-option-Pantry').click();
      await expect(page.getByTestId('section-picker')).toHaveCount(0);
      await extraTag.click();
      await page
        .getByRole('group', { name: appLocale === 'en' ? 'Choose section' : 'Choisir le rayon' })
        .getByRole('button', { name: appLocale === 'en' ? 'Pantry' : 'Épicerie', exact: true })
        .click();
      expect(writes).toHaveLength(0);
      await normal.click();
      await page.getByTestId('section-option-Produce').click();
      await expect(
        page.getByTestId('aisle-section-Produce').getByTestId('grocery-item-label')
      ).toHaveText('Pasta');
      await expect(page.getByTestId('aisle-section-Pantry').locator('[data-extra-id]')).toHaveCount(
        2
      );
      await extraTag.click();
      await page
        .getByRole('group')
        .getByRole('button', {
          name: appLocale === 'en' ? 'Produce' : 'Fruits et légumes',
          exact: true,
        })
        .click();
      await expect(
        page.getByTestId('aisle-section-Produce').locator('[data-extra-id]')
      ).toHaveCount(1);
      await expect(other).toBeVisible();
      expect(writes).toEqual([
        '/api/ingredients/pasta/category',
        '/api/grocery-extras/05000000-0000-4000-8000-000000000031',
      ]);
      await page.screenshot({ path: testInfo.outputPath('category-parity.png') });
    });

    for (const empty of [false, true]) {
      for (const key of ['Enter', 'Space'] as const) {
        test(`future disappearance keeps local ${empty ? 'empty-list' : 'adjacent-row'} focus with ${key}`, async ({
          page,
        }) => {
          const { groceryExtras } = await setupGroceryPage(page, { empty });
          const coffee = builders.groceryExtra({
            id: '05000000-0000-4000-8000-000000000021',
            name: 'Coffee',
            normalizedKey: 'coffee',
            checked: false,
          });
          groceryExtras.push({ ...coffee });
          if (!empty)
            groceryExtras.push({
              ...builders.groceryExtra({
                id: '05000000-0000-4000-8000-000000000022',
                name: 'Tea',
                normalizedKey: 'tea',
                checked: false,
              }),
            });
          await page.reload();
          await page.getByTestId('grocery-tab').click();
          const checklist = page.getByTestId('grocery-checklist');
          const close = checklist.getByRole('button', {
            name: appLocale === 'en' ? 'Close grocery list' : 'Fermer la liste de courses',
          });
          await close.click();
          await expect(checklist).toHaveCount(0);
          await page.getByTestId('next-week').click();
          await expect(page).toHaveURL(/weekOffset=1/);
          await page.getByTestId('grocery-tab').click();
          const check = page.locator(`[data-extra-id="${coffee.id}"]`).getByRole('checkbox');
          await check.focus();
          const scroll = checklist.locator('.overflow-y-auto').first();
          const before = await scroll.evaluate((element) => element.scrollTop);
          const saved = page.waitForResponse(
            (response) =>
              response.request().method() === 'PATCH' &&
              new URL(response.url()).pathname === `/api/grocery-extras/${coffee.id}`
          );
          await check.press(key);
          await saved;
          await expect(check).toHaveCount(0);
          const fallback = empty
            ? checklist.getByRole('heading', { level: 2 })
            : page
                .locator('[data-extra-id="05000000-0000-4000-8000-000000000022"]')
                .getByRole('checkbox');
          await expect(fallback).toBeFocused();
          expect(
            Math.abs((await scroll.evaluate((element) => element.scrollTop)) - before)
          ).toBeLessThanOrEqual(1);
        });
      }
    }
  });
}

test.describe('Grocery List — category reclassification', () => {
  test('failed category PATCH preserves the item and a successful retry survives reconciliation', async ({
    page,
  }) => {
    const { categoryOverrides } = await setupGroceryPage(page);
    let attempts = 0;
    await page.route('**/api/ingredients/beef/category', async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({ status: 500 });
      } else {
        await route.fallback();
      }
    });
    const source = page.getByTestId('aisle-section-Meat');
    await source.getByTestId('reclassify-btn').click();
    await page.getByTestId('section-option-Produce').click();
    await expect(source.getByTestId('reclassify-error')).toBeVisible();
    await expect(source.getByTestId('grocery-item-checkbox')).toHaveAttribute(
      'aria-checked',
      'false'
    );
    await expect(page.getByTestId('aisle-section-Produce')).toHaveCount(0);
    expect(categoryOverrides.beef).toBeUndefined();
    await expect(page.getByTestId('section-option-Produce')).toBeEnabled();
    await page.getByTestId('section-option-Produce').click();
    await expect(source).toHaveCount(0);
    await expect(
      page.getByTestId('aisle-section-Produce').getByTestId('grocery-item-checkbox')
    ).toHaveAttribute('aria-checked', 'false');
    expect(attempts).toBe(2);
    expect(categoryOverrides.beef).toBe('Produce');

    await page.reload();
    await page.getByTestId('grocery-tab').click();
    await expect(
      page.getByTestId('aisle-section-Produce').getByTestId('grocery-item-checkbox')
    ).toBeVisible();
    await expect(source).toHaveCount(0);
  });

  test('successful PATCH moves the item and the next schedule keeps the persisted section', async ({
    page,
  }) => {
    const { categoryOverrides } = await setupGroceryPage(page);
    await page.getByTestId('aisle-section-Meat').getByTestId('reclassify-btn').click();
    await page.getByTestId('section-option-Produce').click();

    await expect(page.getByTestId('aisle-section-Meat')).toHaveCount(0);
    await expect(
      page.getByTestId('aisle-section-Produce').getByTestId('grocery-item-checkbox')
    ).toBeVisible();
    expect(categoryOverrides.beef).toBe('Produce');

    await page.reload();
    await page.getByTestId('grocery-tab').click();
    await expect(page.getByTestId('aisle-section-Produce')).toBeVisible();
  });
});
