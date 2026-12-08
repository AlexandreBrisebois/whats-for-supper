import { test, expect } from '@playwright/test';
import { MOCK_IDS } from './mock-api';
import { generateSecretToken } from './auth-utils';
import channelArtifact from '../src/lib/server/release-channel.json';
import baseManifest from '../src/lib/baseManifest.json';

const demo =
  (process.env.WFS_IDENTITY_TEST_DEMO_MODE ?? process.env.DEMO_MODE)?.trim().toLowerCase() ===
  'true';
const variant =
  channelArtifact.channel === 'beta' ? (demo ? 'beta-demo' : 'beta') : demo ? 'demo' : 'production';
const prefix = variant === 'production' ? '' : `/icons/install-v1/${variant}`;
const name = "What's for Supper?";

test('public install metadata agrees in initial HTML and retains access policy', async ({
  request,
}) => {
  const response = await request.get('/manifest.json');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  expect(response.headers()['cache-control']).toContain('no-store');
  const manifest = await response.json();
  // The Web App Manifest id is an origin-relative URL, not a domain entity GUID.
  expect(manifest.id).toBe('/');
  expect(manifest).toMatchObject({
    description: 'Swipe, Match, Cook!',
    start_url: '/',
    display: 'standalone',
    name,
    short_name: name,
    theme_color: '#B85542',
  });
  expect(manifest.icons.every((icon: { src: string }) => icon.src.startsWith(prefix + '/'))).toBe(
    true
  );
  expect(manifest.shortcuts.map((shortcut: { url: string }) => shortcut.url)).toEqual([
    '/discovery',
    '/recipes?focus=search',
    '/capture',
  ]);
  expect(manifest.shortcuts[0]).toMatchObject({
    name: 'Vote Together',
    short_name: 'Vote',
    description: 'Vote on supper ideas with your family',
    url: '/discovery',
  });
  expect(manifest.shortcuts[1]).toMatchObject({
    name: 'Search',
    short_name: 'Search',
    description: 'Search your recipe library',
    url: '/recipes?focus=search',
  });
  expect(manifest.share_target.method).toBe('POST');
  expect(manifest.share_target.action).toBe('/share-target');
  const expectedShareTarget = {
    action: '/share-target',
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      title: 'title',
      text: 'text',
      url: 'url',
      files: [{ name: 'files', accept: ['application/pdf', '.pdf'] }],
    },
  };
  // Compare every field, including implicit scope, icon purpose/sizes and shortcut text.
  expect(manifest).toEqual({
    ...baseManifest,
    name,
    short_name: name,
    icons: baseManifest.icons.map((icon) => ({ ...icon, src: prefix + icon.src })),
    shortcuts: baseManifest.shortcuts.map((shortcut) => ({
      ...shortcut,
      icons: shortcut.icons.map((icon) => ({ ...icon, src: prefix + icon.src })),
    })),
    share_target: expectedShareTarget,
  });
  for (const icon of [
    ...manifest.icons,
    ...manifest.shortcuts.flatMap((shortcut: { icons: { src: string }[] }) => shortcut.icons),
  ]) {
    const asset = await request.get(icon.src);
    expect(asset.status()).toBe(200);
    expect(asset.headers()['content-type']).toContain('image/');
    expect((await asset.body()).length).toBeGreaterThan(0);
  }
  for (const assetPath of [`${prefix}/favicon-32x32.png`, `${prefix}/favicon.ico`]) {
    expect((await request.get(assetPath)).status()).toBe(200);
  }
  // A normal browser UA must receive metadata in head, without hydration or API access.
  for (let attempt = 0; attempt < 2; attempt++) {
    const htmlResponse = await request.get('/welcome', {
      headers: { 'User-Agent': 'Mozilla/5.0 AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' },
    });
    expect(htmlResponse.headers()['cache-control']).toMatch(/no-store|no-cache/);
    expect(htmlResponse.headers()['cache-control']).not.toContain('s-maxage');
    const html = await htmlResponse.text();
    const head = html.split('</head>')[0];
    expect(head).toContain(
      `<title>${name.replaceAll('&', '&amp;').replaceAll("'", '&#x27;')}</title>`
    );
    expect(head).toContain(
      `name="apple-mobile-web-app-title" content="${name.replaceAll("'", '&#x27;')}"`
    );
    expect(head).toContain('name="description" content="Swipe, Match, Cook!"');
    expect(head).toContain('rel="manifest" href="/manifest.json"');
    expect(head).toContain(`rel="icon" href="${prefix}/favicon-32x32.png"`);
    if (prefix) {
      expect(head).toContain(`rel="shortcut icon" href="${prefix}/favicon.ico"`);
      expect((await request.get(`${prefix}/favicon.ico`)).status()).toBe(200);
    }
    expect(head).toContain(`rel="apple-touch-icon" href="${manifest.icons[1].src}"`);
  }
  const protectedResponse = await request.get('/planner', { maxRedirects: 0 });
  expect(protectedResponse.status()).toBe(307);
  expect(protectedResponse.headers().location).toContain('/welcome');
});

test('advertised Find and Capture destinations retain household and member gates', async ({
  request,
}) => {
  const manifest = await (await request.get('/manifest.json')).json();
  const destinations = manifest.shortcuts.map((shortcut: { url: string }) => shortcut.url);
  expect(destinations).toEqual(['/discovery', '/recipes?focus=search', '/capture']);
  for (const destination of destinations) {
    const locked = await request.get(destination, { maxRedirects: 0 });
    expect(locked.status()).toBe(307);
    const lockedLocation = locked.headers().location;
    if (!lockedLocation) throw new Error('Expected redirect location');
    expect(new URL(lockedLocation, locked.url()).pathname).toBe('/welcome');
    const noMember = await request.get(destination, {
      maxRedirects: 0,
      headers: { Cookie: `h_access=${await generateSecretToken('Paris-Montreal')}` },
    });
    expect(noMember.status()).toBe(307);
    const noMemberLocation = noMember.headers().location;
    if (!noMemberLocation) throw new Error('Expected redirect location');
    expect(new URL(noMemberLocation, noMember.url()).pathname).toBe('/onboarding');
    const member = await request.get(destination, {
      maxRedirects: 0,
      headers: {
        Cookie: `h_access=${await generateSecretToken('Paris-Montreal')}; x-family-member-id=${MOCK_IDS.MEMBER_ALEX}`,
      },
    });
    expect(member.status()).toBe(200);
  }
});

test('welcome identity renders with every backend request unavailable in light and dark', async ({
  page,
}) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.addInitScript(() => localStorage.setItem('locale', 'en'));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/welcome');
    await expect(page).toHaveTitle(name);
    await expect(page.getByTestId('welcome-title')).toHaveText("What's for Supper?");
    await expect(page.getByTestId('passphrase-input')).toBeVisible();
    const hint = page.getByTestId(demo ? 'demo-context-band' : 'identity-hint');
    if (variant === 'production') {
      await expect(hint).toHaveCount(0);
    } else {
      await expect(hint).toBeVisible();
      await expect(hint).toHaveAccessibleName(demo ? 'Demo · What to know' : 'Beta');
      await expect(hint).toHaveAccessibleDescription(
        variant === 'beta-demo' ? 'Beta release channel' : ''
      );
    }
  }
});
