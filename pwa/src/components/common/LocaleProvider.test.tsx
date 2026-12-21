import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { LocaleProvider, useLocale } from './LocaleProvider';
import { getLocale, t } from '@/locales';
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
    document.cookie = 'locale=; path=/; max-age=0';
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

  it('applies household member locale on regular app routes without overwriting localStorage', () => {
    const view = render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>
    );

    expect(screen.getByTestId('locale-value')).toHaveTextContent('fr');
    expect(getLocale()).toBe('fr');
    expect(t('navigation.recipes', 'Recipes')).toBe('Recettes');
    expect(document.documentElement.lang).toBe('fr');
    expect(localStorage.getItem('locale')).toBeNull();

    view.unmount();
    expect(getLocale()).toBe('en');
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

  const serverHtml = (serverLocale: 'en' | 'fr') =>
    renderToString(
      <LocaleProvider serverLocale={serverLocale}>
        <p>page content</p>
      </LocaleProvider>
    );

  it('leaves a French page for the browser to draw, and renders English on the server', () => {
    expect(serverHtml('fr')).not.toContain('page content');
    expect(serverHtml('en')).toContain('page content');
  });

  it('keeps hosting pages server rendered whatever the saved language', () => {
    mocks.pathname = '/hosting/t_guest_token';

    expect(serverHtml('fr')).toContain('page content');
  });

  it('draws the French page once in the browser', () => {
    render(
      <LocaleProvider serverLocale="fr">
        <p>page content</p>
      </LocaleProvider>
    );

    expect(screen.getByText('page content')).toBeInTheDocument();
  });

  it('tells the server about a choice this browser already saved', () => {
    localStorage.setItem('locale', 'fr');

    render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>
    );

    expect(document.cookie).toContain('locale=fr');
  });

  it('tells the server when the language is changed', () => {
    render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set FR' }));

    expect(document.cookie).toContain('locale=fr');
  });

  it('never writes the household language cookie from a hosting page', () => {
    mocks.pathname = '/hosting/t_guest_token';
    localStorage.setItem('locale', 'fr');

    render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>
    );

    expect(document.cookie).not.toContain('locale=');
  });
});
