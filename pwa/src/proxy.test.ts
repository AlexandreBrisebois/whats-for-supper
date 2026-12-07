import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from './proxy';

describe('proxy guest hosting route exemptions', () => {
  const originalSecret = process.env.HEARTH_SECRET;

  beforeEach(() => {
    process.env.HEARTH_SECRET = 'test-hearth-secret';
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.HEARTH_SECRET;
    } else {
      process.env.HEARTH_SECRET = originalSecret;
    }
    vi.restoreAllMocks();
  });

  it.each(['/hosting', '/hosting/t_valid_guest_token'])(
    'permits %s through Stage 1 and Stage 2 without h_access or x-family-member-id and sets no h_access cookie',
    async (path) => {
      const request = new NextRequest(`http://localhost:3000${path}`);
      const response = await proxy(request);

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(response.cookies.get('h_access')).toBeUndefined();
      expect(response.headers.get('set-cookie')).toBeNull();
    }
  );

  it('still redirects /home to /welcome when h_access is missing', async () => {
    const request = new NextRequest('http://localhost:3000/home');
    const response = await proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost:3000/welcome');
  });

  it('configures Referrer-Policy: no-referrer on /hosting/:path* in next.config.js', async () => {
    const nextConfig = (await import('../next.config.js')).default as {
      headers?: () => Promise<
        Array<{ source: string; headers: Array<{ key: string; value: string }> }>
      >;
    };
    expect(typeof nextConfig.headers).toBe('function');
    const rules = await nextConfig.headers!();
    const hostingRule = rules.find((rule) => rule.source === '/hosting/:path*');
    expect(hostingRule).toBeDefined();
    expect(hostingRule?.headers).toContainEqual({
      key: 'Referrer-Policy',
      value: 'no-referrer',
    });
  });

  it('sets metadata.referrer = no-referrer in hosting layout', async () => {
    const hostingLayout = await import('./app/hosting/layout');
    expect(hostingLayout.metadata.referrer).toBe('no-referrer');
  });
});
