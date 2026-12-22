import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  setFamilyMemberCookie: vi.fn(),
  clearFamilyMemberCookie: vi.fn(),
  getFamilyMembers: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock('@/lib/auth', () => ({
  setFamilyMemberCookie: (...args: unknown[]) => mocks.setFamilyMemberCookie(...args),
  clearFamilyMemberCookie: (...args: unknown[]) => mocks.clearFamilyMemberCookie(...args),
}));

vi.mock('@/lib/api/family', () => ({
  getFamilyMembers: (...args: unknown[]) => mocks.getFamilyMembers(...args),
  getCurrentFamilyMember: vi.fn(),
  createFamilyMember: vi.fn(),
  updateFamilyMember: vi.fn(),
  updateFamilyMemberPreferences: vi.fn(),
  deleteFamilyMember: vi.fn(),
}));

vi.mock('@/locales', () => ({
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    Object.entries(vars ?? {}).reduce(
      (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
      fallback
    ),
}));

import { useFamilyStore } from '@/store/familyStore';
import { useOnboardingStore } from '@/store/onboardingStore';
import OnboardingPage from './page';

describe('OnboardingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getFamilyMembers.mockResolvedValue([
      { id: 'member-alex', name: 'Alex' },
      { id: 'member-jordan', name: 'Jordan' },
    ]);
    useFamilyStore.setState({
      familyMembers: [],
      selectedFamilyMemberId: null,
      isLoading: false,
      error: null,
      hasLoaded: false,
    });
    useOnboardingStore.setState({ hasCompletedOnboarding: false });
  });

  it('executes a single awaited cookie Server Action before routing to /home', async () => {
    let resolveCookie!: () => void;
    mocks.setFamilyMemberCookie.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveCookie = resolve;
        })
    );

    render(<OnboardingPage />);

    const alexButton = await screen.findByText('Alex');
    fireEvent.click(alexButton);

    await waitFor(() => expect(mocks.setFamilyMemberCookie).toHaveBeenCalledTimes(1));
    expect(mocks.setFamilyMemberCookie).toHaveBeenCalledWith('member-alex');
    expect(mocks.replace).not.toHaveBeenCalled();

    resolveCookie();

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/home'));
    expect(mocks.setFamilyMemberCookie).toHaveBeenCalledTimes(1);
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBe('member-alex');
    expect(useOnboardingStore.getState().hasCompletedOnboarding).toBe(true);
  });

  it('shows a single load error with Retry instead of the empty invitation when member read fails, and recovers on Retry', async () => {
    mocks.getFamilyMembers.mockRejectedValueOnce(new Error('network down'));

    render(<OnboardingPage />);

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(screen.getByTestId('family-list-error')).toBeInTheDocument();
    expect(screen.queryByText('No family members yet. Add one below!')).toBeNull();

    mocks.getFamilyMembers.mockResolvedValueOnce([{ id: 'member-alex', name: 'Alex' }]);
    fireEvent.click(screen.getByTestId('family-list-retry'));

    await screen.findByText('Alex');
    expect(screen.queryByTestId('family-list-error')).toBeNull();
  });

  it('still shows the empty invitation when member read resolves empty', async () => {
    mocks.getFamilyMembers.mockResolvedValueOnce([]);

    render(<OnboardingPage />);

    await screen.findByText('No family members yet. Add one below!');
    expect(screen.queryByTestId('family-list-error')).toBeNull();
  });
});
