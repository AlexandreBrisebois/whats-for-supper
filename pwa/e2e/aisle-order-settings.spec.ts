import { test, expect } from './fixtures';
import { MOCK_IDS, builders, mockSseWithConnectedSchedule, setupCommonRoutes } from './mock-api';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { DEFAULT_AISLE_ORDER } from '../src/lib/grocery/aisleOrder';

test.describe('Grocery List — store aisle order', () => {
  test('opens reorder sheet from icon-only GroceryListHeader trigger, drag-slides aisles without swapping, preserves checked items, resets to default, and passes AA/AAA visual a11y', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    for (const origin of [
      baseUrl,
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://pwa.wfs.localhost',
    ]) {
      await page
        .context()
        .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: origin }]);
    }

    const { groceryRows } = await setupCommonRoutes(page);

    const snapshot = {
      ...builders.scheduleDays(),
      groceryItems: builders.groceryItems(['Tomato', 'Salami']).map((row, index) => ({
        ...row,
        section: index === 0 ? 'Produce' : 'Deli',
        recipeIds: [MOCK_IDS.RECIPE_LASAGNA],
      })),
    };
    const firstDay = snapshot.days[0];
    if (!firstDay) throw new Error('Expected first schedule day');
    firstDay.plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({
        id: MOCK_IDS.RECIPE_LASAGNA,
        name: 'Family lasagna',
      }),
      status: 0,
    });
    groceryRows.decorate(snapshot);

    await page.route(
      (url) => url.pathname === '/api/schedule',
      (route) => route.fulfill({ json: { data: snapshot } })
    );
    await mockSseWithConnectedSchedule(
      page,
      snapshot as unknown as Parameters<typeof mockSseWithConnectedSchedule>[1]
    );

    // Open Planner -> Grocery tab.
    await page.goto('/planner?tab=grocery');
    await page.getByTestId('grocery-tab').click();

    const grocerySections = page.locator('[data-testid^="aisle-section-"]');
    await expect(grocerySections).toHaveCount(2);
    await expect(grocerySections.nth(0)).toHaveAttribute('data-testid', 'aisle-section-Produce');
    await expect(grocerySections.nth(1)).toHaveAttribute('data-testid', 'aisle-section-Deli');

    // Check Tomato before reordering aisles so we prove checked state survives re-sort.
    const produceHeader = page.getByTestId('aisle-section-Produce').getByRole('button').first();
    const tomatoRow = page
      .locator('[data-testid="aisle-section-Produce"]')
      .getByRole('checkbox', { name: /Tomato/i });
    await tomatoRow.click();
    await expect(produceHeader).toHaveAttribute('aria-expanded', 'false');
    await produceHeader.click();
    await expect(produceHeader).toHaveAttribute('aria-expanded', 'true');
    await expect(tomatoRow).toHaveAttribute('aria-checked', 'true');

    // Verify icon-only Store aisle order trigger ("48x48", no visible text word).
    const trigger = page.getByTestId('grocery-aisle-order-trigger');
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveText('');
    await expect(trigger).toHaveAccessibleName('Store aisle order');
    await trigger.click();

    const sheet = page.getByTestId('aisle-order-sheet');
    await expect(sheet).toBeVisible();

    const rows = sheet.locator('[data-testid^="aisle-order-row-"]');
    await expect(rows).toHaveCount(DEFAULT_AISLE_ORDER.length);
    await expect(rows.nth(0)).toHaveAttribute('data-testid', 'aisle-order-row-Produce');
    await expect(rows.nth(1)).toHaveAttribute('data-testid', 'aisle-order-row-Deli');
    await expect(sheet.getByTestId('aisle-order-reset')).toBeDisabled();

    // Verify Standard AA and High Contrast AAA on the sheet.
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="aisle-order-sheet"]',
      contrastLevel: 'aa',
    });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="aisle-order-sheet"]',
      contrastLevel: 'aaa',
    });
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
    });

    // Hold-to-drag Produce (index 0) down to Meat (index 3): slides Deli, Bakery, Meat up (never swaps).
    const dragHandle = sheet.getByTestId('aisle-order-drag-handle-Produce');
    const targetRow = sheet.getByTestId('aisle-order-row-Meat');
    const handleBox = await dragHandle.boundingBox();
    const targetBox = await targetRow.boundingBox();
    expect(handleBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    const savePromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname === '/api/settings/aisle_order' &&
        res.ok()
    );

    await page.mouse.move(
      handleBox!.x + handleBox!.width / 2,
      handleBox!.y + handleBox!.height / 2
    );
    await page.mouse.down();
    await page.waitForTimeout(320);
    await expect(dragHandle).toHaveAttribute('data-grabbed', 'true');
    await page.mouse.move(
      targetBox!.x + targetBox!.width / 2,
      targetBox!.y + targetBox!.height / 2,
      { steps: 6 }
    );
    await page.mouse.up();

    const saveResponse = await savePromise;
    expect(saveResponse.request().postDataJSON()).toEqual({
      key: 'aisle_order',
      value: {
        sections: ['Deli', 'Bakery', 'Meat', 'Produce', ...DEFAULT_AISLE_ORDER.slice(4)],
      },
    });

    await expect(sheet.getByTestId('aisle-order-status')).toContainText('Saved');
    await expect(rows.nth(0)).toHaveAttribute('data-testid', 'aisle-order-row-Deli');
    await expect(rows.nth(1)).toHaveAttribute('data-testid', 'aisle-order-row-Bakery');
    await expect(rows.nth(2)).toHaveAttribute('data-testid', 'aisle-order-row-Meat');
    await expect(rows.nth(3)).toHaveAttribute('data-testid', 'aisle-order-row-Produce');
    await expect(sheet.getByTestId('aisle-order-reset')).toBeEnabled();

    // Close sheet with Done and confirm live Grocery List re-sort without losing checked Tomato.
    await sheet.getByTestId('aisle-order-done').click();
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();

    await expect(grocerySections.nth(0)).toHaveAttribute('data-testid', 'aisle-section-Deli');
    await expect(grocerySections.nth(1)).toHaveAttribute('data-testid', 'aisle-section-Produce');
    await expect(
      page
        .locator('[data-testid="aisle-section-Produce"]')
        .getByRole('checkbox', { name: /Tomato/i })
    ).toHaveAttribute('aria-checked', 'true');

    // Re-open sheet and reset to default order.
    await trigger.click();
    await expect(sheet).toBeVisible();
    await expect(rows.nth(0)).toHaveAttribute('data-testid', 'aisle-order-row-Deli');

    const resetPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname === '/api/settings/aisle_order' &&
        res.ok()
    );
    await sheet.getByTestId('aisle-order-reset').click();
    const resetResponse = await resetPromise;
    expect(resetResponse.request().postDataJSON()).toEqual({
      key: 'aisle_order',
      value: { sections: DEFAULT_AISLE_ORDER },
    });

    await expect(rows.nth(0)).toHaveAttribute('data-testid', 'aisle-order-row-Produce');
    await expect(rows.nth(1)).toHaveAttribute('data-testid', 'aisle-order-row-Deli');
    await expect(sheet.getByTestId('aisle-order-reset')).toBeDisabled();

    await sheet.getByTestId('aisle-order-done').click();
    await expect(grocerySections.nth(0)).toHaveAttribute('data-testid', 'aisle-section-Produce');
    await expect(grocerySections.nth(1)).toHaveAttribute('data-testid', 'aisle-section-Deli');

    // Confirm Profile Settings no longer renders aisle-order settings.
    await page.goto('/profile/settings');
    await expect(page.getByTestId('settings-content')).toBeVisible();
    await expect(page.getByTestId('aisle-order-settings')).toHaveCount(0);
  });
});
