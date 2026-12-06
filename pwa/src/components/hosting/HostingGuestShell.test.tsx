import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  HOSTING_LOCALE_KEY,
  HostingGuestShell,
  resolveInitialGuestLocale,
} from './HostingGuestShell';

describe('HostingGuestShell & isolated hosting-locale', () => {
  const originalLanguage = navigator.language;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: originalLanguage,
    });
    vi.restoreAllMocks();
  });

  it('resolves French when navigator.language starts with fr and no hosting-locale is saved, ignoring household locale', () => {
    localStorage.setItem('locale', 'en');
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'fr-CA',
    });

    expect(resolveInitialGuestLocale()).toBe('fr');
  });

  it('prefers saved hosting-locale over navigator.language and household locale', () => {
    localStorage.setItem('locale', 'fr');
    localStorage.setItem(HOSTING_LOCALE_KEY, 'en');
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'fr-FR',
    });

    expect(resolveInitialGuestLocale()).toBe('en');
  });

  it('falls back to en when navigator.language is not French and no hosting-locale is saved', () => {
    localStorage.setItem('locale', 'fr');
    Object.defineProperty(navigator, 'language', {
      configurable: true,
      value: 'es-ES',
    });

    expect(resolveInitialGuestLocale()).toBe('en');
  });

  it('renders wordmark and EN | FR switch, persisting changes only to hosting-locale without touching household locale', () => {
    localStorage.setItem('locale', 'fr');
    const onLocaleChange = vi.fn();

    render(
      <HostingGuestShell status="ready" locale="en" onLocaleChange={onLocaleChange}>
        <div>Child content</div>
      </HostingGuestShell>
    );

    expect(screen.getByText("What's For Supper")).toBeInTheDocument();
    const enBtn = screen.getByRole('button', { name: /EN/i });
    const frBtn = screen.getByRole('button', { name: /FR/i });
    expect(enBtn).toHaveAttribute('aria-pressed', 'true');
    expect(frBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(frBtn);
    expect(onLocaleChange).toHaveBeenCalledWith('fr');
    expect(localStorage.getItem(HOSTING_LOCALE_KEY)).toBe('fr');
    expect(localStorage.getItem('locale')).toBe('fr');

    localStorage.setItem('locale', 'en');
    fireEvent.click(enBtn);
    expect(localStorage.getItem(HOSTING_LOCALE_KEY)).toBe('en');
    expect(localStorage.getItem('locale')).toBe('en');
  });

  it('renders loading state without redirecting to /welcome', () => {
    render(
      <HostingGuestShell status="loading" locale="en" onLocaleChange={vi.fn()}>
        <div>Hidden</div>
      </HostingGuestShell>
    );

    expect(screen.getByText('Setting the table for you…')).toBeInTheDocument();
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
  });

  it('renders error state with Try again button', () => {
    const onRetry = vi.fn();
    render(
      <HostingGuestShell status="error" locale="en" onLocaleChange={vi.fn()} onRetry={onRetry}>
        <div>Hidden</div>
      </HostingGuestShell>
    );

    expect(screen.getByText("Couldn't open your invitation right now.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('renders empty shortlist state with guest name, occasion title, and Refresh dishes', () => {
    const onRefresh = vi.fn();
    render(
      <HostingGuestShell
        status="empty"
        locale="en"
        onLocaleChange={vi.fn()}
        onRefresh={onRefresh}
        emptyContext={{ guestName: 'Grandma', occasionTitle: "Grandma's Birthday" }}
      >
        <div>Hidden</div>
      </HostingGuestShell>
    );

    expect(screen.getByText("Hi Grandma — Grandma's Birthday")).toBeInTheDocument();
    expect(
      screen.getByText("The host hasn't added any menu choices yet. Check back soon!")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh dishes' }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'supperPassed',
      'This supper invite has ended',
      "Grandma's Birthday on Sat, Dec 19 has passed.",
    ],
    ['cancelled', 'Plans changed for this evening', 'The host cancelled this supper vote.'],
    [
      'notActive',
      "This invite link isn't active",
      'Ask the host for a fresh invite link if you think this is a mistake.',
    ],
  ] as const)('renders expired state %s cleanly', (reason, title, body) => {
    render(
      <HostingGuestShell
        status="expired"
        locale="en"
        onLocaleChange={vi.fn()}
        expiredContext={{
          reason,
          occasionTitle: "Grandma's Birthday",
          supperDate: '2026-12-19',
        }}
      >
        <div>Hidden</div>
      </HostingGuestShell>
    );

    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(body)).toBeInTheDocument();
  });

  it('renders optional topSlot dock and toastMessage in ready state without hiding children', () => {
    render(
      <HostingGuestShell
        status="ready"
        locale="en"
        onLocaleChange={vi.fn()}
        topSlot={<div data-testid="custom-top-dock">Grandpa&apos;s turn</div>}
        toastMessage="Welcome back, Grandma — Grandpa's votes are saved."
      >
        <div>Ready body</div>
      </HostingGuestShell>
    );

    expect(screen.getByTestId('custom-top-dock')).toBeInTheDocument();
    expect(
      screen.getByText("Welcome back, Grandma — Grandpa's votes are saved.")
    ).toBeInTheDocument();
    expect(screen.getByText('Ready body')).toBeInTheDocument();
  });
});
