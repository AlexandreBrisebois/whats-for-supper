import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

test.describe('High-Fidelity Sharing Round-trip', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);
  });

  test('Share download and /capture bundle import round-trip preserves structured recipe preview', async ({
    page,
  }) => {
    const recipeId = MOCK_IDS.RECIPE_BACKUP;
    const recipeName = 'Fidelity Backup Lasagna';

    await page.route(`**/api/recipes/${recipeId}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipe: builders.recipe({
            id: recipeId,
            name: recipeName,
            notes: 'These are secret backup notes.',
            rating: 3,
            recipeInstructions: [
              {
                '@type': 'HowToSection',
                name: 'The Base',
                itemListElement: [{ '@type': 'HowToStep', text: 'Mix the flour and eggs.' }],
              },
              {
                '@type': 'HowToSection',
                name: 'The Filling',
                itemListElement: [{ '@type': 'HowToStep', text: 'Add ricotta and spinach.' }],
              },
            ] as any,
          }),
        }),
      });
    });

    await page.route(`**/api/recipes/${recipeId}/share`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          builders.recipeShareBundle({
            recipe: {
              name: recipeName,
              ingredients: ['Pasta', 'Spinach'],
              instructions: [
                {
                  name: 'The Base',
                  itemListElement: [{ text: 'Mix the flour and eggs.' }],
                },
                {
                  name: 'The Filling',
                  itemListElement: [{ text: 'Add ricotta and spinach.' }],
                },
              ],
              notes: 'These are secret backup notes.',
              rating: 3,
              isSynthesized: true,
            } as any,
          })
        ),
      });
    });

    await page.goto(`/recipes?open=${recipeId}`);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('recipe-share-btn').click();
    const download = await downloadPromise;
    const downloadPath = await download.path();

    await page.goto('/capture');
    await page.getByTestId('import-recipe-file-input').setInputFiles(downloadPath);

    await expect(page.getByTestId('bundle-preview-card')).toBeVisible();
    await expect(page.getByTestId('bundle-preview-name')).toContainText(recipeName);
    await expect(page.getByTestId('bundle-preview-synthesis-badge')).toHaveCount(0);
    await expect(page.getByTestId('bundle-preview-steps-toggle')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    await page.getByTestId('bundle-preview-steps-toggle').click();
    await expect(page.getByTestId('bundle-preview-steps-toggle')).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    await expect(page.getByTestId('bundle-preview-section-title').nth(0)).toContainText('The Base');
    await expect(page.getByTestId('bundle-preview-step-text').nth(0)).toContainText(
      'Mix the flour and eggs.'
    );
    await expect(page.getByTestId('bundle-preview-section-title').nth(1)).toContainText(
      'The Filling'
    );
    await expect(page.getByTestId('bundle-preview-step-text').nth(1)).toContainText(
      'Add ricotta and spinach.'
    );

    await expect(page.getByTestId('bundle-notes-input')).toHaveValue(
      'These are secret backup notes.'
    );
    await expect(page.getByTestId('bundle-rating-3')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('accept-bundle-btn').click();
    await expect(page).toHaveURL(/\/home/, { timeout: 10_000 });
    await expect(page.getByTestId('bundle-import-success')).toHaveCount(0);
  });
});
