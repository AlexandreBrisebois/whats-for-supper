import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import InvitePage from './page';

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  params: new URLSearchParams(),
  selectFamilyMember: vi.fn(),
  completeOnboarding: vi.fn(),
  validateHearthSecret: vi.fn(),
  setHearthCookie: vi.fn(),
  setFamilyMemberCookie: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => state.params,
}));
vi.mock('@/locales', () => ({ t: (_key: string, fallback: string) => fallback }));
vi.mock('@/hooks/useFamily', () => ({
  useFamily: () => ({ selectFamilyMember: state.selectFamilyMember }),
}));
vi.mock('@/store/onboardingStore', () => ({
  useOnboardingStore: (fn: (s: typeof state) => unknown) => fn(state),
}));
vi.mock('@/lib/auth', () => ({
  validateHearthSecret: state.validateHearthSecret,
  setHearthCookie: state.setHearthCookie,
  setFamilyMemberCookie: state.setFamilyMemberCookie,
}));

describe('InvitePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.params = new URLSearchParams('secret=s&memberId=m1&redirect=/planner');
    state.validateHearthSecret.mockResolvedValue(true);
    state.setHearthCookie.mockResolvedValue(undefined);
    state.selectFamilyMember.mockResolvedValue(undefined);
  });

  it('selects the member, completes onboarding and goes to the redirect target', async () => {
    render(<InvitePage />);
    await waitFor(() => expect(state.replace).toHaveBeenCalledExactlyOnceWith('/planner'));
    expect(state.selectFamilyMember).toHaveBeenCalledExactlyOnceWith('m1');
    expect(state.completeOnboarding).toHaveBeenCalledOnce();
    expect(state.setFamilyMemberCookie).not.toHaveBeenCalled();
  });

  it('skips onboarding and goes to /profile when member selection rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.selectFamilyMember.mockRejectedValueOnce(new Error('boom'));
    render(<InvitePage />);
    await waitFor(() => expect(state.replace).toHaveBeenCalledExactlyOnceWith('/profile'));
    expect(state.setHearthCookie).toHaveBeenCalledWith('s');
    expect(state.completeOnboarding).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('shows the invalid state when the secret is rejected', async () => {
    state.validateHearthSecret.mockResolvedValue(false);
    render(<InvitePage />);
    expect(await screen.findByText('Invalid invite link')).toBeInTheDocument();
    expect(state.replace).not.toHaveBeenCalled();
  });
});
