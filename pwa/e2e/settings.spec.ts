import { test, expect } from './fixtures';
import { MOCK_IDS, setupCommonRoutes, builders, mockFeatureFlags } from './mock-api';

// ── Failed Captures section ─────────────────────────────────────────────────
// Component-level behaviour (render, retry state, clear, empty state) is fully
// covered by FailedCapturesSection.test.tsx. No E2E seam needed here.
// ────────────────────────────────────────────────────────────────────────────

test.describe('Settings — family and app preferences', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    const origins = [
      baseUrl,
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://pwa.wfs.localhost',
    ];
    for (const origin of origins) {
      await page
        .context()
        .addCookies([
          { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: origin, httpOnly: true },
        ]);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await setupCommonRoutes(page);
  });

  // GOTO ready/pending rendering is covered by FamilyGOTOSettings.test.tsx.

  for (const scenario of [
    {
      label: 'ordinary names without previews at 320px',
      names: ['Alex', 'Jordan'],
      preview: false,
      locale: 'en',
      width: 320,
    },
    {
      label: 'French long names with previews at 390px',
      names: ['Alexandertheverylongfamilymembername', 'Jordan Alexandra Montgomery'],
      preview: true,
      locale: 'fr',
      width: 390,
    },
    {
      label: 'ordinary names with previews at 820px',
      names: ['Alex', 'Jordan'],
      preview: true,
      locale: 'en',
      width: 820,
    },
  ] as const) {
    test.describe(scenario.label, () => {
      test.use({ appLocale: scenario.locale });
      test(`${scenario.label} fit`, async ({ page }) => {
        const { width } = scenario;
        await page.setViewportSize({ width, height: 844 });
        await page.route('**/api/family', async (route) => {
          if (route.request().method() !== 'GET') return route.fallback();
          await route.fulfill({
            json: {
              data: [
                builders.familyMember({ name: scenario.names[0] }),
                builders.familyMember({
                  id: MOCK_IDS.MEMBER_JORDAN,
                  name: scenario.names[1],
                }),
              ],
            },
          });
        });
        await mockFeatureFlags(
          page,
          scenario.preview
            ? [
                {
                  key: 'future-test-preview',
                  enabled: false,
                  mode: 'opt-in',
                  memberEnabled: false,
                  displayName: 'Future test preview',
                  description: 'Exercises the reusable preview controls.',
                },
              ]
            : []
        );
        await page.goto('/profile/settings');
        await expect(
          page.getByRole('heading', {
            name: scenario.locale === 'fr' ? 'Paramètres' : 'Settings',
            exact: true,
          })
        ).toBeVisible();
        const member = page.getByTestId(`family-member-${MOCK_IDS.MEMBER_ALEX}`);
        await expect(member).toContainText(scenario.names[0]);
        for (const memberId of [MOCK_IDS.MEMBER_ALEX, MOCK_IDS.MEMBER_JORDAN]) {
          const invite = page.getByTestId(`family-member-invite-${memberId}`);
          const inviteLabel = scenario.locale === 'fr' ? 'Inviter' : 'Invite';
          await expect(invite).toHaveAccessibleName(inviteLabel);
          await expect(invite.getByText(inviteLabel, { exact: true })).toBeVisible();
          const inviteBounds = await invite.boundingBox();
          expect(inviteBounds!.width).toBeGreaterThan(inviteBounds!.height);
        }
        const contentBounds = await page.getByTestId('settings-content').boundingBox();
        if (width < 640) {
          expect(contentBounds!.width).toBeGreaterThanOrEqual(width - 32);
        } else {
          expect(contentBounds!.width).toBeGreaterThanOrEqual(384);
        }
        const expectFits = async () => {
          await expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
            )
            .toBe(true);
          for (const control of await page.locator('[data-testid^="family-member-"]').all()) {
            const bounds = await control.boundingBox();
            expect(bounds).not.toBeNull();
            expect(bounds!.x).toBeGreaterThanOrEqual(0);
            expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
          }
        };
        await expectFits();
        await page.getByTestId(`family-member-edit-${MOCK_IDS.MEMBER_ALEX}`).click();
        await expect(
          page.getByTestId(`family-member-edit-input-${MOCK_IDS.MEMBER_ALEX}`)
        ).toBeVisible();
        await expectFits();
        await page.getByTestId(`family-member-cancel-${MOCK_IDS.MEMBER_ALEX}`).click();
        if (scenario.preview) {
          const preview = page.getByTestId('preview-features-toggle');
          await preview.scrollIntoViewIfNeeded();
          await expect(preview).toBeInViewport();
          await preview.click();
          const toggle = page.getByTestId('feature-toggle-future-test-preview');
          await expect(toggle).toHaveAccessibleName(/Future test preview/);
          await toggle.scrollIntoViewIfNeeded();
          await expect(toggle).toBeInViewport();
          const label = page.locator('label[for="feature-future-test-preview"]');
          const labelBounds = await label.boundingBox();
          const toggleBounds = await toggle.boundingBox();
          expect(labelBounds!.x).toBeGreaterThanOrEqual(0);
          expect(labelBounds!.x + labelBounds!.width).toBeLessThanOrEqual(width);
          expect(toggleBounds!.x + toggleBounds!.width).toBeLessThanOrEqual(width);
          if (width < 640) {
            expect(toggleBounds!.y).toBeGreaterThanOrEqual(labelBounds!.y + labelBounds!.height);
            expect(labelBounds!.width).toBeGreaterThan(160);
          }
          await expect
            .poll(() => label.evaluate((element) => element.scrollWidth <= element.clientWidth))
            .toBe(true);
        } else {
          await expect(page.getByTestId('preview-features-section')).toHaveCount(0);
        }
        await expectFits();
      });
    });
  }

  test('shows a registered opt-in as a collapsed preview disclosure', async ({ page }) => {
    await mockFeatureFlags(page, [
      {
        key: 'future-test-preview',
        enabled: false,
        mode: 'opt-in',
        memberEnabled: false,
        displayName: 'Future test preview',
        description: 'Exercises the reusable preview controls.',
      },
    ]);
    await page.goto('/profile/settings');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    const disclosure = page.getByRole('button', { name: /Preview features/i });
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await disclosure.click();
    const previewSwitch = page.getByTestId('feature-toggle-future-test-preview');
    await expect(previewSwitch).toBeVisible();
    await expect(previewSwitch).toHaveAccessibleName(/Future test preview/i);

    // Effective state changes only after server confirmation. Hold the response
    // so the pending state is covered independently of network timing.
    let confirmSave!: () => void;
    const saveAllowed = new Promise<void>((resolve) => {
      confirmSave = resolve;
    });
    await page.route('**/api/feature-flags/future-test-preview', async (route) => {
      if (route.request().method() === 'PATCH') await saveAllowed;
      await route.fallback();
    });
    try {
      await previewSwitch.click();
      await expect(previewSwitch).toBeDisabled();
      await expect(previewSwitch).not.toBeChecked();
    } finally {
      confirmSave();
    }
    await expect(previewSwitch).toBeChecked();
    await expect(previewSwitch).toBeEnabled();
    await page.reload();
    await page.getByRole('button', { name: /Preview features/i }).click();
    await expect(page.getByRole('switch', { name: /Future test preview/i })).toBeChecked();
  });

  test('family member name can be edited from settings', async ({ page }) => {
    const renamedMember = 'Jordan Chef';

    await page.route(
      (url) => url.pathname.includes(`/api/family/${MOCK_IDS.MEMBER_JORDAN}`),
      async (route) => {
        if (route.request().method() === 'PUT') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                id: MOCK_IDS.MEMBER_JORDAN,
                name: renamedMember,
              },
            }),
          });
          return;
        }

        await route.fallback();
      }
    );

    await page.goto('/profile/settings');

    await expect(page.getByTestId(`family-member-edit-${MOCK_IDS.MEMBER_JORDAN}`)).toBeVisible();
    await page.getByTestId(`family-member-edit-${MOCK_IDS.MEMBER_JORDAN}`).click();

    const editInput = page.getByTestId(`family-member-edit-input-${MOCK_IDS.MEMBER_JORDAN}`);
    await editInput.fill(renamedMember);
    await page.getByTestId(`family-member-save-${MOCK_IDS.MEMBER_JORDAN}`).click();

    await expect(page.getByTestId(`family-member-${MOCK_IDS.MEMBER_JORDAN}`)).toContainText(
      renamedMember
    );
  });

  test('invite dialog can copy the generated link and close cleanly', async ({ page }) => {
    await page.addInitScript(() => {
      (window as any).__copiedInviteLinks = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as any).__copiedInviteLinks.push(text);
          },
        },
      });
    });

    await page.goto('/profile/settings');

    await page.getByTestId(`family-member-invite-${MOCK_IDS.MEMBER_JORDAN}`).click();

    await expect(page.getByTestId('invite-dialog')).toBeVisible();
    await expect(page.getByTestId('invite-dialog-link')).toContainText(MOCK_IDS.MEMBER_JORDAN);

    await page.getByTestId('invite-dialog-copy').click();

    const copiedLinks = await page.evaluate(() => (window as any).__copiedInviteLinks);
    expect(copiedLinks).toHaveLength(1);
    expect(copiedLinks[0]).toContain(MOCK_IDS.MEMBER_JORDAN);

    await page.getByTestId('invite-dialog-close').click();
    await expect(page.getByTestId('invite-dialog')).not.toBeVisible();
  });

  test('Settings creates members with 201 while retaining the current identity', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'onboarding-storage',
        JSON.stringify({ state: { hasCompletedOnboarding: false }, version: 0 })
      );
    });
    await page.goto('/profile/settings');
    const alex = page.getByTestId(`family-member-${MOCK_IDS.MEMBER_ALEX}`);
    await expect(alex).toContainText('Selected family member');
    const identityBefore = (await page.context().cookies()).filter(
      (cookie) => cookie.name === 'x-family-member-id'
    );
    const completionBefore = await page.evaluate(() => localStorage.getItem('onboarding-storage'));
    await page.getByTestId('add-member-trigger').click();

    const createdIds: string[] = [];
    for (const name of [' cAsEy ', 'Robin']) {
      await page.getByTestId('family-name-input').fill(name);
      const responsePromise = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/family' &&
          response.request().method() === 'POST'
      );
      await page.getByTestId('add-member-submit').click();
      const response = await responsePromise;
      expect(response.status()).toBe(201);
      expect(response.request().postDataJSON()).toEqual({ name: name.trim() });
      const { data } = await response.json();
      createdIds.push(data.id);
      await expect(page.getByTestId(`family-member-${data.id}`)).toContainText(name.trim());
      await expect(page.getByTestId(`family-member-${data.id}`)).not.toContainText(
        'Selected family member'
      );
      await expect(page.getByTestId('family-name-input')).toHaveValue('');
      await expect(alex).toContainText('Selected family member');
      await expect(page).toHaveURL(/\/profile\/settings$/);
    }
    expect(createdIds[0]).not.toBe(createdIds[1]);
    expect(
      (await page.context().cookies()).filter((cookie) => cookie.name === 'x-family-member-id')
    ).toEqual(identityBefore);
    expect(await page.evaluate(() => localStorage.getItem('onboarding-storage'))).toBe(
      completionBefore
    );

    // Exercise POST -> GET state in the mock, rather than just a local store append.
    await page.reload();
    await expect(page.getByTestId(`family-member-${createdIds[0]}`)).toContainText('cAsEy');
    await expect(page.getByTestId(`family-member-${createdIds[1]}`)).toContainText('Robin');
    await expect(alex).toContainText('Selected family member');
  });

  test('Settings duplicate creation returns 409 without creating duplicate member or changing selection', async ({
    page,
  }) => {
    await page.goto('/profile/settings');
    const alex = page.getByTestId(`family-member-${MOCK_IDS.MEMBER_ALEX}`);
    await expect(alex).toContainText('Selected family member');

    await page.getByTestId('add-member-trigger').click();

    const input = page.getByTestId('family-name-input');
    await input.fill('  alex  ');

    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/family' && response.request().method() === 'POST'
    );
    await page.getByTestId('add-member-submit').click();
    const response = await responsePromise;
    expect(response.status()).toBe(409);
    const body = await response.json();
    expect(body.status).toBe(409);

    await expect(alex).toContainText('Selected family member');
    await expect(page.getByTestId('family-list').locator('li')).toHaveCount(2);
  });
});
