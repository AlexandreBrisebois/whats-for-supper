import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useAiCapabilityStore } from '@/components/ai/AiCapabilityProvider';
import { useDemoMode } from '@/components/demo/DemoModeProvider';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import CaptureWithPdf from '../CaptureWithPdf';
import { ManualCaptureWorkspace } from './ManualCaptureWorkspace';

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockCreateManualRecipe = vi.fn();
const mockUploadUserRecipeHero = vi.fn();
const mockUploadRecipeOriginal = vi.fn();
const mockCaptureUrl = vi.fn();
const mockCreatePdfRecipe = vi.fn();
const mockParseRecipeBundleFile = vi.fn();
const mockImportRecipeShareBundle = vi.fn();
const mockSearchRecipes = vi.fn();
const mockLoadGoTo = vi.fn().mockResolvedValue(undefined);
const mockSaveGoTo = vi.fn().mockResolvedValue(undefined);

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/demo/DemoModeProvider', () => ({
  useDemoMode: vi.fn(() => ({ mode: false })),
}));

vi.mock('@/components/demo/DemoAiActionGate', () => ({
  DemoAiActionGate: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="demo-ai-gate">{children}</div>
  ),
}));

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en' as const, setLocale: vi.fn() }),
}));

vi.mock('@/hooks/useCapture', () => ({
  useCapture: () => ({
    images: [],
    reset: vi.fn(),
    addImage: vi.fn(),
    removeImage: vi.fn(),
    isSubmitting: false,
    submitRecipe: vi.fn(),
    submitUrl: vi.fn(),
    error: null,
    rating: 0,
    setRating: vi.fn(),
    notes: '',
    setNotes: vi.fn(),
    selectedDishPhotoIndex: 0,
    setSelectedDishPhotoIndex: vi.fn(),
  }),
}));

vi.mock('@/lib/api/recipes', () => ({
  createManualRecipe: (...args: unknown[]) => mockCreateManualRecipe(...args),
  uploadUserRecipeHero: (...args: unknown[]) => mockUploadUserRecipeHero(...args),
  uploadRecipeOriginal: (...args: unknown[]) => mockUploadRecipeOriginal(...args),
  captureUrl: (...args: unknown[]) => mockCaptureUrl(...args),
  createPdfRecipe: (...args: unknown[]) => mockCreatePdfRecipe(...args),
  parseRecipeBundleFile: (...args: unknown[]) => mockParseRecipeBundleFile(...args),
  importRecipeShareBundle: (...args: unknown[]) => mockImportRecipeShareBundle(...args),
  searchRecipes: (...args: unknown[]) => mockSearchRecipes(...args),
  getRecipe: vi.fn(),
}));

vi.mock('@/store/familyStore', () => {
  const state = {
    selectedFamilyMemberId: 'member-1',
    familySettings: { family_goto: { items: [] } },
    loadGoTo: (...args: unknown[]) => mockLoadGoTo(...args),
    saveGoTo: (...args: unknown[]) => mockSaveGoTo(...args),
  };
  const hook = Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
    getState: () => state,
  });
  return { useFamilyStore: hook };
});

vi.mock('@/store/captureStore', () => {
  const state = {
    pendingRecipes: [],
    addPendingRecipe: vi.fn(),
  };
  const hook = Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
    getState: () => state,
  });
  return { useCaptureStore: hook };
});

vi.mock('@/store/uiStore', () => ({
  useUiStore: (selector: (s: { addToast: () => void }) => unknown) =>
    selector({ addToast: vi.fn() }),
}));

