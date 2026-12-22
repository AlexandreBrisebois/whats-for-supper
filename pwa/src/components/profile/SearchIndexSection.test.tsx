import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getSearchIndexStatus, triggerSearchBackfill } = vi.hoisted(() => ({
  getSearchIndexStatus: vi.fn<typeof import('@/lib/api/management').getSearchIndexStatus>(),
  triggerSearchBackfill: vi.fn<typeof import('@/lib/api/management').triggerSearchBackfill>(),
}));

vi.mock('@/lib/api/management', () => ({
  getSearchIndexStatus,
  triggerSearchBackfill,
}));

vi.mock('@/locales', () => ({
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => String(vars[key])),
}));

import { useAiCapabilityStore } from '@/components/ai/AiCapabilityProvider';
import { SearchIndexSection } from './SearchIndexSection';

describe('SearchIndexSection', () => {
  beforeEach(() => {
    useAiCapabilityStore.getState().setAiCapability('active', null);
    getSearchIndexStatus.mockReset().mockResolvedValue({
      totalReadyRecipes: 145,
      searchableRecipes: 142,
      enrichedRecipes: 139,
      activeIndexingJobs: 0,
      demoMode: false,
    });
    triggerSearchBackfill.mockReset().mockResolvedValue({
      message: 'Search index backfill triggered in the background.',
      queued: true,
    });
  });

  it('displays searchable and enriched counts with plain wrapped breakdown and zero checkmarks', async () => {
    const { container } = render(<SearchIndexSection />);
    await screen.findByText('142 of 145 searchable');
    expect(screen.getByText('139 smart-search enriched · 6 missing or paused')).toBeVisible();
    expect(screen.getByText('139 smart-search · 3 keyword-only · 3 not indexed')).toBeVisible();
    expect(container.textContent).not.toContain('✓');
    expect(container.textContent).not.toContain('✔');
  });

  it('triggers missing-only backfill (force=false), disables button, and refreshes status', async () => {
    getSearchIndexStatus
      .mockResolvedValueOnce({
        totalReadyRecipes: 145,
        searchableRecipes: 142,
        enrichedRecipes: 139,
        activeIndexingJobs: 0,
        demoMode: false,
      })
      .mockResolvedValueOnce({
        totalReadyRecipes: 145,
        searchableRecipes: 142,
        enrichedRecipes: 139,
        activeIndexingJobs: 6,
        demoMode: false,
      });

    render(<SearchIndexSection />);
    const missingBtn = await screen.findByRole('button', { name: 'Index missing recipes (6)' });
    expect(missingBtn).toHaveClass('min-h-12');

    fireEvent.click(missingBtn);
    await waitFor(() => expect(triggerSearchBackfill).toHaveBeenCalledWith(false));
    await screen.findByRole('status');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Refreshing search in background — no need to start it again.'
    );
    expect(screen.getByRole('status').textContent).not.toContain('✓');
    expect(missingBtn).toBeDisabled();
    expect(missingBtn).toHaveAttribute('aria-busy', 'true');
    expect(missingBtn).toHaveTextContent('Refreshing in background…');
    expect(getSearchIndexStatus).toHaveBeenCalledTimes(2);
  });

  it('renders disabled in-progress state when activeIndexingJobs is already > 0 on load', async () => {
    getSearchIndexStatus.mockResolvedValueOnce({
      totalReadyRecipes: 145,
      searchableRecipes: 142,
      enrichedRecipes: 139,
      activeIndexingJobs: 3,
      demoMode: false,
    });

    render(<SearchIndexSection />);
    const btn = await screen.findByTestId('search-index-missing-btn');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn).toHaveTextContent('Refreshing in background…');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Refreshing search in background — no need to start it again.'
    );
  });

  it('polls search status while activeIndexingJobs > 0 and re-enables when finished', async () => {
    vi.useFakeTimers();
    try {
      getSearchIndexStatus
        .mockResolvedValueOnce({
          totalReadyRecipes: 145,
          searchableRecipes: 142,
          enrichedRecipes: 139,
          activeIndexingJobs: 2,
          demoMode: false,
        })
        .mockResolvedValueOnce({
          totalReadyRecipes: 145,
          searchableRecipes: 144,
          enrichedRecipes: 141,
          activeIndexingJobs: 0,
          demoMode: false,
        });

      render(<SearchIndexSection />);
      await vi.waitFor(() => {
        expect(screen.getByTestId('search-index-missing-btn')).toBeDisabled();
      });

      await vi.advanceTimersByTimeAsync(5000);

      await vi.waitFor(() => {
        expect(screen.getByTestId('search-index-missing-btn')).toBeEnabled();
      });
      expect(screen.getByTestId('search-index-missing-btn')).toHaveTextContent(
        'Index missing recipes (4)'
      );
      expect(screen.queryByTestId('search-index-queued')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not expose full rebuild in Settings UI', async () => {
    render(<SearchIndexSection />);
    await screen.findByRole('button', { name: 'Index missing recipes (6)' });
    expect(screen.queryByTestId('search-index-rebuild-btn')).not.toBeInTheDocument();
  });

  it('keeps actions enabled and displays inline role="alert" when backfill rejects', async () => {
    triggerSearchBackfill.mockRejectedValueOnce(new Error('Network down'));
    render(<SearchIndexSection />);
    const missingBtn = await screen.findByRole('button', { name: 'Index missing recipes (6)' });
    fireEvent.click(missingBtn);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Could not start search reindex. Existing keyword search still works; try again.'
    );
    expect(missingBtn).toBeEnabled();
  });

  it('notes Demo Mode when demoMode is true without calling external embeddings', async () => {
    getSearchIndexStatus.mockResolvedValueOnce({
      totalReadyRecipes: 12,
      searchableRecipes: 12,
      enrichedRecipes: 12,
      activeIndexingJobs: 0,
      demoMode: true,
    });
    render(<SearchIndexSection />);
    await screen.findByText('12 of 12 searchable');
    expect(screen.getByTestId('search-index-demo-note')).toBeVisible();
    expect(screen.queryByTestId('search-index-missing-btn')).not.toBeInTheDocument();
  });

  it('hides the refresh button when AI is unconfigured and all recipes are keyword-searchable', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    getSearchIndexStatus.mockResolvedValueOnce({
      totalReadyRecipes: 277,
      searchableRecipes: 277,
      enrichedRecipes: 271,
      activeIndexingJobs: 0,
      demoMode: false,
    });
    render(<SearchIndexSection />);
    await screen.findByText('277 of 277 searchable');
    expect(screen.getByText('271 smart-search · 6 keyword-only · 0 not indexed')).toBeVisible();
    expect(screen.queryByTestId('search-index-missing-btn')).not.toBeInTheDocument();
  });

  it('shows only the not-indexed count on the refresh button when AI is unconfigured and recipes need keyword indexing', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    getSearchIndexStatus.mockResolvedValueOnce({
      totalReadyRecipes: 277,
      searchableRecipes: 274,
      enrichedRecipes: 271,
      activeIndexingJobs: 0,
      demoMode: false,
    });
    render(<SearchIndexSection />);
    const missingBtn = await screen.findByRole('button', { name: 'Index missing recipes (3)' });
    expect(missingBtn).toBeVisible();
  });

  it('hides the refresh button when AI is active and all recipes are smart-search enriched', async () => {
    useAiCapabilityStore.getState().setAiCapability('active', null);
    getSearchIndexStatus.mockResolvedValueOnce({
      totalReadyRecipes: 145,
      searchableRecipes: 145,
      enrichedRecipes: 145,
      activeIndexingJobs: 0,
      demoMode: false,
    });
    render(<SearchIndexSection />);
    await screen.findByText('145 of 145 searchable');
    expect(screen.queryByTestId('search-index-missing-btn')).not.toBeInTheDocument();
  });
});
