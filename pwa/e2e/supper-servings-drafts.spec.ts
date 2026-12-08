import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { draftFixture } from './helpers/supper-servings-helpers';

test('corrects today cooked portions without reopening cooking', async ({ page }) => {
  const { schedule, control, bodies } = await draftFixture(page);
  await page.getByTestId('save-portions').click();
  schedule.calendar.today = '2026-05-06';
  schedule.days[2].status = 2;
  const snapshot = control.captureSnapshot();
  control.restoreSnapshot({ ...snapshot, overrides: [['2026-05-06', 5]] });
  await page.getByTestId('at-the-table-mode').click();
  const input = page.getByTestId('portion-input-2026-05-06');
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('5');
  await input.fill('6');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0].days).toEqual([{ date: '2026-05-06', servings: 6 }]);
  expect(schedule.days[2].status).toBe(2);
});

for (const action of ['leave', 'four'] as const) {
  test(`current cooked inherited portions ${action} preserves the saved baseline and intent`, async ({
    page,
  }) => {
    const { schedule, control, bodies } = await draftFixture(page, { usual: 4 });
    await page.getByTestId('save-portions').click();
    schedule.calendar.today = '2026-05-06';
    schedule.days[2].status = 2;
    control.restoreSnapshot({
      ...control.captureSnapshot(),
      overrides: [],
      inherited: [['2026-05-06', 5]],
    });
    await page.getByTestId('at-the-table-mode').click();
    const input = page.getByTestId('portion-input-2026-05-06');
    await expect(input).toHaveValue('5');
    await expect(page.getByTestId('reset-portions-2026-05-06')).toHaveCount(0);
    if (action === 'leave') {
      await page.getByTestId('save-portions').click();
      expect(bodies).toHaveLength(0);
    } else {
      await input.fill('4');
      await expect(input).toHaveValue('4');
      await page.getByTestId('save-portions').click();
      await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(bodies[0].days).toEqual([{ date: '2026-05-06', servings: 4 }]);
      const stored = control.captureSnapshot();
      expect(stored.inherited.find(([date]) => date === '2026-05-06')?.[1]).toBe(4);
      control.restoreSnapshot({ ...stored, savedUsual: 6 });
    }
    await page.getByTestId('at-the-table-mode').click();
    await expect(input).toHaveValue(action === 'leave' ? '5' : '4');
    expect(schedule.days[2].status).toBe(2);
    expect(schedule.days[2].preparation ?? null).toBeNull();
  });
}

test('configured usual, sparse edit and invalid correction keep date-only drafts', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  await expect(page.getByTestId('portion-input-2026-05-05')).toHaveValue('4');
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await page.getByTestId('portion-input-2026-05-09').fill('2');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({
    days: [
      { date: '2026-05-06', servings: 6 },
      { date: '2026-05-09', servings: 2 },
    ],
  });
  await page.getByTestId('at-the-table-mode').click();
  await expect(page.getByTestId('reset-portions-2026-05-06')).toHaveCount(0);
  await page.getByTestId('portion-input-2026-05-06').fill('4');
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('4');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies[1]).toMatchObject({ days: [{ date: '2026-05-06', servings: 4 }] });
  expect(bodies[1]).not.toHaveProperty('defaultServings');
  await page.getByTestId('at-the-table-mode').click();
  await page.getByTestId('portion-input-2026-05-06').fill('0');
  await expect(page.getByTestId('save-portions')).toBeDisabled();
  await page.getByTestId('portion-input-2026-05-06').fill('4');
  await page.getByTestId('save-portions').click();
  expect(bodies).toHaveLength(2);
});

