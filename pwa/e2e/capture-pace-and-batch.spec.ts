import { test, expect } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import { waitForAnimationsToSettle } from './helpers/animations';
import { builders, MOCK_IDS, setupCommonRoutes } from './mock-api';
import { assertCookbookVisualA11y } from './visual-a11y-contract';

const TINY_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03,
  0x03, 0x03, 0x03, 0x04, 0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
  0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d, 0x0e, 0x12, 0x10, 0x0d,
  0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10, 0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f,
  0x17, 0x18, 0x16, 0x14, 0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xd9,
]);

test.describe('Capture pace, rapid scan & overnight batch queue', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX, { baseUrl: baseURL });
  });

  test('(a) rapid scan in No rush saves 3 cards without leaving /capture, flushes once on ×, and lands on calm Home queue bar', async ({
    page,
  }) => {
    const mock = await setupCommonRoutes(page);

    await page.goto('/capture');

    for (let i = 1; i <= 3; i++) {
      await page.getByTestId('capture-gallery-input').setInputFiles({
        name: `card-${i}.jpg`,
        mimeType: 'image/jpeg',
        buffer: TINY_JPEG_BYTES,
      });
      await expect(page.getByTestId('capture-photos-count')).toBeVisible();
      const noRushCheckbox = page.getByTestId('capture-no-rush-checkbox');
      await expect(noRushCheckbox).toBeChecked();
      if (i === 1) {
        await expect(page.getByTestId('capture-no-rush-hint')).toBeVisible();
      }
      await page.getByTestId('capture-add-another-btn').click();
      await expect(page.getByTestId('capture-saved-count')).toHaveText(
        i === 1 ? '1 saved' : `${i} saved`
      );
      await expect(page).toHaveURL(/\/capture/);
    }

    expect(mock.captureState.getRecordedCaptures()).toHaveLength(3);
    expect(
      mock.captureState.getRecordedCaptures().every((c) => c.processingPace === 'economy')
    ).toBe(true);
    expect(mock.captureState.getBatchFlushCalls()).toBe(0);

    const flushPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith('/api/captures/batch/flush') &&
        res.request().method() === 'POST'
    );
    await page.getByTestId('capture-cancel-btn').click();
    const flushRes = await flushPromise;
    expect(flushRes.status()).toBe(202);
    expect(mock.captureState.getBatchFlushCalls()).toBe(1);

    await expect(page).toHaveURL(/\/home/);
    const bar = page.getByTestId('capture-activity-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('3 recipes queued');
    await expect(bar).toContainText('Usually ready overnight');
    await expect(page.getByTestId('capture-activity-progress')).toHaveCount(0);
    await expect(bar.locator('.animate-spin, .animate-ping, .animate-pulse')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('capture-activity-bar')).toContainText('3 recipes queued');

    const homeText = (await page.locator('body').innerText()) ?? '';
    expect(homeText).not.toMatch(/batches\/|gemini-|workflowInstance|\$|%/i);
    expect(homeText).not.toContain(MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01);
  });

  test('(b) Home queue sheet shows thumbnails only for imageCount > 0, flushes collecting items, handles 409 + retry on Process now, and clears on ready', async ({
    page,
  }) => {
    let force409 = true;
    const wfCollecting = MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01;
    const wfSubmitted = MOCK_IDS.CAPTURE_BATCH_WORKFLOW_02;

    const mock = await setupCommonRoutes(page, undefined, {
      captureActivity: [
        builders.captureActivityItem({
          id: wfCollecting,
          workflowInstanceId: wfCollecting,
          recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_01,
          stage: 'queued_batch',
          batchSubstate: 'collecting',
          canProcessNow: true,
          imageCount: 2,
          title: 'Grandma’s Tourtière',
          sourceType: 'photos',
        }),
        builders.captureActivityItem({
          id: wfSubmitted,
          workflowInstanceId: wfSubmitted,
          recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_02,
          stage: 'queued_batch',
          batchSubstate: 'submitted',
          canProcessNow: true,
          imageCount: 0,
          title: 'Maple Glazed Salmon',
          sourceWorkflowId: 'url-import',
          sourceType: 'url',
        }),
      ],
      processNowStatus: (id) => (force409 && id === wfCollecting ? 409 : undefined),
    });

    await page.goto('/home');
    await page.getByTestId('capture-activity-bar').click();

    const sheet = page.getByTestId('capture-activity-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId('queued-batch-group')).toBeVisible();

    await expect(page.getByTestId(`queued-batch-substate-${wfCollecting}`)).toHaveText(
      'Waiting for next batch'
    );
    await expect(page.getByTestId(`queued-batch-substate-${wfSubmitted}`)).toHaveText(
      'Sent for background processing · Up to 24h'
    );
    await expect(
      page.getByTestId(`queued-batch-thumb-${MOCK_IDS.CAPTURE_BATCH_RECIPE_01}`)
    ).toBeVisible();
    await expect(
      page.getByTestId(`queued-batch-thumb-${MOCK_IDS.CAPTURE_BATCH_RECIPE_02}`)
    ).toHaveCount(0);

    const flushResPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith('/api/captures/batch/flush') &&
        res.request().method() === 'POST'
    );
    await page.getByTestId('action-start-overnight-run').click();
    expect((await flushResPromise).status()).toBe(202);
    await expect(page.getByTestId(`queued-batch-substate-${wfCollecting}`)).toHaveText(
      'Sent for background processing · Up to 24h'
    );
    await expect(page.getByTestId('action-start-overnight-run')).toHaveCount(0);

    await page.getByTestId(`action-process-now-${wfCollecting}`).click();
    const errorAlert = page.getByTestId(`process-now-error-${wfCollecting}`);
    await expect(errorAlert).toBeVisible();
    await expect(errorAlert).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId(`queued-batch-row-${wfCollecting}`)).toBeVisible();

    force409 = false;
    const processNowPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith(`/api/captures/${wfCollecting}/process-now`) &&
        res.request().method() === 'POST'
    );
    await page.getByTestId(`action-process-now-${wfCollecting}`).click();
    expect((await processNowPromise).status()).toBe(202);
    await expect(page.getByTestId(`activity-preparing-${wfCollecting}`)).toBeVisible();

    mock.captureState.markCaptureReady(wfCollecting);
    mock.captureState.markCaptureReady(wfSubmitted);
    await page.getByTestId('capture-activity-sheet-close').click();
    await page.reload();
    await expect(page.getByTestId('capture-activity-bar')).toHaveCount(0);
  });

  test('(c) mixed live and queued captures keep Hearth progress bar with Garden footer', async ({
    page,
  }) => {
    await setupCommonRoutes(page, undefined, {
      captureActivity: [
        builders.captureActivityItem({
          id: MOCK_IDS.CAPTURE_ACTIVE_WORKFLOW_01,
          workflowInstanceId: MOCK_IDS.CAPTURE_ACTIVE_WORKFLOW_01,
          recipeId: MOCK_IDS.CAPTURE_ACTIVE_RECIPE_01,
          stage: 'preparing',
          batchSubstate: null,
          canProcessNow: false,
          imageCount: 1,
          title: 'Weeknight Ramen',
          stepName: 'extract_recipe',
          stepLabel: 'Reading recipe',
        }),
        builders.captureActivityItem({
          id: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
          workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
          recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_01,
          stage: 'queued_batch',
          batchSubstate: 'collecting',
          canProcessNow: true,
          imageCount: 1,
          title: 'Tourtière',
        }),
        builders.captureActivityItem({
          id: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_02,
          workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_02,
          recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_02,
          stage: 'queued_batch',
          batchSubstate: 'submitted',
          canProcessNow: true,
          imageCount: 0,
          title: 'Salmon',
        }),
      ],
    });

    await page.goto('/home');
    const bar = page.getByTestId('capture-activity-bar');
    await expect(bar).toBeVisible();
    await expect(page.getByTestId('capture-activity-progress')).toBeVisible();
    const footer = page.getByTestId('capture-activity-queued-footer');
    await expect(footer).toBeVisible();
    await expect(footer).toContainText('2 queued overnight · Usually ready by morning');
  });

  test('(d) Settings Capture speed auto-saves, reverts with Retry on failure, and unchecking No rush on /capture sends fast', async ({
    page,
  }) => {
    let failPut = false;
    const mock = await setupCommonRoutes(page, undefined, {
      capturePacePutFailure: () => failPut,
    });

    await page.goto('/profile/settings');
    const paceSection = page.getByTestId('capture-pace-section');
    await expect(paceSection).toBeVisible();
    await expect(page.getByTestId('capture-pace-economy')).toHaveAttribute('aria-pressed', 'true');

    const ordering = await page.evaluate(() => {
      const portions = document.querySelector('[data-testid="usual-portions-section"]');
      const pace = document.querySelector('[data-testid="capture-pace-section"]');
      const search = document.querySelector('[data-testid="search-index-section"]');
      if (!portions || !pace || !search) return false;
      return (
        Boolean(portions.compareDocumentPosition(pace) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        Boolean(pace.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING)
      );
    });
    expect(ordering).toBe(true);

    const putReqPromise = page.waitForRequest(
      (req) =>
        new URL(req.url()).pathname.endsWith('/api/settings/capture-pace') && req.method() === 'PUT'
    );
    await page.getByTestId('capture-pace-fast').click();
    const putReq = await putReqPromise;
    expect(putReq.postDataJSON()).toEqual({ pace: 'fast' });
    await expect(page.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'true');

    failPut = true;
    await page.getByTestId('capture-pace-economy').click();
    const saveError = page.getByTestId('capture-pace-save-error');
    await expect(saveError).toBeVisible();
    await expect(saveError).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'true');

    failPut = false;
    await page.getByTestId('capture-pace-save-retry').click();
    await expect(page.getByTestId('capture-pace-economy')).toHaveAttribute('aria-pressed', 'true');

    await page.goto('/capture');
    await page.getByTestId('capture-gallery-input').setInputFiles({
      name: 'tonight-dinner.jpg',
      mimeType: 'image/jpeg',
      buffer: TINY_JPEG_BYTES,
    });
    await expect(page.getByTestId('capture-photos-count')).toBeVisible();
    const noRush = page.getByTestId('capture-no-rush-checkbox');
    await expect(noRush).toBeChecked();
    await expect(page.getByTestId('capture-no-rush-hint')).toBeVisible();

    await noRush.uncheck();
    await expect(noRush).not.toBeChecked();

    await page.getByTestId('capture-save-btn').click();
    await expect(page).toHaveURL(/\/home/);

    const recorded = mock.captureState.getRecordedCaptures();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.processingPace).toBe('fast');
  });

  test('(d-demo) Settings Capture speed shows Demo Mode honesty note and saves with X-Demo-Generation', async ({
    page,
  }) => {
    await setupCommonRoutes(page, undefined, {
      demoMode: true,
      demoGeneration: () => '11111111-1111-4111-8111-111111111111',
    });

    await page.goto('/profile/settings');
    await expect(page.getByTestId('capture-pace-demo-note')).toBeVisible();
    await expect(page.getByTestId('capture-pace-economy')).toHaveAttribute('aria-pressed', 'true');

    const putPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname.endsWith('/api/settings/capture-pace') &&
        res.request().method() === 'PUT'
    );
    await page.getByTestId('capture-pace-fast').click();
    const putRes = await putPromise;
    expect(putRes.status()).toBe(200);
    await expect(page.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'true');
  });

  test('(e) Recipe Detail queues hero refresh, supports ETag/304, and refreshes image on hero_updated SSE', async ({
    page,
  }) => {
    const recipeId = MOCK_IDS.RECIPE_LASAGNA;
    const mock = await setupCommonRoutes(page);

    const recipe = builders.recipe({
      id: recipeId,
      name: 'Sunday Lasagna',
      imageUrl: `/api/recipes/${recipeId}/hero`,
      isReady: true,
    });
    await page.route(
      (url) => url.pathname === '/api/recipes',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipes: [recipe],
            updatedAt: '2026-12-16T10:00:00Z',
            pagination: { page: 1, limit: 20, total: 1 },
          }),
        });
      }
    );
    await page.route(`**/api/recipes/${recipeId}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ recipe, updatedAt: '2026-12-16T10:00:00Z' }),
      });
    });

    await page.goto('/recipes');
    const heroCheck = await page.evaluate(async (id) => {
      const first = await fetch(`/api/recipes/${id}/hero`);
      const etag = first.headers.get('etag');
      const cacheControl = first.headers.get('cache-control');
      const second = await fetch(`/api/recipes/${id}/hero`, {
        headers: etag ? { 'If-None-Match': etag } : {},
      });
      return {
        firstStatus: first.status,
        etag,
        cacheControl,
        secondStatus: second.status,
      };
    }, recipeId);
    expect(heroCheck.firstStatus).toBe(200);
    expect(heroCheck.etag).toBeTruthy();
    expect(heroCheck.cacheControl).toContain('must-revalidate');
    expect(heroCheck.secondStatus).toBe(304);

    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Sunday Lasagna');
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();

    const regenBtn = page.getByTestId('hero-action-regenerate');
    await regenBtn.click();

    await expect(page.getByTestId('hero-refresh-queued-banner')).toContainText(
      'Hero refresh queued · Updates within 24h'
    );
    await expect(regenBtn).toBeDisabled();
    await expect(regenBtn).toContainText('Queued');
    expect(mock.captureState.getHeroRegenerateRequests()).toContain(recipeId);

    const heroImg = page.getByTestId('recipe-detail-hero').locator('img');
    const beforeSrc = await heroImg.getAttribute('src');

    await mock.captureState.emitHeroUpdated(recipeId, '"hero-v2"');

    await expect(page.getByTestId('hero-refresh-queued-banner')).toHaveCount(0);
    await expect.poll(async () => heroImg.getAttribute('src')).not.toBe(beforeSrc);
    expect(await heroImg.getAttribute('src')).toContain('v=');
  });

  for (const mode of ['standard', 'high'] as const) {
    const contrastLevel = mode === 'high' ? 'aaa' : 'aa';

    test(`(f) AA/AAA, 320px & 200% zoom, EN/FR reflow & focus return (${mode})`, async ({
      page,
    }) => {
      const locale = mode === 'high' ? 'fr' : 'en';
      await setupCommonRoutes(page, undefined, {
        capturePace: 'economy',
        captureActivity: [
          builders.captureActivityItem({
            id: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
            workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
            recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_01,
            stage: 'queued_batch',
            batchSubstate: 'collecting',
            canProcessNow: true,
            imageCount: 1,
            title: 'Tourtière de grand-maman',
          }),
          builders.captureActivityItem({
            id: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_02,
            workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_02,
            recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_02,
            stage: 'queued_batch',
            batchSubstate: 'submitted',
            canProcessNow: true,
            imageCount: 0,
            title: 'Saumon à l’érable',
          }),
        ],
      });

      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto('/profile');
      await expect(page.getByTestId('selected-member-name')).toHaveText('Alex');

      const contrastSave = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/family/${MOCK_IDS.MEMBER_ALEX}/preferences`) &&
          r.request().method() === 'PUT'
      );
      await page.getByTestId(`contrast-btn-${mode}`).click();
      await contrastSave;

      if (locale === 'fr') {
        const langSave = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/family/${MOCK_IDS.MEMBER_ALEX}/preferences`) &&
            r.request().method() === 'PUT'
        );
        await page.getByTestId('locale-btn-fr').click();
        await langSave;
      }

      await page.goto('/home');
      const bar = page.getByTestId('capture-activity-bar');
      await expect(bar).toBeVisible();
      await waitForAnimationsToSettle(page);
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="capture-activity-bar"]',
        contrastLevel,
      });

      await bar.click();
      const sheet = page.getByTestId('capture-activity-sheet');
      await expect(sheet).toBeVisible();
      await waitForAnimationsToSettle(page);
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="capture-activity-sheet"]',
        contrastLevel,
      });

      await page.getByTestId('capture-activity-sheet-close').click();
      await expect(sheet).toHaveCount(0);
      await expect(bar).toBeFocused();

      await page.goto('/capture');
      await page.getByTestId('capture-gallery-input').setInputFiles({
        name: 'a11y-card.jpg',
        mimeType: 'image/jpeg',
        buffer: TINY_JPEG_BYTES,
      });
      await expect(page.getByTestId('capture-save-dock')).toBeVisible();
      await waitForAnimationsToSettle(page);
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="capture-save-dock"]',
        contrastLevel,
      });

      await page.goto('/profile/settings');
      await expect(page.getByTestId('capture-pace-section')).toBeVisible();
      await waitForAnimationsToSettle(page);
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="capture-pace-section"]',
        contrastLevel,
      });

      await page.setViewportSize({ width: 640, height: 480 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      const settingsOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(settingsOverflow).toBe(false);

      await page.goto('/home');
      await expect(page.getByTestId('capture-activity-bar')).toBeVisible();
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      const homeOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(homeOverflow).toBe(false);
    });
  }

  test('(f-mixed) mixed Home bar passes AA and AAA visual a11y', async ({ page }) => {
    await setupCommonRoutes(page, undefined, {
      captureActivity: [
        builders.captureActivityItem({
          id: MOCK_IDS.CAPTURE_ACTIVE_WORKFLOW_01,
          workflowInstanceId: MOCK_IDS.CAPTURE_ACTIVE_WORKFLOW_01,
          recipeId: MOCK_IDS.CAPTURE_ACTIVE_RECIPE_01,
          stage: 'preparing',
          batchSubstate: null,
          canProcessNow: false,
          imageCount: 1,
          title: 'Weeknight Ramen',
          stepName: 'extract_recipe',
          stepLabel: 'Reading recipe',
        }),
        builders.captureActivityItem({
          id: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
          workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
          recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_01,
          stage: 'queued_batch',
          batchSubstate: 'collecting',
          canProcessNow: true,
          imageCount: 1,
          title: 'Tourtière',
        }),
      ],
    });

    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/home');
    await expect(page.getByTestId('capture-activity-bar')).toBeVisible();
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="capture-activity-bar"]',
      contrastLevel: 'aa',
    });

    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="capture-activity-bar"]',
      contrastLevel: 'aaa',
    });
  });
});
