import { test, expect } from './fixtures';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';
import { assertCookbookVisualA11y } from './visual-a11y-contract';

const pdf = {
  name: 'supper.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-corrupt'),
};
test.describe('PDF import', () => {
  test.beforeEach(async ({ page }) => {
    const origin = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: origin }]);
    await setupCommonRoutes(page);
  });
  test('feature snapshot failure and stale disabled state cannot block PDF confirmation', async ({
    page,
  }) => {
    await page.route('**/api/feature-flags', (route) => route.abort());
    await page.goto('/capture');
    await page.getByTestId('import-recipe-file-input').setInputFiles(pdf);
    await expect(page.getByTestId('pdf-confirmation')).toBeVisible();
  });
  test('metadata is submitted once and acceptance returns Home without conversion', async ({
    page,
  }) => {
    let submissions = 0;
    let body = '';
    await page.route('**/api/recipes/capture-pdf', async (route) => {
      submissions++;
      body = route.request().postData() || '';
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: MOCK_IDS.RECIPE_LASAGNA } }),
      });
    });
    await page.goto('/capture');
    await expect(page.getByTestId('import-recipe-file-input')).toHaveAttribute('accept', /pdf/);
    await page.getByTestId('import-recipe-file-input').setInputFiles(pdf);
    await expect(page.getByTestId('pdf-confirmation')).toBeVisible();
    await expect(page.getByTestId('capture-cancel-btn')).toBeVisible();
    await expect(page.getByTestId('capture-cancel-btn')).toBeEnabled();
    await page.getByTestId('pdf-rating-3').click();
    await page.getByTestId('pdf-notes').fill('  less salt  ');
    await page.getByTestId('pdf-save').click();
    await expect(page).toHaveURL(/\/home/);
    expect(submissions).toBe(1);
    expect(body).toContain('name="file"');
    expect(body).toContain('less salt');
    expect(body).not.toContain('finishedDishImageIndex');
  });
  test('leaving and returning loses the draft; oversize is rejected locally', async ({ page }) => {
    await page.goto('/capture');
    await expect(page.getByTestId('import-recipe-file-input')).toHaveAttribute('accept', /pdf/);
    await page.getByTestId('import-recipe-file-input').setInputFiles(pdf);
    await expect(page.getByTestId('pdf-confirmation')).toBeVisible();
    await page.getByTestId('capture-cancel-btn').click();
    await expect(page).toHaveURL(/\/home/);
    await page.goto('/capture');
    await expect(page.getByTestId('pdf-confirmation')).toHaveCount(0);
    await page
      .getByTestId('import-recipe-file-input')
      .setInputFiles({ ...pdf, buffer: Buffer.alloc(20971521) });
    await expect(page.getByTestId('bundle-import-error')).toContainText(/20 MiB/);
  });
  test('a staged cold share is claimed once; a warm replacement owns its token', async ({
    page,
  }) => {
    await page.goto('/capture');
    await page.waitForFunction(() => Boolean(window.WfsPdfShare));
    const stage = async (name: string) =>
      page.evaluate(async (filename) => {
        const bridge = window.WfsPdfShare as unknown as { stage(file: File): Promise<string> };
        return bridge.stage(new File(['%PDF-corrupt'], filename, { type: 'application/pdf' }));
      }, name);
    const old = await stage('old.pdf');
    const token = await stage('new.pdf');
    await page.evaluate(async (stale) => {
      await window.WfsPdfShare?.discard(stale);
    }, old);
    await page.goto('/capture?share=' + token);
    await expect(page.getByTestId('pdf-confirmation')).toContainText('new.pdf');
    await page.reload();
    await expect(page.getByTestId('pdf-confirmation')).toHaveCount(0);
    await expect(page.getByTestId('pdf-share-error')).toContainText(/again/);
    const warm = await stage('warm.pdf');
    await page.goto('/capture?share=' + warm);
    await expect(page.getByTestId('pdf-confirmation')).toContainText('warm.pdf');
  });
  test('interruption while claiming a share cannot restore a draft', async ({ page }) => {
    await page.goto('/capture');
    await page.waitForFunction(() => Boolean(window.WfsPdfShare));
    await page.evaluate(() => {
      if (!window.WfsPdfShare) throw new Error('WfsPdfShare missing');
      window.WfsPdfShare.claim = async (token) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'hidden',
        });
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
        (window as unknown as { __pdfClaimSettled?: boolean }).__pdfClaimSettled = true;
        return {
          token,
          file: new File(['%PDF'], 'interrupted.pdf', { type: 'application/pdf' }),
        };
      };
      window.history.pushState(null, '', '/capture?share=interrupted');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __pdfClaimSettled?: boolean }).__pdfClaimSettled)
    );
    await expect(page.getByTestId('pdf-confirmation')).toHaveCount(0);
  });

  test('expired browser staging is cleaned and never restores a draft', async ({ page }) => {
    await page.goto('/capture');
    await page.waitForFunction(() => Boolean(window.WfsPdfShare));
    const token = await page.evaluate(async () => {
      const bridge = window.WfsPdfShare as unknown as { stage(file: File): Promise<string> };
      return bridge.stage(new File(['%PDF'], 'expired.pdf', { type: 'application/pdf' }));
    });
    await page.clock.setFixedTime(new Date('2026-05-04T12:11:00Z'));
    const restored = await page.evaluate(async (value) => {
      await window.WfsPdfShare?.cleanup?.();
      return (await window.WfsPdfShare?.claim(value)) !== null;
    }, token);
    expect(restored).toBe(false);
    await page.goto('/capture?share=' + token);
    await expect(page.getByTestId('pdf-confirmation')).toHaveCount(0);
    await expect(page.getByTestId('pdf-share-error')).toContainText(/again/);
  });

  for (const mode of ['standard', 'high'] as const) {
    const contrastLevel = mode === 'high' ? 'aaa' : 'aa';

    test(`PDF confirmation and share error satisfy ${contrastLevel.toUpperCase()} contract in ${mode} mode`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/profile');
      await expect(page.getByTestId('selected-member-name')).toHaveText('Alex');
      if (mode === 'high') {
        const save = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/family/${MOCK_IDS.MEMBER_ALEX}/preferences`) &&
            r.request().method() === 'PUT'
        );
        await page.getByTestId('contrast-switch').click();
        await save;
      }
      await expect(page.locator('html')).toHaveAttribute('data-contrast', mode);

      await page.goto('/capture');
      await page.getByTestId('import-recipe-file-input').setInputFiles(pdf);
      await expect(page.getByTestId('pdf-confirmation')).toBeVisible();
      await page.getByTestId('pdf-rating-2').click();
      await page.getByTestId('pdf-notes').fill('Less salt, extra lemon');
      await assertCookbookVisualA11y(page, { contrastLevel });

      await page.goto('/capture?pdfShareError=1');
      await expect(page.getByTestId('pdf-share-error')).toBeVisible();
      await assertCookbookVisualA11y(page, { contrastLevel });
    });
  }

  test('OS prefers-contrast: more enforces High Contrast AAA on PDF confirmation', async ({
    page,
  }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto('/capture');
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
    await page.getByTestId('import-recipe-file-input').setInputFiles(pdf);
    await expect(page.getByTestId('pdf-confirmation')).toBeVisible();
    await assertCookbookVisualA11y(page, { contrastLevel: 'aaa' });
  });
});
