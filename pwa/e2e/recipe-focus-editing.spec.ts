import { test, expect } from './fixtures';
import { setupCommonRoutes, builders, MOCK_IDS } from './mock-api';

test('edits recipe focus tags with vegetarian guard and persists across reload', async ({
  page,
}) => {
  const id = MOCK_IDS.RECIPE_LASAGNA;
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await setupCommonRoutes(page, builders.deploymentCalendar({ today: '2026-05-04' }), {
    sseMode: 'connected-once',
  });

  await page.goto(`/recipes?open=${id}`);
  await page.getByTestId('action-gear-menu').click();
  await page.getByRole('button', { name: 'Edit' }).click();

  await page.getByTestId('recipe-edit-focus-pill-fish').click();
  await page.getByTestId('recipe-edit-focus-pill-pasta').click();

  const patchInitial = page.waitForRequest(
    (req) => req.method() === 'PATCH' && new URL(req.url()).pathname === `/api/recipes/${id}`
  );
  await page.getByRole('button', { name: 'Save changes' }).click();
  const initialReq = await patchInitial;
  expect(initialReq.postDataJSON()).toMatchObject({ focuses: ['fish', 'pasta'] });
  await expect(page.getByTestId('recipe-edit-name-input')).toHaveCount(0);

  await page.reload();
  await page.getByTestId('action-gear-menu').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByTestId('recipe-edit-focus-pill-fish')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByTestId('recipe-edit-focus-pill-pasta')).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  await page.getByTestId('recipe-edit-vegetarian-toggle').click();
  for (const nonVeg of ['beef', 'poultry', 'pork', 'fish']) {
    const chip = page.getByTestId(`recipe-edit-focus-pill-${nonVeg}`);
    await expect(chip).toBeDisabled();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
  }
  const pastaChip = page.getByTestId('recipe-edit-focus-pill-pasta');
  await expect(pastaChip).toBeEnabled();
  await expect(pastaChip).toHaveAttribute('aria-pressed', 'true');

  const patchVeg = page.waitForRequest(
    (req) => req.method() === 'PATCH' && new URL(req.url()).pathname === `/api/recipes/${id}`
  );
  await page.getByRole('button', { name: 'Save changes' }).click();
  const vegReq = await patchVeg;
  expect(vegReq.postDataJSON()).toMatchObject({ isVegetarian: true, focuses: ['pasta'] });
  await expect(page.getByTestId('recipe-edit-name-input')).toHaveCount(0);

  await page.reload();
  await page.getByTestId('action-gear-menu').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByTestId('recipe-edit-vegetarian-toggle')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByTestId('recipe-edit-focus-pill-fish')).toBeDisabled();
  await expect(page.getByTestId('recipe-edit-focus-pill-pasta')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
});
