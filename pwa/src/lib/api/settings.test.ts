import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoSession } from './demo-session';
import { readCapturePace, saveCapturePace } from './settings';

describe('settings capture pace API wrapper', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    demoSession.generation = null;
    demoSession.resetRequired = false;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    demoSession.generation = null;
    demoSession.resetRequired = false;
  });

  it('reads capture pace from GET /api/settings/capture-pace with noReplay', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { pace: 'economy' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMock;

    const pace = await readCapturePace();
    expect(pace).toBe('economy');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request] = fetchMock.mock.calls[0] as [Request | string];
    const url = typeof request === 'string' ? request : request.url;
    expect(url).toContain('/api/settings/capture-pace');
  });

  it('does not replay failed GET /api/settings/capture-pace', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('Service Unavailable', {
        status: 503,
      })
    );
    globalThis.fetch = fetchMock;

    await expect(readCapturePace()).rejects.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('saves capture pace via PUT /api/settings/capture-pace and sends X-Demo-Generation when active', async () => {
    demoSession.generation = 'demo-gen-7';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', demoMode: true }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Demo-Generation': 'demo-gen-7',
          },
        });
      }
      return new Response(JSON.stringify({ data: { pace: 'economy' } }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Generation': 'demo-gen-7',
        },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const saved = await saveCapturePace('economy');
    expect(saved).toBe('economy');

    const putCall = fetchMock.mock.calls.find(([input]) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      return url.includes('/api/settings/capture-pace');
    });
    expect(putCall).toBeDefined();
    const [putInput, putInit] = putCall as unknown as [RequestInfo | URL, RequestInit | undefined];
    const req = putInput instanceof Request ? putInput : null;
    const method = (putInit?.method ?? req?.method ?? 'GET').toUpperCase();
    const headers = new Headers(putInit?.headers ?? req?.headers);
    expect(method).toBe('PUT');
    expect(headers.get('X-Demo-Generation')).toBe('demo-gen-7');
  });
});
