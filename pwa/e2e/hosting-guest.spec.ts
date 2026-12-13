import { test, expect } from './fixtures';
import { MOCK_IDS, setupCommonRoutes } from './mock-api';

test.describe('Hosting occasion voting — Guest journeys', () => {
  test('guest wrap-up dietary restrictions, review/edit with ingredients, pass the phone, and plus-one', async ({
    browser,
  }) => {
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guestPage = await guestContext.newPage();
    await guestPage.emulateMedia({ reducedMotion: 'reduce' });

    const forbiddenRequests: string[] = [];
    guestPage.on('request', (req) => {
      const path = new URL(req.url()).pathname;
      if (
        path.startsWith('/api/bootstrap') ||
        path.startsWith('/api/stream') ||
        path.startsWith('/api/family')
      ) {
        forbiddenRequests.push(path);
      }
    });

    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'open',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          issueLinks: true,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_ALEX,
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              included: true,
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
              votes: {
                [MOCK_IDS.RECIPE_LASAGNA]: 'like',
                [MOCK_IDS.RECIPE_CHICKEN]: 'pass',
              },
              completedAt: '2026-05-04T12:00:00Z',
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA,
              kind: 'guest',
              name: 'Grandpa',
            },
          ],
        },
      ],
    });

    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`);

    await expect(guestPage.getByTestId('hosting-vote-complete')).toContainText('Thanks, Grandma!');
    await expect(guestPage.getByTestId('hosting-guest-dietary-section')).toContainText(
      'Any dietary restrictions?'
    );
    await guestPage.getByTestId('hosting-wrapup-dietary-field').fill('no peanuts');
    await guestPage.getByTestId('hosting-wrapup-dietary-save').click();
    await expect(guestPage.getByTestId('hosting-wrapup-dietary-summary')).toContainText(
      'Dietary restrictions: no peanuts'
    );

    await guestPage.getByTestId('hosting-review-votes-btn').click();
    await expect(guestPage.getByTestId('hosting-vote-review-list')).toBeVisible();
    await guestPage.getByTestId(`review-ingredients-toggle-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(
      guestPage.getByTestId(`review-ingredients-list-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).toBeVisible();
    await guestPage.getByTestId(`review-pass-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(guestPage.getByTestId(`review-pass-${MOCK_IDS.RECIPE_LASAGNA}`)).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await guestPage.getByTestId('hosting-review-done').click();

    await guestPage.getByTestId('hosting-pass-the-phone-btn').click();
    await expect(guestPage.getByTestId('hosting-pass-the-phone-chooser')).toBeVisible();
    await expect(guestPage.getByTestId('hosting-pass-guest-list')).not.toContainText('Alex');
    await expect(
      guestPage.getByTestId(`hosting-pass-guest-${MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA}`)
    ).toBeEnabled();

    await guestPage.getByTestId('hosting-plus-one-name-input').fill('Cousin Alex');
    await guestPage.getByTestId('hosting-plus-one-dietary-field').fill('no sesame');
    await guestPage.getByTestId('hosting-plus-one-submit').click();
    await expect(guestPage.getByTestId('hosting-handoff-curtain')).toContainText(
      'Hand the phone to Cousin Alex'
    );
    await expect(guestPage.getByTestId('hosting-curtain-dietary-field')).toHaveCount(0);

    await guestPage.keyboard.press('Escape');
    await expect(guestPage.getByTestId('hosting-pass-the-phone-chooser')).toBeVisible();

    await guestPage
      .getByTestId(`hosting-pass-guest-${MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA}`)
      .click();
    await expect(guestPage.getByTestId('hosting-handoff-curtain')).toContainText(
      'Hand the phone to Grandpa'
    );
    await expect(guestPage.getByTestId('hosting-curtain-dietary-field')).toBeVisible();
    await guestPage.getByTestId('hosting-curtain-dietary-field').fill('no walnuts');
    await guestPage.getByTestId('hosting-handoff-confirm').click();

    await expect(guestPage.getByTestId('hosting-borrowed-dock')).toContainText("Grandpa's turn");
    await guestPage.getByTestId('hosting-vote-like').click();
    await guestPage.getByTestId('hosting-borrowed-dock-return').click();
    await expect(guestPage.getByTestId('hosting-borrowed-exit-modal')).toContainText(
      'Return to Grandma?'
    );
    await guestPage.getByTestId('hosting-borrowed-exit-keep-voting').click();
    await guestPage.getByTestId('hosting-vote-pass').click();
    await expect(guestPage.getByTestId('hosting-borrowed-complete')).toContainText(
      'Nice picks, Grandpa!'
    );

    await guestPage.getByTestId('hosting-borrowed-dock-return').click();
    await expect(guestPage.getByTestId('hosting-vote-complete')).toContainText('Thanks, Grandma!');
    await expect(guestPage.getByRole('status')).toContainText(
      "Welcome back, Grandma — Grandpa's votes are saved."
    );

    expect(forbiddenRequests).toEqual([]);
    await guestContext.close();
  });
});
