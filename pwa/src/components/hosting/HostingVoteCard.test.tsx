import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

let onDragEnd: ((event: unknown, info: unknown) => void) | undefined;

vi.mock('framer-motion', () => ({
  motion: {
    div: ({
      children,
      onDragEnd: dragEnd,
      animate: _animate,
      transition: _transition,
      whileTap: _whileTap,
      drag: _drag,
      dragControls: _dragControls,
      dragListener: _dragListener,
      dragConstraints: _dragConstraints,
      dragElastic: _dragElastic,
      dragMomentum: _dragMomentum,
      ...props
    }: any) => {
      if (dragEnd) onDragEnd = dragEnd;
      return <div {...props}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
  useMotionValue: () => ({ get: () => 0, set: vi.fn() }),
  useTransform: () => ({ get: () => 0 }),
  useAnimation: () => ({ start: vi.fn().mockResolvedValue(undefined) }),
  useMotionValueEvent: vi.fn(),
  useDragControls: () => ({ start: vi.fn() }),
}));

import { HostingVoteCard, type HostingVoteDish } from './HostingVoteCard';

const DISHES: HostingVoteDish[] = [
  {
    recipeId: '11111111-1111-4111-8111-111111111111',
    title: 'Homemade Lasagna',
    description: 'Layered pasta, slow-simmered ragu & ricotta',
    heroUrl: '/api/recipes/11111111-1111-4111-8111-111111111111/hero',
  },
  {
    recipeId: '22222222-2222-4222-8222-222222222222',
    title: 'Herb Roast Chicken',
    description: 'Crispy skin with rosemary',
    heroUrl: '',
  },
];

describe('HostingVoteCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onDragEnd = undefined;
  });

  it('renders counter above, photo, title, description, ✕/♥ buttons, and occasion context below without cook time, ingredients, or counts', () => {
    const onVote = vi.fn();
    render(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={onVote}
        contextLabel="Grandma's Birthday · Sat, Dec 19"
        locale="en"
      />
    );

    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Homemade Lasagna' })).toBeInTheDocument();
    expect(screen.getByText('Layered pasta, slow-simmered ragu & ricotta')).toBeInTheDocument();
    expect(screen.getByText("Grandma's Birthday · Sat, Dec 19")).toBeInTheDocument();

    expect(screen.queryByText(/READY IN/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ingredients/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/votes/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();
    expect(screen.queryByText('Date changed')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hosting-vote-like'));
    expect(onVote).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', 'like');

    fireEvent.click(screen.getByTestId('hosting-vote-pass'));
    expect(onVote).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', 'pass');
  });

  it.each([
    [80, 0, null],
    [0, 500, null],
    [80.01, 0, 'like'],
    [0, 500.01, 'like'],
    [-80, 0, null],
    [0, -500, null],
    [-80.01, 0, 'pass'],
    [0, -500.01, 'pass'],
  ])(
    'matches DiscoveryCard swipe thresholds offset=%s velocity=%s -> %s',
    async (offset, velocity, expectedVote) => {
      const onVote = vi.fn();
      render(
        <HostingVoteCard
          dishes={[DISHES[0]!]}
          currentIndex={0}
          onVote={onVote}
          contextLabel="Grandma's Birthday · Sat, Dec 19"
          locale="en"
        />
      );

      await onDragEnd!(null, { offset: { x: offset, y: 0 }, velocity: { x: velocity, y: 0 } });
      if (expectedVote) {
        expect(onVote).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', expectedVote);
      } else {
        expect(onVote).not.toHaveBeenCalled();
      }
    }
  );

  it('renders clean fallback when image fails to load or heroUrl is empty', () => {
    render(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Grandma's Birthday · Sat, Dec 19"
        locale="en"
      />
    );

    const img = screen.getByRole('img', { name: 'Homemade Lasagna' });
    fireEvent.error(img);

    expect(screen.queryByRole('img', { name: 'Homemade Lasagna' })).not.toBeInTheDocument();
    expect(
      screen.getByTestId('hosting-vote-card-image-fallback-11111111-1111-4111-8111-111111111111')
    ).toBeInTheDocument();
  });

  it('renders Saving your picks banner only when savingBanner is true', () => {
    const { rerender } = render(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Grandma's Birthday · Sat, Dec 19"
        locale="en"
        savingBanner={false}
      />
    );

    expect(screen.queryByText("Saving your picks… we'll keep trying")).not.toBeInTheDocument();

    rerender(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Grandma's Birthday · Sat, Dec 19"
        locale="en"
        savingBanner={true}
      />
    );

    expect(screen.getByText("Saving your picks… we'll keep trying")).toBeInTheDocument();
  });

  it('renders Date changed badge next to occasion context only when dateChanged is true (EN & FR)', () => {
    const { rerender } = render(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Grandma's Birthday · Sat, Dec 26"
        dateChanged={false}
        locale="en"
      />
    );

    expect(screen.getByText("Grandma's Birthday · Sat, Dec 26")).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();
    expect(screen.queryByText('Date changed')).not.toBeInTheDocument();

    rerender(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Grandma's Birthday · Sat, Dec 26"
        dateChanged={true}
        locale="en"
      />
    );

    const enBadge = screen.getByTestId('hosting-date-changed-badge');
    expect(enBadge).toHaveTextContent('Date changed');
    expect(enBadge.parentElement).toHaveTextContent("Grandma's Birthday · Sat, Dec 26");

    rerender(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Fête de Grand-maman · sam. 26 déc."
        dateChanged={true}
        locale="fr"
      />
    );

    const frBadge = screen.getByTestId('hosting-date-changed-badge');
    expect(frBadge).toHaveTextContent('Date modifiée');
    expect(frBadge.parentElement).toHaveTextContent('Fête de Grand-maman · sam. 26 déc.');
  });

  it('expands the card stack with flex-1 and places the context strip above the stack', () => {
    render(
      <HostingVoteCard
        dishes={DISHES}
        currentIndex={0}
        onVote={vi.fn()}
        contextLabel="Grandma's Birthday · Sat, Dec 19"
        locale="en"
      />
    );

    const stack = screen.getByTestId('hosting-vote-stack');
    expect(stack.className).toContain('flex-1');
    expect(stack.className).toContain('min-h-0');
    expect(stack.className).toContain('isolate');
    expect(stack.className).not.toContain('h-[340px]');
    expect(stack.className).not.toContain('min-h-[320px]');

    const contextText = screen.getByText("Grandma's Birthday · Sat, Dec 19");
    expect(
      Boolean(contextText.compareDocumentPosition(stack) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
  });
});