describe('ManualCaptureWorkspace and adaptive /capture', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAiCapabilityStore.getState().setAiCapability('active', null);
    vi.mocked(useDemoMode).mockReturnValue({ mode: false } as ReturnType<typeof useDemoMode>);
    usePdfCaptureStore.setState({ selection: null });
    mockSearchRecipes.mockResolvedValue({ results: [] });
    mockCreateManualRecipe.mockResolvedValue({
      id: 'recipe-manual-1',
      name: 'Grandma Soup',
      isReady: true,
      heroSource: 'none',
    });
    mockUploadUserRecipeHero.mockResolvedValue({
      imageUrl: '/api/recipes/recipe-manual-1/hero',
      heroSource: 'user',
      etag: '1',
      updatedAt: '2026-12-20T00:00:00Z',
    });
    mockUploadRecipeOriginal.mockResolvedValue({ id: 0 });
    mockCaptureUrl.mockResolvedValue({ id: 'recipe-url-1' });
    mockCreatePdfRecipe.mockResolvedValue('recipe-pdf-1');
    mockImportRecipeShareBundle.mockResolvedValue({ id: 'recipe-bundle-1', name: 'Bundle Dish' });
  });

  it('preserves 1-tap AI-first capture when aiStatus is active and demoMode is false', () => {
    useAiCapabilityStore.getState().setAiCapability('active', null);
    render(<CaptureWithPdf />);
    expect(screen.queryByTestId('manual-capture-workspace')).toBeNull();
    expect(screen.getByTestId('capture-secondary-action-describe')).toBeInTheDocument();
  });

  it('renders ManualCaptureWorkspace without PausedAiCaptureNotice when aiStatus is unconfigured', () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    render(<CaptureWithPdf />);
    expect(screen.getByTestId('manual-capture-workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('paused-ai-capture-notice')).toBeNull();
    expect(screen.queryByTestId('demo-ai-gate')).toBeNull();
  });

  it('renders ManualCaptureWorkspace with PausedAiCaptureNotice when aiStatus is paused', () => {
    useAiCapabilityStore.getState().setAiCapability('paused', 'limit_reached');
    render(<CaptureWithPdf />);
    expect(screen.getByTestId('manual-capture-workspace')).toBeInTheDocument();
    const notice = screen.getByTestId('paused-ai-capture-notice');
    expect(notice).toBeInTheDocument();
    expect(notice.textContent).not.toMatch(/GEMINI_API_KEY|429|quota|RESOURCE_EXHAUSTED/i);
  });

  it('creates a manual recipe with Name required, optional dish cover, card photo, and vegetarian toggle', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    render(<ManualCaptureWorkspace />);

    const nameInput = screen.getByTestId('manual-recipe-name-input');
    fireEvent.change(nameInput, { target: { value: 'Grandma Soup' } });

    const detailsSummary = screen.getByTestId('manual-details-toggle');
    fireEvent.click(detailsSummary);

    const vegToggle = screen.getByTestId('manual-vegetarian-toggle');
    expect(vegToggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(vegToggle);
    expect(vegToggle).toHaveAttribute('aria-pressed', 'true');

    const dishCoverFile = new File(['cover'], 'dish.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('manual-dish-cover-input'), {
      target: { files: [dishCoverFile] },
    });

    const cardPhotoFile = new File(['card'], 'card.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('manual-card-photos-input'), {
      target: { files: [cardPhotoFile] },
    });

    fireEvent.click(screen.getByTestId('manual-recipe-submit'));

    await waitFor(() =>
      expect(mockCreateManualRecipe).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Grandma Soup',
          isVegetarian: true,
        })
      )
    );
    await waitFor(() =>
      expect(mockUploadUserRecipeHero).toHaveBeenCalledWith('recipe-manual-1', dishCoverFile)
    );
    await waitFor(() =>
      expect(mockUploadRecipeOriginal).toHaveBeenCalledWith('recipe-manual-1', cardPhotoFile)
    );
  });

  it('supports website link import in Zero-AI mode', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    render(<ManualCaptureWorkspace />);

    fireEvent.click(screen.getByTestId('manual-mode-link'));
    fireEvent.change(screen.getByTestId('manual-link-url-input'), {
      target: { value: 'https://example.com/soup' },
    });
    fireEvent.click(screen.getByTestId('manual-link-submit'));

    await waitFor(() =>
      expect(mockCaptureUrl).toHaveBeenCalledWith('https://example.com/soup', undefined, undefined)
    );
  });

  it('supports PDF card save in Zero-AI mode', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    render(<ManualCaptureWorkspace />);

    fireEvent.click(screen.getByTestId('manual-mode-pdf'));
    const pdfFile = new File(['%PDF-1.4'], 'recipe.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('manual-pdf-file-input'), {
      target: { files: [pdfFile] },
    });
    fireEvent.click(screen.getByTestId('manual-pdf-submit'));

    await waitFor(() =>
      expect(mockCreatePdfRecipe).toHaveBeenCalledWith(pdfFile, 0, '', 'member-1')
    );
  });

  it('supports multi-file .txt batch import with sequential import', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    mockParseRecipeBundleFile
      .mockResolvedValueOnce({
        version: '2.0',
        recipe: {
          name: 'First Dish',
          ingredients: ['1 cup flour'],
          instructions: ['Mix'],
          isSynthesized: false,
        },
        info: { bundleSource: 'manual' },
        hero: null,
        originals: [],
      })
      .mockResolvedValueOnce({
        version: '2.0',
        recipe: {
          name: 'Second Dish',
          ingredients: ['2 eggs'],
          instructions: ['Cook'],
          isSynthesized: false,
        },
        info: { bundleSource: 'manual' },
        hero: null,
        originals: [],
      });

    render(<ManualCaptureWorkspace />);

    fireEvent.click(screen.getByTestId('manual-mode-bundle'));
    const file1 = new File(['{}'], 'first.txt', { type: 'text/plain' });
    const file2 = new File(['{}'], 'second.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId('manual-bundle-files-input'), {
      target: { files: [file1, file2] },
    });

    await screen.findByTestId('multi-bundle-import-review');
    expect(screen.getByText('First Dish')).toBeInTheDocument();
    expect(screen.getByText('Second Dish')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('multi-bundle-import-submit'));

    await waitFor(() => expect(mockImportRecipeShareBundle).toHaveBeenCalledTimes(2));
  });

  it('renders CaptureHeader with X close button and returns from secondary modes before exiting', () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    render(<ManualCaptureWorkspace />);

    expect(screen.getByRole('heading', { name: 'Add a Recipe' })).toBeInTheDocument();
    const cancelBtn = screen.getByTestId('capture-cancel-btn');
    expect(cancelBtn).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('manual-mode-link'));
    expect(screen.getByRole('heading', { name: 'Paste recipe link' })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('capture-cancel-btn'));
    expect(screen.getByRole('heading', { name: 'Add a Recipe' })).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('capture-cancel-btn'));
    expect(mockPush).toHaveBeenCalledWith('/home');
  });
});
