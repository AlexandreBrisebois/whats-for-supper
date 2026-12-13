import { test, expect } from '@playwright/test';
import { expectGuardedSignIn, prepareWelcome } from './helpers/welcome-helpers';
import { WELCOME_SECRETS } from './helpers/welcome-secrets';

test.beforeEach(async ({ page, baseURL }) => {
  await prepareWelcome(page, baseURL!, true);
});

test('guard, actual server action, signed cookie and corrected explicit retry', async ({
  page,
  context,
}) => {
  await expectGuardedSignIn(page, context, WELCOME_SECRETS.access, '');
});

test('private synthetic secret never appears in HTML, RSC or client assets', async ({
  page,
  request,
}) => {
  const html = await (await request.get('/welcome')).text();
  const rscResponse = await request.get('/welcome?_rsc=disclosure', { headers: { RSC: '1' } });
  expect(rscResponse.headers()['content-type']).toContain('text/x-component');
  const rsc = await rscResponse.text();
  for (const body of [html, rsc]) {
    for (const value of [
      WELCOME_SECRETS.access,
      encodeURIComponent(WELCOME_SECRETS.access),
      JSON.stringify(WELCOME_SECRETS.access).slice(1, -1),
    ])
      expect(body).not.toContain(value);
  }
  const assets = new Set<string>();
  page.on('response', (response) => {
    const assetPath = response.url().split('?')[0] ?? '';
    if (response.url().includes('/_next/static/') && assetPath.endsWith('.js'))
      assets.add(response.url());
  });
  await page.goto('/welcome');
  await expect(page.getByTestId('passphrase-input')).toHaveValue('');
  for (const asset of assets)
    expect(await (await request.get(asset)).text()).not.toContain(WELCOME_SECRETS.access);
});
