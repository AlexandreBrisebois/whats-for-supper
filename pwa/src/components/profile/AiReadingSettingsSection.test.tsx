import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { checkAiStatus, fillUnfinished } = vi.hoisted(() => ({
  checkAiStatus: vi.fn<typeof import('@/lib/api/settings').checkAiCapabilityStatus>(),
  fillUnfinished: vi.fn<typeof import('@/lib/api/settings').fillUnfinishedRecipes>(),
}));

vi.mock('@/lib/api/settings', () => ({
  checkAiCapabilityStatus: checkAiStatus,
  fillUnfinishedRecipes: fillUnfinished,
}));

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en', setLocale: vi.fn() }),
}));

import { useAiCapabilityStore } from '@/components/ai/AiCapabilityProvider';
import { AiReadingSettingsSection } from './AiReadingSettingsSection';

describe('AiReadingSettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAiCapabilityStore.getState().setAiCapability('active', null);
  });

  it('omits the section completely when aiStatus is unconfigured', () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    const { container } = render(<AiReadingSettingsSection />);
    expect(container.firstChild).toBeNull();
  });

  it('shows Check again when paused and transitions to active when check succeeds', async () => {
    useAiCapabilityStore.getState().setAiCapability('paused', 'limit_reached');
    checkAiStatus.mockImplementation(async () => {
      useAiCapabilityStore.getState().setAiCapability('active', null);
      return { aiStatus: 'active', aiPausedReason: null, checkedAt: '2026-04-06T12:00:00Z' };
    });

    render(<AiReadingSettingsSection />);

    expect(screen.getByText('Recipe Assistant')).toBeInTheDocument();
    const checkBtn = screen.getByTestId('ai-reading-check-again');
    fireEvent.click(checkBtn);

    await waitFor(() => {
      expect(checkAiStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('ai-reading-fill-unfinished')).toBeInTheDocument();
    });
  });

  it('shows plain-language status without search index or embeddings jargon when active and triggers fillUnfinishedRecipes', async () => {
    fillUnfinished.mockResolvedValue(3);

    render(<AiReadingSettingsSection />);

    const section = screen.getByTestId('ai-reading-settings-section');
    expect(section.textContent).not.toMatch(/search index|embeddings/i);

    fireEvent.click(screen.getByTestId('ai-reading-fill-unfinished'));

    await waitFor(() => {
      expect(fillUnfinished).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('ai-reading-fill-status')).toHaveTextContent('3');
    });
  });

  it('keeps How it works collapsed by default and toggles plain-language guidance', () => {
    render(<AiReadingSettingsSection />);

    const toggle = screen.getByTestId('ai-reading-how-it-works-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('How it works');
    expect(screen.queryByTestId('ai-reading-how-it-works-body')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Hide details');
    expect(screen.getByTestId('ai-reading-how-it-works-body')).toHaveTextContent(
      'Complete unfinished recipes overnight.'
    );

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('ai-reading-how-it-works-body')).not.toBeInTheDocument();
  });
});
