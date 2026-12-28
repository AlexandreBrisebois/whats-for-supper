import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: '/home',
  getFamilyMembers: vi.fn(),
  getCurrentFamilyMember: vi.fn(),
  setFamilyMemberCookie: vi.fn(),
  clearFamilyMemberCookie: vi.fn(),
  getFamilyMemberIdCookie: vi.fn(),
  setFamilyMemberIdCookie: vi.fn(),
  removeFamilyMemberIdCookie: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => mocks.pathname,
}));

vi.mock('@/lib/api/family', () => ({
  getFamilyMembers: (...args: unknown[]) => mocks.getFamilyMembers(...args),
  getCurrentFamilyMember: (...args: unknown[]) => mocks.getCurrentFamilyMember(...args),
  createFamilyMember: vi.fn(),
  updateFamilyMember: vi.fn(),
  updateFamilyMemberPreferences: vi.fn(),
  deleteFamilyMember: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  setFamilyMemberCookie: (...args: unknown[]) => mocks.setFamilyMemberCookie(...args),
  clearFamilyMemberCookie: (...args: unknown[]) => mocks.clearFamilyMemberCookie(...args),
}));

vi.mock('@/lib/identity/cookie', () => ({
  getFamilyMemberIdCookie: () => mocks.getFamilyMemberIdCookie(),
  setFamilyMemberIdCookie: (...args: unknown[]) => mocks.setFamilyMemberIdCookie(...args),
  removeFamilyMemberIdCookie: () => mocks.removeFamilyMemberIdCookie(),
}));

import { IdentityValidator } from './IdentityValidator';
import { useFamilyStore } from '@/store/familyStore';

const alex = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alex',
  browseViewMode: 'stack' as const,
  preferredLanguage: 'en',
  cookingViewMode: 'step-by-step' as const,
};

const jordan = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Jordan',
  browseViewMode: 'stack' as const,
  preferredLanguage: 'en',
  cookingViewMode: 'step-by-step' as const,
};

describe('IdentityValidator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pathname = '/home';
    mocks.getFamilyMemberIdCookie.mockReturnValue(undefined);
    mocks.getFamilyMembers.mockResolvedValue([alex]);
    mocks.getCurrentFamilyMember.mockResolvedValue(null);
    mocks.setFamilyMemberCookie.mockResolvedValue(undefined);
    mocks.clearFamilyMemberCookie.mockResolvedValue(undefined);

    useFamilyStore.setState({
      familyMembers: [],
      selectedFamilyMemberId: null,
      isLoading: false,
      error: null,
      _hasHydrated: true,
      hasLoaded: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('accepts initialMemberId synchronously without rendering null or calling GET /api/family/me', async () => {
    const html = renderToStaticMarkup(
      <IdentityValidator initialMemberId={alex.id}>
        <div data-testid="protected-content">Home Content</div>
      </IdentityValidator>
    );
    expect(html).toContain('Home Content');

    render(
      <IdentityValidator initialMemberId={alex.id}>
        <div data-testid="protected-content">Home Content</div>
      </IdentityValidator>
    );

    expect(screen.getByTestId('protected-content')).toBeInTheDocument();
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBe(alex.id);
    expect(mocks.getCurrentFamilyMember).not.toHaveBeenCalled();
    expect(mocks.setFamilyMemberCookie).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(mocks.getFamilyMembers).toHaveBeenCalledOnce();
    });
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('retains /api/family/me fallback when initialMemberId and readable client cookie are absent', async () => {
    let resolveMe!: (value: typeof alex | null) => void;
    mocks.getCurrentFamilyMember.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveMe = resolve;
      })
    );

    const { container } = render(
      <IdentityValidator initialMemberId={null}>
        <div data-testid="protected-content">Home Content</div>
      </IdentityValidator>
    );

    expect(container).toBeEmptyDOMElement();
    await waitFor(() => {
      expect(mocks.getCurrentFamilyMember).toHaveBeenCalledOnce();
    });

    await act(async () => {
      resolveMe(alex);
    });

    await waitFor(() => {
      expect(screen.getByTestId('protected-content')).toBeInTheDocument();
    });
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBe(alex.id);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('redirects to /onboarding when initialMemberId and cookie are absent and /api/family/me yields no member', async () => {
    mocks.getCurrentFamilyMember.mockResolvedValueOnce(null);

    render(
      <IdentityValidator initialMemberId={null}>
        <div data-testid="protected-content">Home Content</div>
      </IdentityValidator>
    );

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith('/onboarding');
    });
    expect(screen.queryByTestId('protected-content')).not.toBeInTheDocument();
  });

  it('clears selection and redirects to /onboarding when a loaded non-empty roster excludes selectedFamilyMemberId', async () => {
    mocks.getFamilyMembers.mockResolvedValueOnce([jordan]);

    render(
      <IdentityValidator initialMemberId={alex.id}>
        <div data-testid="protected-content">Home Content</div>
      </IdentityValidator>
    );

    await waitFor(() => {
      expect(mocks.clearFamilyMemberCookie).toHaveBeenCalledOnce();
      expect(mocks.replace).toHaveBeenCalledWith('/onboarding');
    });
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBeNull();
  });

  it('skips family seeding, canRenderImmediately gating, and verifyIdentity on /hosting routes', async () => {
    mocks.pathname = '/hosting/t_guest_token';

    const html = renderToStaticMarkup(
      <IdentityValidator initialMemberId={alex.id}>
        <div data-testid="guest-content">Guest Page</div>
      </IdentityValidator>
    );
    expect(html).toContain('Guest Page');

    render(
      <IdentityValidator initialMemberId={alex.id}>
        <div data-testid="guest-content">Guest Page</div>
      </IdentityValidator>
    );

    expect(screen.getByTestId('guest-content')).toBeInTheDocument();
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBeNull();
    expect(mocks.getCurrentFamilyMember).not.toHaveBeenCalled();
    expect(mocks.getFamilyMembers).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('emits no console.log during normal validation and redirects', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENVIRONMENT', 'test');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    mocks.pathname = '/';
    const { unmount } = render(
      <IdentityValidator initialMemberId={alex.id}>
        <div>Landing</div>
      </IdentityValidator>
    );
    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith('/home');
    });
    unmount();

    mocks.replace.mockClear();
    mocks.pathname = '/home';
    useFamilyStore.setState({ selectedFamilyMemberId: null, hasLoaded: false });
    mocks.getCurrentFamilyMember.mockResolvedValueOnce(null);

    render(
      <IdentityValidator initialMemberId={null}>
        <div>Home</div>
      </IdentityValidator>
    );
    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith('/onboarding');
    });

    expect(logSpy).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
