import { test, expect } from './fixtures';
import { setupGroceryPage } from './grocery-helpers';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test.describe('Grocery List — PATCH failure behaviour', () => {
  test('PATCH failure → single item reverts, no global spinner', async ({ page }) => {
    await setupGroceryPage(page);

    // Override the per-item grocery PATCH endpoint to fail
    await page.route('**/api/schedule/*/grocery/item**', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      await route.fulfill({ status: 500, body: 'Internal Server Error' });
    });

    // Find the first grocery item checkbox
    const firstItem = page.getByTestId('grocery-item-checkbox').first();
    await expect(firstItem).toBeVisible({ timeout: 5_000 });

    // Capture the item name before toggling
    const itemName = await firstItem.getAttribute('data-item-name');
    expect(itemName).toBeTruthy();

    // Click to toggle — optimistic update fires immediately
    await firstItem.click();

    // After the PATCH fails, the item should revert (not remain checked)
    // The item should NOT be in a checked/line-through state
    await expect(firstItem.getByTestId('grocery-item-label')).not.toHaveClass(/line-through/, {
      timeout: 3_000,
    });

    // A per-item error indicator should appear on the reverted item
    await expect(firstItem.getByTestId('grocery-item-error')).toBeVisible({ timeout: 3_000 });

    // No global spinner (Loader2) should be present anywhere in the checklist
    // The old isSaving pattern used a Loader2 icon on every item — verify it's gone
    const checklist = page.getByTestId('grocery-checklist');
    await expect(checklist.locator('[class*="animate-spin"]')).toHaveCount(0);

    // Other items should remain interactive (not disabled)
    const allItems = page.getByTestId('grocery-item-checkbox');
    const count = await allItems.count();
    for (let i = 1; i < count; i++) {
      await expect(allItems.nth(i)).not.toBeDisabled();
    }
  });
});
