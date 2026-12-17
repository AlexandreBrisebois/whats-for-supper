import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';

const mockPush = vi.fn();
let mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/capture',
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockSearchParams,
}));

let mockCaptureLocale: 'en' | 'fr' = 'en';

vi.mock('@/locales', () => ({
  t: (_key: string, defaultValue: string, localeArg?: 'en' | 'fr') =>
    localeArg === 'fr' && _key.startsWith('capture.') ? `fr:${_key}:${defaultValue}` : defaultValue,
  tWithVars: (_key: string, defaultValue: string, vars: any) => {
    let result = defaultValue;
    if (vars) {
      Object.keys(vars).forEach((k) => {
        result = result.replace(`{{${k}}}`, vars[k]);
      });
    }
    return result;
  },
  getLocale: () => mockCaptureLocale,
  setLocale: vi.fn(),
}));

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: mockCaptureLocale, setCurrentLocale: vi.fn() }),
}));

const mockAddImage = vi.fn();
const mockRemoveImage = vi.fn();
const mockResetCapture = vi.fn();
const mockSubmitRecipe = vi.fn().mockResolvedValue(null);
const mockSubmitUrl = vi.fn().mockResolvedValue(null);
const mockSetRating = vi.fn();
const mockSetNotes = vi.fn();
const mockSetSelectedDishPhotoIndex = vi.fn();
const mockReadCapturePace = vi.fn().mockResolvedValue('fast');
const mockFlushCaptureBatch = vi.fn().mockResolvedValue({ flushedBuckets: 1, flushedItems: 1 });
let mockCaptureImages: File[] = [];
let mockCaptureError: string | null = null;
let mockCaptureRating = 0;

vi.mock('@/lib/api/settings', () => ({
  readCapturePace: () => mockReadCapturePace(),
}));

vi.mock('@/lib/api/captures', () => ({
  flushCaptureBatch: () => mockFlushCaptureBatch(),
}));

vi.mock('@/hooks/useCapture', () => ({
  useCapture: () => ({
    images: mockCaptureImages,
    addImage: mockAddImage,
    removeImage: mockRemoveImage,
    reset: mockResetCapture,
    isSubmitting: false,
    submitRecipe: mockSubmitRecipe,
    submitUrl: mockSubmitUrl,
    clearError: vi.fn(),
    error: mockCaptureError,
    rating: mockCaptureRating,
    setRating: mockSetRating,
    notes: '',
    setNotes: mockSetNotes,
    selectedDishPhotoIndex: null,
    setSelectedDishPhotoIndex: mockSetSelectedDishPhotoIndex,
  }),
}));

const mockSaveGoTo = vi.fn().mockResolvedValue(undefined);
vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector?: (state: any) => any) => {
    const state = {
      loadGoTo: vi.fn().mockResolvedValue({ items: [] }),
      saveGoTo: mockSaveGoTo,
      familySettings: {
        family_goto: { items: [] },
      },
    };
    return selector ? selector(state) : state;
  },
}));

const mockDescribePost = vi.fn().mockResolvedValue({ data: { id: 'test-recipe-id' } });
const mockRecipesGet = vi.fn().mockResolvedValue({ recipes: [] });
const mockRecipeDelete = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      recipes: {
        get: (...args: unknown[]) => mockRecipesGet(...args),
        byId: (id: string) => ({
          delete: () => mockRecipeDelete(id),
        }),
        describe: {
          post: (...args: unknown[]) => mockDescribePost(...args),
        },
      },
      settings: {
        byKey: () => ({
          post: vi.fn().mockResolvedValue({ data: { key: 'family_goto', value: {} } }),
        }),
      },
    },
  },
}));

let mockNotifications: any[] = [];
vi.mock('@/store/libraryStore', () => {
  const subscribers: Set<(state: any) => void> = new Set();
  return {
    useLibraryStore: Object.assign(
      (selector: (state: any) => any) => selector({ notifications: mockNotifications }),
      {
        getState: () => ({
          notifications: mockNotifications,
          dismissNotification: vi.fn(),
        }),
        subscribe: vi.fn((callback: (state: any) => void) => {
          subscribers.add(callback);
          return () => subscribers.delete(callback);
        }),
      }
    ),
  };
});

import MinimalCapture from './MinimalCapture';
import { useUiStore } from '@/store/uiStore';

