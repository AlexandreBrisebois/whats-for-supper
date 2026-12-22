import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const mockGetCaptureFailures = vi.fn();
const mockGetCaptureFailureDetails = vi.fn();
const mockRetryCaptureFailure = vi.fn();
const mockClearCaptureFailure = vi.fn();

vi.mock('@/lib/api/captures', () => ({
  getCaptureFailures: (...args: unknown[]) => mockGetCaptureFailures(...args),
  getCaptureFailureDetails: (...args: unknown[]) => mockGetCaptureFailureDetails(...args),
  retryCaptureFailure: (...args: unknown[]) => mockRetryCaptureFailure(...args),
  clearCaptureFailure: (...args: unknown[]) => mockClearCaptureFailure(...args),
}));

vi.mock('@/locales', () => ({
  t: (_key: string, defaultValue: string) => defaultValue,
  tWithVars: (_key: string, defaultValue: string, vars: Record<string, any>) => {
    let result = defaultValue;
    for (const [k, v] of Object.entries(vars)) {
      result = result.replace(`{{${k}}}`, String(v));
    }
    return result;
  },
}));

import { FailedCapturesSection } from './FailedCapturesSection';

function buildFailure(overrides: Record<string, unknown> = {}) {
  return {
    id: '880e8400-e29b-41d4-a716-446655440040',
    workflowInstanceId: '880e8400-e29b-41d4-a716-446655440040',
    recipeId: '990e8400-e29b-41d4-a716-446655440041',
    sourceWorkflowId: 'url-import',
    sourceType: 'url',
    previewText: 'https://example.com/recipe',
    friendlyReason: "We couldn't read the recipe page. The site may be blocking import right now.",
    failureCode: 'url_unreadable',
    status: 'failed',
    retryCount: 0,
    isReady: false,
    createdAt: new Date().toISOString(),
    lastFailedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('FailedCapturesSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCaptureFailures.mockResolvedValue([]);
    mockGetCaptureFailureDetails.mockResolvedValue({
      workflowInstanceId: '880e8400-e29b-41d4-a716-446655440040',
      recipeId: '990e8400-e29b-41d4-a716-446655440041',
      sourceWorkflowId: 'url-import',
      sourceType: 'url',
      failedStep: 'extract_recipe',
      friendlyReason: "We couldn't read the recipe page.",
      errorMessage: 'Timeout',
      stackTrace: 'at ExtractRecipe.cs:10',
      retryCount: 0,
      lastFailedAt: new Date().toISOString(),
    });
    mockRetryCaptureFailure.mockResolvedValue({ queued: true });
    mockClearCaptureFailure.mockResolvedValue({
      cleared: true,
      cleanupCommandId: '770e8400-e29b-41d4-a716-446655440042',
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('hides the section when no failures are available', async () => {
    await act(async () => {
      render(<FailedCapturesSection />);
    });
    await waitFor(() => expect(screen.queryByTestId('failed-captures-section')).toBeNull());
  });

  it('renders each failure row with data-testid and friendly reason', async () => {
    const failure = buildFailure();
    mockGetCaptureFailures.mockResolvedValue([failure]);

    await act(async () => {
      render(<FailedCapturesSection />);
    });

    await waitFor(() => {
      expect(screen.getByTestId(`failed-capture-${failure.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`failed-capture-reason-${failure.id}`)).toBeInTheDocument();
    });
  });

  it('action-retry-<id> tap calls retryCaptureFailure with the failure id', async () => {
    const failure = buildFailure();
    mockGetCaptureFailures.mockResolvedValue([failure]);

    await act(async () => {
      render(<FailedCapturesSection />);
    });

    await waitFor(() => {
      expect(screen.getByTestId(`action-retry-${failure.id}`)).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId(`action-retry-${failure.id}`));
    });

    expect(mockRetryCaptureFailure).toHaveBeenCalledWith(failure.id);
  });

  it('shows action-retry-<id>-retrying after successful retry tap', async () => {
    const failure = buildFailure();
    mockGetCaptureFailures.mockResolvedValue([failure]);
    mockRetryCaptureFailure.mockResolvedValue({ queued: true });

    await act(async () => {
      render(<FailedCapturesSection />);
    });

    await waitFor(() => {
      expect(screen.getByTestId(`action-retry-${failure.id}`)).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId(`action-retry-${failure.id}`));
    });

    await waitFor(() => {
      expect(screen.getByTestId(`action-retry-${failure.id}-retrying`)).toBeInTheDocument();
    });
  });

  it('does not render an empty recovery card', async () => {
    mockGetCaptureFailures.mockResolvedValue([]);

    await act(async () => {
      render(<FailedCapturesSection />);
    });

    expect(screen.queryByTestId('failed-captures-section')).toBeNull();
  });

  it('uses inline confirmation (never window.confirm) with Cancel left and Delete/Dismiss right, and resets on rejection', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const failure = buildFailure({ isReady: false });
    mockGetCaptureFailures.mockResolvedValue([failure]);

    await act(async () => {
      render(<FailedCapturesSection />);
    });

    await waitFor(() => {
      expect(screen.getByTestId(`failed-capture-${failure.id}`)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId(`action-clear-${failure.id}`));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(mockClearCaptureFailure).not.toHaveBeenCalled();

    const confirmBox = screen.getByTestId(`clear-confirm-${failure.id}`);
    expect(confirmBox).toHaveClass('bg-white', 'border-hearth-line');

    const cancelBtn = screen.getByTestId(`action-clear-cancel-${failure.id}`);
    const confirmClearBtn = screen.getByTestId(`action-clear-confirm-${failure.id}`);
    expect(cancelBtn).toHaveTextContent('Cancel');
    expect(confirmClearBtn).toHaveTextContent('Delete');
    expect(
      cancelBtn.compareDocumentPosition(confirmClearBtn) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    fireEvent.click(cancelBtn);
    expect(screen.queryByTestId(`clear-confirm-${failure.id}`)).toBeNull();
    expect(mockClearCaptureFailure).not.toHaveBeenCalled();

    mockClearCaptureFailure.mockRejectedValueOnce(new Error('network error'));
    fireEvent.click(screen.getByTestId(`action-clear-${failure.id}`));
    fireEvent.click(screen.getByTestId(`action-clear-confirm-${failure.id}`));
    await waitFor(() => {
      expect(screen.queryByTestId(`clear-confirm-${failure.id}`)).toBeNull();
      expect(screen.getByTestId(`action-retry-error-${failure.id}`)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId(`action-clear-${failure.id}`));
    fireEvent.click(screen.getByTestId(`action-clear-confirm-${failure.id}`));

    await waitFor(() => {
      expect(mockClearCaptureFailure).toHaveBeenCalledWith(failure.id);
      expect(screen.queryByTestId(`failed-capture-${failure.id}`)).not.toBeInTheDocument();
    });
  });

  it('uses Family Cookbook >= 48px [Retry | Copy | Trash2] row, copies technical details neutrally, and zero checkmarks', async () => {
    const failure = buildFailure({ previewText: 'https://example.com/recipe', isReady: true });
    mockGetCaptureFailures.mockResolvedValue([failure]);

    const { container } = render(<FailedCapturesSection />);
    const retry = await screen.findByTestId(`action-retry-${failure.id}`);
    const copy = screen.getByTestId(`action-copy-${failure.id}`);
    const clear = screen.getByTestId(`action-clear-${failure.id}`);

    expect(retry).toHaveClass('min-h-12', 'flex-1', 'text-xs');
    expect(copy).toHaveClass('h-12', 'w-12');
    expect(clear).toHaveClass(
      'h-12',
      'w-12',
      'border-hearth-line',
      'bg-terracotta-50',
      'text-hearth-ink'
    );
    expect(container.textContent).not.toMatch(/[✓✔✅]/);

    fireEvent.click(copy);
    await waitFor(() => expect(mockGetCaptureFailureDetails).toHaveBeenCalledWith(failure.id));
    expect(await screen.findByTestId(`failed-capture-copied-${failure.id}`)).toHaveTextContent(
      'Details copied'
    );

    fireEvent.click(clear);
    expect(screen.getByTestId(`action-clear-confirm-${failure.id}`)).toHaveTextContent('Dismiss');
  });

  it('shows inline load error with Retry when initial failures read fails, and recovers on Retry', async () => {
    const failure = buildFailure();
    mockGetCaptureFailures.mockRejectedValueOnce(new Error('network error'));

    render(<FailedCapturesSection />);

    const errorBanner = await screen.findByTestId('failed-captures-load-error');
    expect(errorBanner).toBeInTheDocument();
    expect(errorBanner).toHaveAttribute('role', 'alert');

    mockGetCaptureFailures.mockResolvedValueOnce([failure]);
    fireEvent.click(screen.getByTestId('failed-captures-retry'));

    await screen.findByTestId(`failed-capture-${failure.id}`);
    expect(screen.queryByTestId('failed-captures-load-error')).toBeNull();
  });

  it('reconciles retry-requested rows on manual Refresh (drops gone rows and re-enables Retry for still-failed rows)', async () => {
    const resolved = buildFailure({ id: 'failure-resolved' });
    const failedAgain = buildFailure({ id: 'failure-again' });
    mockGetCaptureFailures.mockResolvedValueOnce([resolved, failedAgain]);

    render(<FailedCapturesSection />);

    await screen.findByTestId(`action-retry-${resolved.id}`);
    fireEvent.click(screen.getByTestId(`action-retry-${resolved.id}`));
    fireEvent.click(screen.getByTestId(`action-retry-${failedAgain.id}`));

    await waitFor(() => {
      expect(screen.getByTestId(`action-retry-${resolved.id}-retrying`)).toHaveTextContent(
        'Retry requested'
      );
      expect(screen.getByTestId(`action-retry-${failedAgain.id}-retrying`)).toHaveTextContent(
        'Retry requested'
      );
    });

    mockGetCaptureFailures.mockResolvedValueOnce([failedAgain]);
    fireEvent.click(screen.getByTestId('failed-captures-refresh'));

    await waitFor(() => {
      expect(screen.queryByTestId(`failed-capture-${resolved.id}`)).toBeNull();
      expect(screen.getByTestId(`action-retry-${failedAgain.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`action-retry-${failedAgain.id}-retrying`)).toBeNull();
    });
  });
});
