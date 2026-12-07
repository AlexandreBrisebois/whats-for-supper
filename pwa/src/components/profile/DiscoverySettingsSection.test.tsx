import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getDiscoveryStatus: vi.fn(),
}));

vi.mock('@/lib/api/management', () => ({
  getDiscoveryStatus: mocks.getDiscoveryStatus,
}));

vi.mock('@/locales', () => ({
  t: (_key: string, defaultValue: string) => defaultValue,
  tWithVars: (_key: string, defaultValue: string, vars: Record<string, string | number>) => {
    let result = defaultValue;
    for (const [k, v] of Object.entries(vars)) {
      result = result.replace(`{{${k}}}`, String(v));
    }
    return result;
  },
}));

import { DiscoverySettingsSection } from './DiscoverySettingsSection';

describe('DiscoverySettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading status while fetching discovery status', () => {
    mocks.getDiscoveryStatus.mockImplementation(() => new Promise(() => {}));

    render(<DiscoverySettingsSection />);

    expect(screen.getByRole('status')).toHaveTextContent('Checking discovery status…');
  });

  it('renders In discovery and In cooldown counts without duplicating counts in the heading', async () => {
    mocks.getDiscoveryStatus.mockResolvedValue({
      inDiscoveryCount: 98,
      inCooldownCount: 14,
    });

    render(<DiscoverySettingsSection />);

    const inDiscoveryTile = await screen.findByTestId('discovery-status-in-discovery');
    const inCooldownTile = screen.getByTestId('discovery-status-in-cooldown');

    expect(screen.getByRole('heading', { name: 'Discovery' })).toBeInTheDocument();
    expect(inDiscoveryTile).toHaveTextContent('98');
    expect(inDiscoveryTile).toHaveTextContent('In discovery');
    expect(inDiscoveryTile).toHaveTextContent('Ready to vote');
    expect(inCooldownTile).toHaveTextContent('14');
    expect(inCooldownTile).toHaveTextContent('In cooldown');
    expect(inCooldownTile).toHaveTextContent('Searchable · resting');
    expect(screen.getByTestId('discovery-settings-section').textContent).not.toContain('✓');
  });

  it('keeps the In cooldown tile visible when inCooldownCount is 0', async () => {
    mocks.getDiscoveryStatus.mockResolvedValue({
      inDiscoveryCount: 112,
      inCooldownCount: 0,
    });

    render(<DiscoverySettingsSection />);

    const inCooldownTile = await screen.findByTestId('discovery-status-in-cooldown');
    expect(inCooldownTile).toBeVisible();
    expect(inCooldownTile).toHaveTextContent('0');
    expect(inCooldownTile).toHaveTextContent('In cooldown');
    expect(inCooldownTile).toHaveTextContent('None resting now');
  });

  it('surfaces an inline alert on load failure and recovers on retry', async () => {
    mocks.getDiscoveryStatus
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ inDiscoveryCount: 42, inCooldownCount: 5 });

    render(<DiscoverySettingsSection />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Unable to check discovery status.');

    fireEvent.click(screen.getByRole('button', { name: 'Retry discovery status' }));

    await waitFor(() => {
      expect(screen.getByTestId('discovery-status-in-discovery')).toHaveTextContent('42');
    });
    expect(screen.getByTestId('discovery-status-in-cooldown')).toHaveTextContent('5');
  });

  it('links View discovery recipes directly to /recipes?discoverableOnly=true', async () => {
    mocks.getDiscoveryStatus.mockResolvedValue({
      inDiscoveryCount: 98,
      inCooldownCount: 14,
    });

    render(<DiscoverySettingsSection />);

    const link = await screen.findByTestId('discovery-view-recipes-link');
    expect(link).toHaveAttribute('href', '/recipes?discoverableOnly=true');
    expect(link).toHaveTextContent('View discovery recipes');
  });

  it('toggles the How it works flyout between collapsed and expanded states', async () => {
    mocks.getDiscoveryStatus.mockResolvedValue({
      inDiscoveryCount: 98,
      inCooldownCount: 14,
    });

    render(<DiscoverySettingsSection />);

    const toggle = await screen.findByTestId('discovery-how-it-works-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('How it works');
    expect(screen.queryByTestId('discovery-how-it-works-body')).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Hide details');
    const body = screen.getByTestId('discovery-how-it-works-body');
    expect(body).toHaveTextContent('Keep voting fresh without hiding recipes.');
    expect(body).toHaveTextContent('Supper recipes with Ask the Family on appear in Discovery.');
    expect(body).toHaveTextContent('Cooldown recipes stay searchable in Recipes anytime.');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('How it works');
    expect(screen.queryByTestId('discovery-how-it-works-body')).not.toBeInTheDocument();
  });
});
