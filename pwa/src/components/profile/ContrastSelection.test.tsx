import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '@/components/common/LocaleProvider';
import { setLocale } from '@/locales';
import { ContrastSelection } from './ContrastSelection';

const contrastState = vi.hoisted(() => ({
  contrastMode: 'standard' as 'standard' | 'high',
  setLocalContrastMode: vi.fn(),
}));

const familyState = vi.hoisted(() => ({
  selectedFamilyMemberId: 'member-123' as string | null,
  familyMembers: [{ id: 'member-123', name: 'Alex', contrastMode: 'standard' as const }] as Array<{
    id: string;
    name: string;
    contrastMode: 'standard' | 'high' | null;
  }>,
  updateMemberPreferences: vi.fn(),
}));

vi.mock('@/components/common/ContrastProvider', () => ({
  useContrast: () => ({
    contrastMode: contrastState.contrastMode,
    setLocalContrastMode: (next: 'standard' | 'high') => {
      contrastState.contrastMode = next;
      contrastState.setLocalContrastMode(next);
    },
  }),
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector?: (s: typeof familyState) => unknown) =>
    selector ? selector(familyState) : familyState,
}));

describe('ContrastSelection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    contrastState.contrastMode = 'standard';
    familyState.selectedFamilyMemberId = 'member-123';
    familyState.familyMembers = [{ id: 'member-123', name: 'Alex', contrastMode: 'standard' }];
  });

  it('renders readable sentence-case EN labels and unchecked switch state for standard', () => {
    render(<ContrastSelection />);

    const contrastSwitch = screen.getByRole('switch', { name: 'High contrast' });
    expect(contrastSwitch).toHaveAttribute('data-testid', 'contrast-switch');
    expect(contrastSwitch).toHaveAttribute('aria-checked', 'false');
    expect(contrastSwitch).toBeEnabled();
    expect(contrastSwitch.className).toContain('min-h-12');
    expect(screen.getByText('Stronger borders and darker text')).toBeInTheDocument();
  });

  it('renders accurate FR translations and checked switch state when French locale and high contrast are active', () => {
    setLocale('fr');
    contrastState.contrastMode = 'high';
    render(
      <LocaleProvider>
        <ContrastSelection />
      </LocaleProvider>
    );

    const contrastSwitch = screen.getByRole('switch', { name: 'Contraste élevé' });
    expect(contrastSwitch).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Bordures plus nettes et texte plus foncé')).toBeInTheDocument();
  });

  it('updates member preference via API without mutating local-only state when member is loaded', () => {
    contrastState.contrastMode = 'standard';
    render(<ContrastSelection />);

    fireEvent.click(screen.getByTestId('contrast-switch'));

    expect(familyState.updateMemberPreferences).toHaveBeenCalledWith('member-123', {
      contrastMode: 'high',
    });
    expect(contrastState.setLocalContrastMode).not.toHaveBeenCalled();
  });

  it('updates only local contrast without calling API when no member is selected', () => {
    familyState.selectedFamilyMemberId = null;
    familyState.familyMembers = [];
    contrastState.contrastMode = 'high';
    render(<ContrastSelection />);

    fireEvent.click(screen.getByTestId('contrast-switch'));

    expect(contrastState.setLocalContrastMode).toHaveBeenCalledExactlyOnceWith('standard');
    expect(familyState.updateMemberPreferences).not.toHaveBeenCalled();
  });
});
