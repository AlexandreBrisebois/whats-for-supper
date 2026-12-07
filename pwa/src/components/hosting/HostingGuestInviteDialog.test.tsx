import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  issueHostingParticipantLink: vi.fn(),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    issueHostingParticipantLink: mocks.issueHostingParticipantLink,
  };
});

import { setLocale } from '@/locales';
import { HostingGuestInviteDialog } from './HostingGuestInviteDialog';

describe('HostingGuestInviteDialog', () => {
  const originalShare = navigator.share;
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: originalShare });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
  });

  it('transitions Generating -> Ready -> Link copied!, formats share text, and omits passphrase/LAN warnings', async () => {
    let resolveLink!: (value: { participantId: string; token: string; path: string }) => void;
    mocks.issueHostingParticipantLink.mockReturnValue(
      new Promise((resolve) => {
        resolveLink = resolve;
      })
    );

    render(
      <HostingGuestInviteDialog
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        participant={{
          id: 'p-1',
          kind: 'guest',
          displayName: 'Grandma',
          status: 'notYet',
          included: true,
        }}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/Generating/i)).toBeInTheDocument();
    expect(screen.getByTestId('hosting-invite-copy')).toBeDisabled();

    resolveLink({
      participantId: 'p-1',
      token: 't_abc123',
      path: '/hosting/t_abc123',
    });

    const expectedUrl = `${window.location.origin}/hosting/t_abc123`;
    await waitFor(() => {
      expect(screen.getByTestId('hosting-invite-link')).toHaveTextContent(expectedUrl);
    });

    expect(screen.getByTestId('hosting-invite-copy')).toBeEnabled();
    expect(screen.getByTestId('hosting-invite-share')).toBeEnabled();
    expect(screen.queryByText(/passphrase/i)).toBeNull();
    expect(screen.queryByText(/HTTPS|LAN|Wi-Fi/i)).toBeNull();

    fireEvent.click(screen.getByTestId('hosting-invite-copy'));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expectedUrl);
      expect(screen.getByText('Link copied!')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('hosting-invite-share'));
    expect(navigator.share).toHaveBeenCalledWith({
      title: "Grandma's Birthday",
      text: `Grandma, help pick the menu for Grandma's Birthday on Sat, Dec 19: ${expectedUrl}`,
      url: expectedUrl,
    });
  });

  it('shows inline failure with Try again and Copy disabled when link issuance fails', async () => {
    mocks.issueHostingParticipantLink
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        participantId: 'p-1',
        token: 't_abc123',
        path: '/hosting/t_abc123',
      });

    render(
      <HostingGuestInviteDialog
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        participant={{
          id: 'p-1',
          kind: 'guest',
          displayName: 'Grandma',
          status: 'notYet',
          included: true,
        }}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Could not load Grandma's invite link.")).toBeInTheDocument();
    });
    expect(screen.getByTestId('hosting-invite-copy')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    await waitFor(() => {
      expect(screen.getByTestId('hosting-invite-link')).toHaveTextContent('/hosting/t_abc123');
    });
    expect(screen.getByTestId('hosting-invite-copy')).toBeEnabled();
  });
});