test('the same absolute portions draft survives a changed reference and saves its captured offset', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page);
  await page.goto('/planner?weekOffset=1&referenceWeekStartDate=2026-04-27');
  await page.getByTestId('at-the-table-mode').click();
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raw = sessionStorage.getItem('wfs-portions-draft:2026-05-04');
        return raw ? JSON.parse(raw) : null;
      })
    )
    .toMatchObject({
      key: '2026-05-04',
      state: { weekOffset: 1, referenceWeekStartDate: '2026-04-27' },
      draft: { '2026-05-06': '6' },
    });
  page.once('dialog', (dialog) => dialog.accept());
  await page.goto('/planner?weekOffset=0&referenceWeekStartDate=2026-05-04');
  await test.info().attach('rollover-retained-draft', {
    body: JSON.stringify(
      await page.evaluate(() => ({ url: location.href, storage: { ...sessionStorage } }))
    ),
    contentType: 'application/json',
  });
  await expect(page.getByTestId('portions-restored')).toBeVisible();
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  expect(bodies).toHaveLength(0);
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({
    weekOffset: 1,
    referenceWeekStartDate: '2026-04-27',
    days: [{ date: '2026-05-06', servings: 6 }],
  });
});

test('native Back pauses invalid drafts in a Hearth card until discard and does not trap later history', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page);
  await page.getByTestId('portion-input-2026-05-06').fill('0');
  await page.goBack();
  await expect(page.getByTestId('portions-departure')).toBeVisible();
  await expect(page.getByTestId('portions-save-continue')).toBeDisabled();
  await page.getByTestId('portions-discard').click();
  await expect(page).toHaveURL(/\/recipes$/);
  expect(bodies).toHaveLength(0);
  await page.goForward();
  await expect(page).toHaveURL(/\/planner$/);
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
});

test('reload retains the exact draft and captured baseline in a calm Garden notice without an automatic save', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  const capturedVersion = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')).json()).data
        .version
  );
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload();
  const restoredNotice = page.getByTestId('portions-restored');
  await expect(restoredNotice).toBeVisible();
  await expect(restoredNotice).toHaveClass(/bg-sage-50/);
  // Measure the settled Planner, rather than its initial entrance spring's translated frame.
  await expect
    .poll(() =>
      restoredNotice.evaluate((el) => getComputedStyle(el.parentElement!.parentElement!).transform)
    )
    .toBe('none');
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="portions-restored"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="portions-restored"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });
  await expect(page.getByTestId('usual-portions')).toHaveCount(0);
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  expect(bodies).toHaveLength(0);
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies[0]).toMatchObject({
    expectedVersion: capturedVersion,
    days: [{ date: '2026-05-06', servings: 6 }],
  });
});

for (const destination of ['week', 'grocery', 'shell', 'back'] as const) {
  test(`dirty ${destination} departure auto-saves once and continues without confirmation`, async ({
    page,
  }) => {
    const { bodies } = await draftFixture(page);
    await page.getByTestId('portion-input-2026-05-06').fill('6');
    const depart = async () => {
      if (destination === 'back') await page.goBack();
      else
        await page
          .getByTestId(
            destination === 'week'
              ? 'next-week'
              : destination === 'grocery'
                ? 'grocery-tab'
                : 'nav-item-recipes'
          )
          .click();
    };
    await depart();
    await expect(page.getByTestId('portions-departure')).toHaveCount(0);
    if (destination === 'week') await expect(page).toHaveURL(/weekOffset=1/);
    else if (destination === 'grocery')
      await expect(page.getByTestId('grocery-portions-updating')).toHaveCount(0);
    else await expect(page).toHaveURL(/\/recipes$/);
    await expect(page.getByTestId('portions-editor')).toHaveCount(0);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].days).toEqual([{ date: '2026-05-06', servings: 6 }]);
    if (destination === 'back') {
      await page.goForward();
      await expect(page).toHaveURL(/\/planner$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/recipes$/);
    }
  });
}

test('returning to a clean draft releases native history and does not restore obsolete edits', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  await page.getByTestId('portion-input-2026-05-06').fill('5');
  await page.getByTestId('portion-input-2026-05-06').fill('4');
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(sessionStorage).filter((k) => k.startsWith('wfs-portions-draft:'))
      )
    )
    .toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(/\/recipes$/);
  await page.goForward();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(0);
});

