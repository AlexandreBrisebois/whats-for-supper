import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { LocaleProvider, useLocale } from './LocaleProvider';
import { useFamilyStore } from '@/store/familyStore';

const mocks = vi.hoisted(() => ({
  pathname: '/home',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
}));

function LocaleProbe() {
  const { locale, setCurrentLocale } = useLocale();
  return (
    <div>
      <span data-testid="locale-value">{locale}</span>
      <button type="button" onClick={() => setCurrentLocale('fr')}>
        Set FR
      </button>
    </div>
  );
}

describe('LocaleProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.pathname = '/home';
    useFamilyStore.setState({
      familyMembers: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Alex',
          browseViewMode: 'stack',
          preferredLanguage: 'fr',
          cookingViewMode: 'step-by-step',
        },
      ],
      selectedFamilyMemberId: '11111111-1111-4111-8111-111111111111',
      isLoading: false,
      error: null,
      _hasHydrated: true,
      hasLoaded: true,
    });
  });

  it('applies household member locale on regular app routes', () => {
    render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>
    );

    expect(screen.getByTestId('locale-value')).toHaveTextContent('fr');
  });

  it('skips household locale application and never overwrites localStorage.locale on /hosting routes', () => {
    mocks.pathname = '/hosting/t_guest_token';
    localStorage.setItem('locale', 'en');

    render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>
    );

    expect(screen.getByTestId('locale-value')).toHaveTextContent('en');

    fireEvent.click(screen.getByRole('button', { name: 'Set FR' }));
    expect(localStorage.getItem('locale')).toBe('en');
  });
});
