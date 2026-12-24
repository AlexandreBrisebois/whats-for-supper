import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ReadyToReviewBadge } from './ReadyToReviewBadge';

const mockSearchRecipes = vi.fn();

vi.mock('@/lib/api/recipes', () => ({
  searchRecipes: (...args: unknown[]) => mockSearchRecipes(...args),
}));

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce(
      (acc, [name, val]) => acc.replaceAll(`{{${name}}}`, String(val)),
      fallback
    ),
}));

function makeResults(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `recipe-${index + 1}`,
    name: `Recipe ${index + 1}`,
    imageUrl: '',
    totalTime: null,
    rating: null,
    isDiscoverable: false,
    notes: null,
    reasons: [],
    importIssueStatus: 'readyToReview',
  }));
}

describe('ReadyToReviewBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when there are 0 ready-to-review recipes', async () => {
    mockSearchRecipes.mockResolvedValue({
      results: [],
      appliedFilters: { readyToReviewOnly: true },
      searchMode: null,
      resultPath: null,
      nextCursor: null,
    });

    const { container } = render(<ReadyToReviewBadge />);

    await waitFor(() =>
      expect(mockSearchRecipes).toHaveBeenCalledExactlyOnceWith({
        query: '',
        filters: { readyToReviewOnly: true },
        limit: 10,
      })
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('home-ready-to-review-badge')).toBeNull();
  });

  it('renders singular copy and links to /recipes?readyToReviewOnly=true for 1 recipe', async () => {
    mockSearchRecipes.mockResolvedValue({
      results: makeResults(1),
      appliedFilters: { readyToReviewOnly: true },
      searchMode: null,
      resultPath: null,
      nextCursor: null,
    });

    render(<ReadyToReviewBadge />);

    const link = await screen.findByRole('link', { name: '1 recipe ready for review' });
    expect(link).toBeVisible();
    expect(link).toHaveAttribute('data-testid', 'home-ready-to-review-badge');
    expect(link).toHaveAttribute('href', '/recipes?readyToReviewOnly=true');
  });

  it('renders plural copy for multiple recipes without nextCursor', async () => {
    mockSearchRecipes.mockResolvedValue({
      results: makeResults(3),
      appliedFilters: { readyToReviewOnly: true },
      searchMode: null,
      resultPath: null,
      nextCursor: null,
    });

    render(<ReadyToReviewBadge />);

    const link = await screen.findByRole('link', { name: '3 recipes ready for review' });
    expect(link).toBeVisible();
    expect(link).toHaveAttribute('href', '/recipes?readyToReviewOnly=true');
  });

  it('renders 10+ copy when nextCursor is present', async () => {
    mockSearchRecipes.mockResolvedValue({
      results: makeResults(10),
      appliedFilters: { readyToReviewOnly: true },
      searchMode: null,
      resultPath: null,
      nextCursor: 'cursor-page-2',
    });

    render(<ReadyToReviewBadge />);

    const link = await screen.findByRole('link', { name: '10+ recipes ready for review' });
    expect(link).toBeVisible();
    expect(link).toHaveAttribute('href', '/recipes?readyToReviewOnly=true');
  });

  it('fails silently and renders nothing when searchRecipes rejects', async () => {
    mockSearchRecipes.mockRejectedValue(new Error('Network error'));

    const { container } = render(<ReadyToReviewBadge />);

    await waitFor(() => expect(mockSearchRecipes).toHaveBeenCalledTimes(1));
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('home-ready-to-review-badge')).toBeNull();
  });
});
