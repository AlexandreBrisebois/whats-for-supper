import { test, expect } from './fixtures';
import { waitForAnimationsToSettle } from './helpers/animations';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';

async function authenticateAsAlex(page: Parameters<typeof setupCommonRoutes>[0]) {
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
}

test.describe('Adaptive AI Tiers', () => {
  test('active tier preserves AI-first capture, Home subtitle, and Settings reading controls', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateAsAlex(page);
    await setupCommonRoutes(page, undefined, {
      aiStatus: 'active',
    } as never);

    await page.goto('/');
    await expect(page.getByTestId('quick-capture-trigger')).toContainText(
      'Snap, paste, upload, or describe'
    );

    await page.goto('/profile/settings');
    await expect(page.getByTestId('ai-reading-settings-section')).toBeVisible();
    await expect(page.getByTestId('capture-pace-section')).toBeVisible();
    await expect(page.getByTestId('ai-reading-fill-unfinished')).toBeVisible();
    await expect(page.getByTestId('ai-reading-settings-section')).not.toContainText(
      /search index|embeddings/i
    );
  });

  test('unconfigured tier omits AI reading and capture pace settings and adapts Home subtitle', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateAsAlex(page);
    await setupCommonRoutes(page, undefined, {
      aiStatus: 'unconfigured',
    } as never);

    await page.goto('/');
    const trigger = page.getByTestId('quick-capture-trigger');
    await expect(trigger).toBeVisible();
    await expect(trigger).not.toContainText(/describe/i);

    await page.goto('/profile/settings');
    await expect(page.getByTestId('settings-content')).toBeVisible();
    await expect(page.getByTestId('ai-reading-settings-section')).toHaveCount(0);
    await expect(page.getByTestId('capture-pace-section')).toHaveCount(0);
  });

  test('paused tier shows contextual notice on /capture, zero global Home banner, and resumes via Settings Check again', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateAsAlex(page);
    await setupCommonRoutes(page, undefined, {
      aiStatus: 'paused',
      aiPausedReason: 'limit_reached',
    } as never);

    await page.goto('/');
    await expect(page.getByTestId('quick-capture-trigger')).not.toContainText(/describe/i);
    await expect(page.getByTestId('ai-reading-settings-section')).toHaveCount(0);

    await page.goto('/capture');
    await expect(page.getByTestId('paused-ai-capture-notice')).toBeVisible();

    await page.goto('/profile/settings');
    const aiSection = page.getByTestId('ai-reading-settings-section');
    await expect(aiSection).toBeVisible();
    await expect(aiSection).toContainText('Recipe Assistant');

    const checkReq = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname === '/api/settings/ai-status/check'
    );
    await page.getByTestId('ai-reading-check-again').click();
    await checkReq;

    await expect(page.getByTestId('ai-reading-fill-unfinished')).toBeVisible();
  });

  test('320px EN/FR reflow and AA/AAA visual a11y pass on Settings', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await authenticateAsAlex(page);
    await setupCommonRoutes(page, undefined, {
      aiStatus: 'paused',
      aiPausedReason: 'limit_reached',
    } as never);

    await page.goto('/profile/settings');
    await waitForAnimationsToSettle(page);
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="ai-reading-settings-section"]',
      contrastLevel: 'aa',
    });

    await page.addInitScript(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="ai-reading-settings-section"]',
      contrastLevel: 'aaa',
    });

    await page.evaluate(() => {
      localStorage.setItem('wfs-locale', 'fr');
    });
    await page.reload();
    await waitForAnimationsToSettle(page);
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="ai-reading-settings-section"]',
      contrastLevel: 'aa',
    });
  });
});