test('remote serving conflict automatically loads baseline into an Era 3 Hearth card for one corrected save', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  const remote = await page.evaluate(async () => {
    const saved = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
    return (
      await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceWeekStartDate: saved.referenceWeekStartDate,
          weekOffset: 0,
          expectedVersion: saved.version,
          days: [{ date: '2026-05-09', servings: 8 }],
        }),
      })
    ).status;
  });
  expect(remote).toBe(200);
  const remoteVersion = await page.evaluate(
    async () => (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data.version
  );
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('portions-review')).toHaveCount(0);
  const recovery = page.getByTestId('portions-saved-review');
  await expect(recovery).toBeVisible();
  await expect(recovery).toHaveClass(/bg-terracotta-50/);
  await expect(page.getByTestId('portion-input-2026-05-09')).toHaveValue('8');
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  await expect(page.getByTestId('usual-portions')).toHaveCount(0);
  await expect(page.getByTestId('save-portions')).toBeDisabled();
  await page.getByTestId('portions-save-recovered').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(3); // remote write, rejected stale batch, one reviewed batch
  expect(bodies[2]).toMatchObject({
    expectedVersion: remoteVersion,
    days: [{ date: '2026-05-06', servings: 6 }],
  });
});

test('native reload and tab close offer browser prompt, dismiss keeps draft and accepted reload restores it', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page);
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await expect.poll(() => page.evaluate(() => history.state?.portionsDraft)).toBeTruthy();
  let prompts = 0;
  page.once('dialog', async (dialog) => {
    expect(dialog.type()).toBe('beforeunload');
    prompts++;
    await dialog.dismiss();
  });
  await page.reload({ timeout: 2000 }).catch((error) => {
    expect(String(error)).toMatch(/aborted|timeout|Timeout/);
  });
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  page.once('dialog', async (dialog) => {
    expect(dialog.type()).toBe('beforeunload');
    prompts++;
    await dialog.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  page.once('dialog', async (dialog) => {
    expect(dialog.type()).toBe('beforeunload');
    prompts++;
    await dialog.accept();
  });
  await page.reload();
  await expect(page.getByTestId('portions-restored')).toBeVisible();
  expect(prompts).toBe(3);
  expect(bodies).toHaveLength(0);
});

test('keyboard numbers enforce integer bounds and reset without a premature write', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const input = page.getByTestId('portion-input-2026-05-06');
  await input.focus();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('6');
  await expect(input).toHaveValue('6');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'More portions 2026-05-06', exact: true })
  ).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'More portions 2026-05-06', exact: true })
  ).toHaveCSS('outline-style', 'solid');
  for (const invalid of ['0', '-1', '1.5', '1e2', '2147483648', '']) {
    await input.fill(invalid);
    await expect(page.getByTestId('save-portions')).toBeDisabled();
  }
  await input.fill('1');
  await expect(
    page.getByRole('button', { name: 'Fewer portions 2026-05-06', exact: true })
  ).toBeDisabled();
  await input.fill('2147483647');
  await expect(
    page.getByRole('button', { name: 'More portions 2026-05-06', exact: true })
  ).toBeDisabled();
  await expect(page.getByTestId('save-portions')).toBeEnabled();
  await input.fill('6');
  expect(await input.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
    true
  );
  await input.focus();
  await page.setViewportSize({ width: 320, height: 390 });
  await input.scrollIntoViewIfNeeded();
  await expect(input).toBeInViewport();
  await expect(page.getByTestId('reset-portions-2026-05-06')).toHaveCount(0);
  await input.fill('4');
  await expect(input).toHaveValue('4');
  expect(bodies).toHaveLength(0);
});

