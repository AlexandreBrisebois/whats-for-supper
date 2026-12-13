import { act } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMediaQuery } from './useMediaQuery';

const listeners = new Set<() => void>();
let matches = false;

function Probe() {
  return <p>{useMediaQuery('(min-width: 1024px)') ? 'wide' : 'narrow'}</p>;
}

describe('useMediaQuery', () => {
  beforeEach(() => {
    matches = false;
    listeners.clear();
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return matches;
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('hydrates the server markup first, then follows the screen', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Probe />);
    matches = true;
    const onRecoverableError = vi.fn();

    const root = await act(async () => hydrateRoot(container, <Probe />, { onRecoverableError }));

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toBe('wide');

    await act(async () => {
      matches = false;
      listeners.forEach((listener) => listener());
    });

    expect(container.textContent).toBe('narrow');
    await act(async () => root.unmount());
  });
});