async function renderAndTriggerSuccess(intent?: string): Promise<void> {
  render(<MinimalCapture intent={intent} mode="describe" />);

  const nameInput = screen.getByPlaceholderText(/our family spaghetti/i);

  await act(async () => {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;
    nativeInputValueSetter?.call(nameInput, 'Test Recipe');
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });

  const synthesizeBtn = screen.getByRole('button', { name: /^save$/i });
  await act(async () => {
    synthesizeBtn.click();
  });

  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCaptureLocale = 'en';
  mockCaptureImages = [];
  mockCaptureError = null;
  mockCaptureRating = 0;
  mockNotifications = [];
  mockReadCapturePace.mockResolvedValue('fast');
  mockFlushCaptureBatch.mockResolvedValue({ flushedBuckets: 1, flushedItems: 1 });
  mockDescribePost.mockResolvedValue({ data: { id: 'test-recipe-id' } });
  mockRecipesGet.mockResolvedValue({ recipes: [] });
  mockRecipeDelete.mockResolvedValue(undefined);
  useUiStore.setState({ toasts: [] });
});

describe('MinimalCapture — immediate Save-and-Return-Home and unified header', () => {
  it('navigates immediately to /home on describe intake without showing capture-success-screen', async () => {
    await renderAndTriggerSuccess(undefined);

    expect(mockPush).toHaveBeenCalledWith('/home');
    expect(screen.queryByTestId('capture-success-screen')).not.toBeInTheDocument();
  });

  it('saves pending GOTO item before navigating immediately to /home when intent=goto', async () => {
    await renderAndTriggerSuccess('goto');

    expect(mockSaveGoTo).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/home');
    expect(screen.queryByTestId('capture-success-screen')).not.toBeInTheDocument();
  });

  it('navigates immediately to /home on accepted photo intake', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'pasta.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce('new-photo-id');

    render(<MinimalCapture />);
    fireEvent.click(screen.getByTestId('capture-save-btn'));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/home'));
    expect(screen.queryByTestId('capture-success-screen')).not.toBeInTheDocument();
  });

  it('navigates immediately to /home on accepted URL intake', async () => {
    mockSubmitUrl.mockResolvedValueOnce('new-url-id');
    render(<MinimalCapture initialUrl="https://example.com/recipe" />);

    fireEvent.click(screen.getByTestId('capture-url-save-btn'));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/home'));
    expect(screen.queryByTestId('capture-success-screen')).not.toBeInTheDocument();
  });

  it('renders open-cream header with 48x48 white circular cancel button and no Back button', async () => {
    render(<MinimalCapture initialUrl="https://example.com/recipe" />);

    const cancelBtn = screen.getByTestId('capture-cancel-btn');
    expect(cancelBtn).toHaveClass('h-12', 'w-12', 'rounded-full', 'bg-white', 'border-chrome-line');
    expect(screen.queryByTestId('capture-url-back-btn')).not.toBeInTheDocument();

    fireEvent.click(cancelBtn);
    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('renders URL duplicate advisory directly below capture-url-input', async () => {
    mockRecipesGet.mockResolvedValue({
      recipes: [{ id: 'existing-1', name: 'Existing Soup' }],
    });
    render(<MinimalCapture initialUrl="https://example.com/soup" />);

    const warning = await screen.findByTestId('duplicate-recipe-warning');
    const urlInput = screen.getByTestId('capture-url-input');
    expect(
      urlInput.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('calls addImage and provides visual feedback when files are dropped on the capture area', async () => {
    render(<MinimalCapture />);

    const captureArea = screen.getByTestId('capture-area');

    await act(async () => {
      fireEvent.dragOver(captureArea);
    });
    expect(captureArea.className).toContain('border-hearth-fill');
    expect(captureArea.className).toContain('bg-terracotta-50');

    const file = new File(['hello'], 'hello.png', { type: 'image/png' });

    await act(async () => {
      fireEvent.drop(captureArea, {
        dataTransfer: {
          files: [file],
        },
      });
    });

    expect(mockAddImage).toHaveBeenCalledWith(file);
    expect(captureArea.className).not.toContain('border-hearth-fill');
  });
});

describe('MinimalCapture — initial state rendering', () => {
  it('tab switcher is absent and capture controls are visible on load', () => {
    render(<MinimalCapture />);

    expect(screen.queryByTestId('capture-tab-camera')).not.toBeInTheDocument();
    expect(screen.queryByTestId('capture-tab-gallery')).not.toBeInTheDocument();
    expect(screen.queryByTestId('capture-tab-describe')).not.toBeInTheDocument();

    expect(screen.getByTestId('capture-take-photo-btn')).toBeInTheDocument();
    expect(screen.getByTestId('capture-pick-gallery-btn')).toBeInTheDocument();
    expect(screen.getByTestId('capture-secondary-action-describe')).toBeInTheDocument();

    expect(screen.queryByPlaceholderText(/our family spaghetti/i)).not.toBeInTheDocument();

    expect(screen.getByTestId('capture-secondary-action-link')).toBeInTheDocument();
  });

  it('clicking the link secondary action shows the URL review form', async () => {
    render(<MinimalCapture />);

    await act(async () => {
      screen.getByTestId('capture-secondary-action-link').click();
    });

    expect(screen.getByTestId('capture-url-review-heading')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/paste a recipe link/i)).toBeInTheDocument();
    expect(screen.getByTestId('capture-url-save-btn')).toBeInTheDocument();
  });

  it('clicking Cancel (x) from URL review form discards draft and navigates to /home', async () => {
    render(<MinimalCapture />);

    await act(async () => {
      screen.getByTestId('capture-secondary-action-link').click();
    });

    expect(screen.getByTestId('capture-url-input')).toBeInTheDocument();
    expect(screen.queryByTestId('capture-url-back-btn')).not.toBeInTheDocument();

    await act(async () => {
      screen.getByTestId('capture-cancel-btn').click();
    });

    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('clicking Describe link reveals the form and hides the describe link', async () => {
    render(<MinimalCapture />);

    expect(screen.queryByPlaceholderText(/our family spaghetti/i)).not.toBeInTheDocument();

    await act(async () => {
      screen.getByTestId('capture-secondary-action-describe').click();
    });

    expect(screen.getByPlaceholderText(/our family spaghetti/i)).toBeInTheDocument();

    expect(screen.queryByTestId('capture-secondary-action-describe')).not.toBeInTheDocument();
  });
});

describe('MinimalCapture — describe form validation', () => {
  it('synthesize button is disabled when recipe name is empty', async () => {
    render(<MinimalCapture />);

    await act(async () => {
      screen.getByTestId('capture-secondary-action-describe').click();
    });

    const synthesizeBtn = screen.getByTestId('capture-synthesize-btn');
    expect(synthesizeBtn).toBeDisabled();
    expect(screen.queryByTestId('describe-cancel-btn')).not.toBeInTheDocument();
  });
});

describe('MinimalCapture — Family Cookbook dual-mode contrast & accessibility', () => {
  it('uses semantic role tokens and accessible 48px+ targets on the landing screen', () => {
    render(<MinimalCapture />);

    const shutter = screen.getByTestId('capture-take-photo-btn');
    expect(shutter.className).toContain('bg-hearth-fill');
    expect(shutter.className).toContain('text-cream-100');

    const galleryBtn = screen.getByTestId('capture-pick-gallery-btn');
    expect(galleryBtn.className).toContain('min-h-12');
    expect(galleryBtn.className).toContain('text-hearth-ink');
    expect(galleryBtn.className).not.toContain('uppercase');

    const urlAction = screen.getByTestId('capture-secondary-action-link');
    expect(urlAction.className).toContain('min-h-12');
    expect(urlAction.className).toContain('text-ink-body');
    expect(urlAction.className).toContain('border-chrome-line');
    expect(urlAction.className).not.toContain('uppercase');
  });

  it('uses accessible labels, resize-y notes, and clean primary Button in describe mode', () => {
    render(<MinimalCapture mode="describe" />);

    const nameInput = screen.getByLabelText(/recipe name/i);
    expect(nameInput).toHaveAttribute('id');
    expect(nameInput.className).toContain('border-icon-affordance');
    expect(nameInput.className).toContain('text-ink-body');
    expect(nameInput.className).not.toContain('focus:outline-none');

    const notesInput = screen.getByLabelText(/description/i);
    expect(notesInput).toHaveAttribute('id');
    expect(notesInput.className).toContain('resize-y');
    expect(notesInput.className).not.toContain('resize-none');

    const submitBtn = screen.getByTestId('capture-synthesize-btn');
    expect(submitBtn.className).not.toContain('bg-terracotta');
  });

  it('associates URL input label, 48px+ rating polarity buttons, and renders URL error with role=alert', async () => {
    mockSubmitUrl.mockRejectedValueOnce(new Error('Could not extract recipe from this URL.'));
    render(<MinimalCapture initialUrl="https://example.com/recipe" />);

    const urlInput = screen.getByLabelText(/link url/i);
    expect(urlInput).toHaveAttribute('id');
    expect(urlInput.className).toContain('border-icon-affordance');

    const rating1 = screen.getByTestId('capture-rating-1');
    expect(rating1).toHaveAttribute('type', 'button');
    expect(rating1).toHaveAttribute('aria-pressed', 'false');
    expect(rating1.className).toContain('min-h-12');
    fireEvent.click(rating1);
    expect(mockSetRating).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByTestId('capture-url-save-btn'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not extract recipe from this URL.');
    expect(alert.className).toContain('border-hearth-line');
    expect(alert.className).toContain('bg-terracotta-50');
    expect(alert.className).toContain('text-hearth-ink');
  });

  it('uses native button thumbnails, >=48px remove target, polarity rating, alert error, and revokes blob URLs on remove and unmount', () => {
    const createSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((file: Blob | MediaSource) => `blob:${(file as File).name}`);
    const originalRevokeDesc = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    const revokeMock = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeMock,
    });

    try {
      const photoA = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
      const photoB = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
      mockCaptureImages = [photoA, photoB];
      mockCaptureRating = 2;
      mockCaptureError = 'Photo upload failed.';

      const view = render(<MinimalCapture />);

      const thumb0 = screen.getByTestId('capture-photo-thumb-0');
      expect(thumb0.tagName).toBe('BUTTON');
      expect(thumb0).toHaveAttribute('type', 'button');

      const removeBtn = screen.getByRole('button', { name: /remove photo 1/i });
      expect(removeBtn.className).toContain('h-12');
      expect(removeBtn.className).toContain('w-12');

      const rating2 = screen.getByTestId('capture-rating-2');
      expect(rating2).toHaveAttribute('aria-pressed', 'true');
      expect(rating2).toHaveTextContent('Like');
      expect(rating2.className).toContain('text-garden-ink');
      expect(rating2.className).toContain('bg-white');
      expect(rating2.querySelector('svg')).toBeNull();

      const photoNotes = screen.getByLabelText(/notes/i);
      expect(photoNotes.className).toContain('resize-y');

      const photoAlert = screen.getByRole('alert');
      expect(photoAlert).toHaveTextContent('Photo upload failed.');
      expect(photoAlert.className).toContain('text-hearth-ink');

      expect(createSpy).toHaveBeenCalledTimes(2);

      mockCaptureImages = [photoB];
      view.rerender(<MinimalCapture />);
      expect(revokeMock).toHaveBeenCalledWith('blob:a.jpg');

      view.unmount();
      expect(revokeMock).toHaveBeenCalledWith('blob:b.jpg');
    } finally {
      createSpy.mockRestore();
      if (originalRevokeDesc) {
        Object.defineProperty(URL, 'revokeObjectURL', originalRevokeDesc);
      } else {
        delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
      }
    }
  });

  it('reacts to locale changes via useLocale in MinimalCapture', () => {
    mockCaptureLocale = 'fr';
    render(<MinimalCapture />);

    expect(screen.getByTestId('capture-pick-gallery-btn')).toHaveTextContent(
      'fr:capture.pickFromGallery:'
    );
    expect(screen.getByTestId('capture-secondary-action-link')).toHaveTextContent(
      'fr:capture.pasteRecipeLink:'
    );
  });

  it('commits to photo capture when photos exist, surfaces the + cue and sticky save dock, and restores journeys when cleared', () => {
    const createSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((file: Blob | MediaSource) => `blob:${(file as File).name}`);
    try {
      const view = render(<MinimalCapture />);

      expect(screen.getByTestId('capture-secondary-action-link')).toBeInTheDocument();
      expect(screen.getByTestId('capture-secondary-action-describe')).toBeInTheDocument();
      expect(screen.getByTestId('capture-secondary-action-import')).toBeInTheDocument();
      expect(screen.queryByTestId('capture-take-photo-plus-badge')).not.toBeInTheDocument();
      expect(screen.queryByTestId('capture-add-photo-tile')).not.toBeInTheDocument();
      expect(screen.queryByTestId('capture-save-dock')).not.toBeInTheDocument();
      expect(screen.getByTestId('capture-take-photo-btn')).toHaveAttribute(
        'aria-label',
        'Take a photo'
      );
      expect(screen.getByTestId('capture-pick-gallery-btn')).toHaveTextContent('Pick from Gallery');

      mockCaptureImages = [new File(['a'], 'a.jpg', { type: 'image/jpeg' })];
      view.rerender(<MinimalCapture />);

      expect(screen.queryByTestId('capture-secondary-action-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('capture-secondary-action-describe')).not.toBeInTheDocument();
      expect(screen.queryByTestId('capture-secondary-action-import')).not.toBeInTheDocument();
      expect(screen.queryByTestId('capture-take-photo-plus-badge')).not.toBeInTheDocument();
      expect(screen.getByTestId('capture-take-photo-btn')).toHaveAttribute(
        'aria-label',
        'Take another photo'
      );
      expect(screen.getByTestId('capture-pick-gallery-btn')).toHaveTextContent('Add from Gallery');

      const dock = screen.getByTestId('capture-save-dock');
      expect(dock.className).toContain('fixed');
      expect(dock.className).toContain('bottom-0');
      expect(screen.getByTestId('capture-save-btn')).toBeInTheDocument();

      const addTile = screen.getByTestId('capture-add-photo-tile');
      expect(addTile).toHaveTextContent('Add photo');
      expect(addTile).toHaveAttribute('aria-label', 'Take another photo');
      const cameraInput = document.querySelector(
        'input[type="file"][capture="environment"]'
      ) as HTMLInputElement;
      const cameraClickSpy = vi.spyOn(cameraInput, 'click');
      fireEvent.click(addTile);
      expect(cameraClickSpy).toHaveBeenCalledTimes(1);
      cameraClickSpy.mockRestore();

      mockCaptureImages = [];
      view.rerender(<MinimalCapture />);
      expect(screen.getByTestId('capture-secondary-action-link')).toBeInTheDocument();
      expect(screen.getByTestId('capture-secondary-action-describe')).toBeInTheDocument();
      expect(screen.getByTestId('capture-secondary-action-import')).toBeInTheDocument();
      expect(screen.queryByTestId('capture-add-photo-tile')).not.toBeInTheDocument();
      expect(screen.queryByTestId('capture-save-dock')).not.toBeInTheDocument();
    } finally {
      createSpy.mockRestore();
    }
  });
});

describe('MinimalCapture — safe returnTo navigation', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockSubmitRecipe.mockClear();
    mockCaptureImages = [];
    mockSearchParams = new URLSearchParams();
  });

  it('returns to /recipes on save when returnTo=/recipes', async () => {
    mockSearchParams = new URLSearchParams('returnTo=/recipes');
    mockCaptureImages = [new File(['img'], 'dish.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce({ id: 'recipe-123' });

    render(<MinimalCapture />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-save-btn'));
    });

    expect(mockPush).toHaveBeenCalledWith('/recipes');
  });

  it('returns to /recipes on Cancel when returnTo=/recipes', () => {
    mockSearchParams = new URLSearchParams('returnTo=/recipes');
    render(<MinimalCapture />);

    fireEvent.click(screen.getByTestId('capture-cancel-btn'));
    expect(mockPush).toHaveBeenCalledWith('/recipes');
  });

  it.each(['https://evil.example', '//evil.example', 'javascript:alert(1)', ''])(
    'falls back to /home on unsafe or empty returnTo (%s)',
    (unsafeReturnTo) => {
      mockSearchParams = unsafeReturnTo
        ? new URLSearchParams({ returnTo: unsafeReturnTo })
        : new URLSearchParams();
      render(<MinimalCapture />);

      fireEvent.click(screen.getByTestId('capture-cancel-btn'));
      expect(mockPush).toHaveBeenCalledWith('/home');
    }
  );
});

describe('MinimalCapture — rapid scan, session-sticky pace, and exit auto-flush', () => {
  it('stays on /capture, increments saved pill, resets draft, and sticks No rush across + Add and mode switches', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'card1.jpg', { type: 'image/jpeg' })];
    mockResetCapture.mockImplementation(() => {
      mockCaptureImages = [];
    });
    mockSubmitRecipe.mockResolvedValueOnce('photo-1');
    mockSubmitUrl.mockResolvedValueOnce('url-2');
    mockDescribePost.mockResolvedValueOnce({ data: { id: 'desc-3' } });

    const view = render(<MinimalCapture />);
    const noRush = await waitFor(() => {
      const el = screen.getByTestId('capture-no-rush-checkbox');
      expect(el).not.toBeChecked();
      return el;
    });
    fireEvent.click(noRush);
    expect(noRush).toBeChecked();

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    expect(mockSubmitRecipe).toHaveBeenCalledWith('economy');
    expect(mockResetCapture).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('capture-saved-count')).toHaveTextContent('1 saved');

    view.rerender(<MinimalCapture />);
    fireEvent.click(screen.getByTestId('capture-secondary-action-link'));
    expect(screen.getByTestId('capture-no-rush-checkbox')).toBeChecked();
    fireEvent.change(screen.getByTestId('capture-url-input'), {
      target: { value: 'https://example.com/tart' },
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    expect(mockSubmitUrl).toHaveBeenCalledWith('https://example.com/tart', 'economy');
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('capture-saved-count')).toHaveTextContent('2 saved');

    fireEvent.click(screen.getByTestId('capture-secondary-action-describe'));
    expect(screen.getByTestId('capture-no-rush-checkbox')).toBeChecked();
    fireEvent.change(screen.getByPlaceholderText(/our family spaghetti/i), {
      target: { value: 'Quick Crepes' },
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    expect(mockDescribePost).toHaveBeenCalledWith({
      name: 'Quick Crepes',
      description: 'Quick Crepes',
      processingPace: 'economy',
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('capture-saved-count')).toHaveTextContent('3 saved');

    fireEvent.click(screen.getByTestId('capture-cancel-btn'));
    expect(mockFlushCaptureBatch).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('keeps draft and counter unchanged when + Add fails, and does not flush when only fast items were saved', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'card1.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce(null);

    render(<MinimalCapture />);
    await waitFor(() => expect(screen.getByTestId('capture-no-rush-checkbox')).not.toBeChecked());

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    expect(mockResetCapture).not.toHaveBeenCalled();
    expect(screen.queryByTestId('capture-saved-count')).not.toBeInTheDocument();

    mockSubmitRecipe.mockResolvedValueOnce('fast-photo-1');
    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });
    expect(mockSubmitRecipe).toHaveBeenLastCalledWith('fast');
    expect(screen.getByTestId('capture-saved-count')).toHaveTextContent('1 saved');

    fireEvent.click(screen.getByTestId('capture-cancel-btn'));
    expect(mockFlushCaptureBatch).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('preselects No rush when household default is economy, allows unchecking for fast, and does not flush from primary Save', async () => {
    mockReadCapturePace.mockResolvedValue('economy');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'tonight.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce('tonight-id');

    render(<MinimalCapture />);
    const noRush = await waitFor(() => {
      const el = screen.getByTestId('capture-no-rush-checkbox');
      expect(el).toBeChecked();
      return el;
    });
    expect(screen.getByTestId('capture-no-rush-hint')).toHaveTextContent(
      'Uncheck to prepare now (~2 min)'
    );

    fireEvent.click(noRush);
    expect(noRush).not.toBeChecked();
    expect(screen.queryByTestId('capture-no-rush-hint')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-save-btn'));
    });

    expect(mockSubmitRecipe).toHaveBeenCalledWith('fast');
    expect(mockFlushCaptureBatch).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('still navigates on X even when flushCaptureBatch rejects', async () => {
    mockFlushCaptureBatch.mockRejectedValueOnce(new Error('Flush failed'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'card.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce('econ-1');

    render(<MinimalCapture />);
    await waitFor(() => expect(screen.getByTestId('capture-no-rush-checkbox')).not.toBeChecked());

    fireEvent.click(screen.getByTestId('capture-no-rush-checkbox'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    fireEvent.click(screen.getByTestId('capture-cancel-btn'));
    expect(mockFlushCaptureBatch).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('saves pending GOTO and returns Home even from + Add when intent=goto', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'goto.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce('goto-photo-1');

    render(<MinimalCapture intent="goto" />);
    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    expect(mockSaveGoTo).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/home');
  });

  it('renders French saved counter and dock copy', async () => {
    mockCaptureLocale = 'fr';
    mockReadCapturePace.mockResolvedValue('economy');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-photo');
    mockCaptureImages = [new File(['img'], 'fr.jpg', { type: 'image/jpeg' })];
    mockSubmitRecipe.mockResolvedValueOnce('fr-1');

    render(<MinimalCapture />);
    await waitFor(() => expect(screen.getByTestId('capture-no-rush-checkbox')).toBeChecked());

    expect(screen.getByTestId('capture-save-btn')).toHaveTextContent('fr:capture.save:Save');
    expect(screen.getByTestId('capture-add-another-btn')).toHaveTextContent(
      'fr:capture.addAnother:+ Add'
    );
    expect(screen.getByTestId('capture-no-rush-hint')).toHaveTextContent(
      'fr:capture.noRushUncheckHint:Uncheck to prepare now (~2 min)'
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-add-another-btn'));
    });

    expect(screen.getByTestId('capture-saved-count')).toHaveTextContent('fr:capture.savedCountOne');
  });
});