for (const locale of ['en', 'fr'] as const)
  test.describe(`portions rendered ${locale}`, () => {
    test.use({ appLocale: locale });
    for (const status of [0, 1, 2])
      test(`state ${status} both modes reflow with 48px targets`, async ({ page }, info) => {
        test.setTimeout(120000);
        const { bodies } = await draftFixture(page, { status, photo: true });
        const metrics: unknown[] = [];
        for (const [width, height] of [
          [320, 740],
          [390, 844],
          [844, 390],
          [834, 1112],
          [1112, 834],
        ] as const)
          for (const scale of [1, 2]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(
              (scale) => (document.documentElement.style.fontSize = `${scale * 16}px`),
              scale
            );
            await page.emulateMedia({ reducedMotion: 'reduce' });
            for (const mode of ['table', 'recipes']) {
              if (mode === 'table') {
                if (await page.getByTestId('at-the-table-mode').isVisible())
                  await page.getByTestId('at-the-table-mode').click();
                await expect(page.getByTestId('portion-input-2026-05-06')).toBeVisible();
                await expect(page.getByTestId('save-portions')).toBeEnabled();
                await expect
                  .poll(() =>
                    page
                      .getByTestId('portion-row-2026-05-06')
                      .locator('img')
                      .evaluate((img) => (img as HTMLImageElement).naturalWidth)
                  )
                  .toBeGreaterThan(0);
                await expect(page.getByTestId('portions-editor')).not.toContainText(
                  'A very long recipe name'
                );
                await expect(
                  page.getByTestId('portion-row-2026-05-08').locator('input')
                ).toHaveCount(0);
              } else await page.getByTestId('save-portions').click();
              const expectedActions =
                status === 1 ? ['nudge-family-cta', 'close-voting-btn'] : ['ask-family-cta'];
              for (const id of expectedActions) await expect(page.getByTestId(id)).toBeVisible();
              for (const id of ['ask-family-cta', 'nudge-family-cta', 'close-voting-btn'].filter(
                (id) => !expectedActions.includes(id)
              ))
                await expect(page.getByTestId(id)).toHaveCount(0);
              // Measure the settled Planner, rather than its initial spring's translated frame.
              await expect
                .poll(() =>
                  page
                    .getByTestId('portions-mode-strip')
                    .evaluate(
                      (strip) => getComputedStyle(strip.parentElement!.parentElement!).transform
                    )
                )
                .toBe('none');
              const result = await page.evaluate(() => {
                const strip = document.querySelector('[data-testid="portions-mode-strip"]')!;
                const actions = document.querySelector('[data-testid="planner-action-row"]');
                const controls = [
                  ...document.querySelectorAll(
                    '[data-testid="portions-mode-strip"] button,[data-testid="portions-editor"] button,[data-testid="portions-editor"] input,[data-testid="planner-action-row"] button,[data-testid="prev-week"],[data-testid="next-week"]'
                  ),
                ].map((el) => {
                  const b = el.getBoundingClientRect();
                  return {
                    id:
                      el.getAttribute('data-testid') ??
                      el.getAttribute('aria-label') ??
                      el.textContent,
                    width: b.width,
                    height: b.height,
                    left: b.left,
                    right: b.right,
                    clipped:
                      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
                  };
                });
                return {
                  viewport: innerWidth,
                  overflow: document.documentElement.scrollWidth > innerWidth,
                  stripClearOfActions: (() => {
                    if (!actions) return true;
                    const a = strip.getBoundingClientRect();
                    const b = actions.getBoundingClientRect();
                    return a.bottom <= b.top + 1 || a.right <= b.left + 1;
                  })(),
                  controls,
                };
              });
              metrics.push({ width, height, scale, mode, ...result });
              await info.attach(`metrics-${width}-${scale}-${mode}`, {
                body: JSON.stringify(result),
                contentType: 'application/json',
              });
              expect(result.overflow).toBe(false);
              expect(result.stripClearOfActions).toBe(true);
              for (const c of result.controls) {
                expect(c.height, JSON.stringify(c)).toBeGreaterThanOrEqual(48);
                expect(c.width, JSON.stringify(c)).toBeGreaterThanOrEqual(48);
                expect(c.left, JSON.stringify(c)).toBeGreaterThanOrEqual(0);
                expect(c.right, JSON.stringify(c)).toBeLessThanOrEqual(width);
                expect(c.clipped, JSON.stringify(c)).toBe(false);
              }
              await page.screenshot({
                path: info.outputPath(`${locale}-${status}-${width}-${scale}-${mode}.png`),
                fullPage: true,
                animations: 'disabled',
                style: 'nextjs-portal{visibility:hidden}',
              });
            }
          }
        expect(bodies).toHaveLength(0);
        await info.attach('render-matrix.json', {
          body: JSON.stringify(metrics, null, 2),
          contentType: 'application/json',
        });
      });
  });
