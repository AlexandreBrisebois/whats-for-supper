import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ChangeEvent } from 'react';
import { ROUTES } from '@/lib/constants/routes';

const mockPush = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en', setCurrentLocale: vi.fn() }),
}));

vi.mock('@/locales', () => ({
  t: (_key: string, defaultValue: string) => defaultValue,
}));

const mockResetCapture = vi.fn();
const mockAddImage = vi.fn();
const mockRemoveImage = vi.fn();
const mockSubmitRecipe = vi.fn();
const mockSubmitUrl = vi.fn();
const mockSetRating = vi.fn();
const mockSetNotes = vi.fn();
const mockSetSelectedDishPhotoIndex = vi.fn();

let mockCaptureImages: File[] = [];
let mockIsSubmitting = false;

vi.mock('@/hooks/useCapture', () => ({
  useCapture: () => ({
    images: mockCaptureImages,
    reset: mockResetCapture,
    addImage: mockAddImage,
    removeImage: mockRemoveImage,
    isSubmitting: mockIsSubmitting,
    submitRecipe: mockSubmitRecipe,
    submitUrl: mockSubmitUrl,
    error: null,
    rating: 0,
    setRating: mockSetRating,
    notes: '',
    setNotes: mockSetNotes,
    selectedDishPhotoIndex: null,
    setSelectedDishPhotoIndex: mockSetSelectedDishPhotoIndex,
  }),
}));

const mockRecipesGet = vi.fn();
const mockDescribePost = vi.fn();
const mockGotoGet = vi.fn();
const mockGotoPut = vi.fn();

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      recipes: {
        get: (...args: unknown[]) => mockRecipesGet(...args),
        describe: {
          post: (...args: unknown[]) => mockDescribePost(...args),
        },
      },
      goto: {
        get: (...args: unknown[]) => mockGotoGet(...args),
        put: (...args: unknown[]) => mockGotoPut(...args),
      },
    },
  },
}));

const mockParseRecipeBundleFile = vi.fn();
const mockImportRecipeShareBundle = vi.fn();

vi.mock('@/lib/api/recipes', () => ({
  parseRecipeBundleFile: (...args: unknown[]) => mockParseRecipeBundleFile(...args),
  importRecipeShareBundle: (...args: unknown[]) => mockImportRecipeShareBundle(...args),
}));

import { useFamilyStore } from '@/store/familyStore';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import { useCaptureStore } from '@/store/captureStore';
import { useLibraryStore } from '@/store/libraryStore';
import { resolveSafeReturnTo, useMinimalCaptureController } from './useMinimalCaptureController';

function makeFileChangeEvent(file: File | undefined): ChangeEvent<HTMLInputElement> {
  const input = {
    files: file ? [file] : [],
    value: 'C:\\fakepath\\file',
  } as unknown as HTMLInputElement;
  return {
    target: input,
    currentTarget: input,
  } as unknown as ChangeEvent<HTMLInputElement>;
}

describe('resolveSafeReturnTo', () => {
  it('returns HOME for null, undefined, or empty values', () => {
    expect(resolveSafeReturnTo(null)).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo(undefined)).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('   ')).toBe(ROUTES.HOME);
  });

  it('allows relative internal routes and trims whitespace', () => {
    expect(resolveSafeReturnTo('/plan')).toBe('/plan');
    expect(resolveSafeReturnTo('  /plan?day=2026-01-01  ')).toBe('/plan?day=2026-01-01');
  });

  it('rejects protocol-relative, external schemes, and control characters', () => {
    expect(resolveSafeReturnTo('//evil.com')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('https://evil.com')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('javascript:alert(1)')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('/home\nLocation: evil')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('/home\r\n')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('/home\t')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('/home\0')).toBe(ROUTES.HOME);
    expect(resolveSafeReturnTo('/http:foo')).toBe('/http:foo');
  });
});

describe('useMinimalCaptureController', () => {
  let createObjectURLSpy: ReturnType<typeof vi.fn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.fn>;
  let objectUrlCounter = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockSearchParams = new URLSearchParams();
    mockCaptureImages = [];
    mockIsSubmitting = false;
    objectUrlCounter = 0;

    createObjectURLSpy = vi.fn(() => `blob:photo-${++objectUrlCounter}`);
    revokeObjectURLSpy = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });

    mockRecipesGet.mockResolvedValue({ recipes: [] });
    mockDescribePost.mockResolvedValue({ data: { id: 'recipe-desc-1' } });
    mockSubmitRecipe.mockResolvedValue('recipe-photo-1');
    mockSubmitUrl.mockResolvedValue('recipe-url-1');
    mockGotoGet.mockResolvedValue({ data: { items: [] } });
    mockGotoPut.mockResolvedValue(undefined);

    usePdfCaptureStore.getState().reset();
    useCaptureStore.setState({ pendingRecipes: [] });
    useLibraryStore.setState({ notifications: [] });
    useFamilyStore.setState({
      selectedFamilyMemberId: 'member-1',
      familySettings: {},
      gotoLoaded: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('photo object-URL lifecycle', () => {
    it('creates object URLs for added photos, deduplicates identical metadata, revokes removed ones, and revokes all on unmount', () => {
      const fileA = new File(['aaa'], 'dish.jpg', { type: 'image/jpeg' });
      const fileADup = new File(['bbb'], 'dish.jpg', { type: 'image/jpeg' });
      const fileB = new File(['cccc'], 'side.png', { type: 'image/png' });

      mockCaptureImages = [fileA, fileADup];
      const { result, rerender, unmount } = renderHook(() => useMinimalCaptureController({}));

      expect(result.current.photoEntries.map((e) => e.key)).toEqual([
        'dish.jpg:3:image/jpeg#0',
        'dish.jpg:3:image/jpeg#1',
      ]);
      expect(result.current.photoUrlMap).toEqual({
        'dish.jpg:3:image/jpeg#0': 'blob:photo-1',
        'dish.jpg:3:image/jpeg#1': 'blob:photo-2',
      });
      expect(createObjectURLSpy).toHaveBeenCalledTimes(2);

      // Remove second duplicate and add fileB
      mockCaptureImages = [fileA, fileB];
      rerender();

      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:photo-2');
      expect(createObjectURLSpy).toHaveBeenCalledTimes(3);
      expect(result.current.photoUrlMap).toEqual({
        'dish.jpg:3:image/jpeg#0': 'blob:photo-1',
        'side.png:4:image/png#0': 'blob:photo-3',
      });

      unmount();
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:photo-1');
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:photo-3');
    });
  });

  describe('appendGotoItem', () => {
    it('awaits loadGoTo and reads latest familySettings before saving so existing Go-To items are never wiped', async () => {
      let resolveInitialGoto!: (value: {
        data: { items: Array<{ description: string; recipeId?: string; status: string }> };
      }) => void;
      mockGotoGet.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveInitialGoto = resolve;
          })
      );

      const { result } = renderHook(() => useMinimalCaptureController({ intent: 'goto' }));

      // Submit immediately BEFORE initial loadGoTo() settles
      let savePromise!: Promise<void>;
      act(() => {
        savePromise = result.current.handleSave();
      });

      // Now settle the initial loadGoTo() with an existing Go-To item
      await act(async () => {
        resolveInitialGoto({
          data: {
            items: [{ description: 'Existing Tacos', recipeId: 'existing-1', status: 'pending' }],
          },
        });
        await savePromise;
      });

      expect(mockGotoPut).toHaveBeenCalledTimes(1);
      expect(mockGotoPut).toHaveBeenCalledWith({
        items: [
          { description: 'Existing Tacos', recipeId: 'existing-1', status: 'pending' },
          { description: 'Your captured recipe', recipeId: 'recipe-photo-1', status: 'pending' },
        ],
      });
    });

    it('does not load or save Go-To items when intent is not goto', async () => {
      const { result } = renderHook(() => useMinimalCaptureController({}));

      await act(async () => {
        await result.current.handleSave();
      });

      expect(mockGotoGet).not.toHaveBeenCalled();
      expect(mockGotoPut).not.toHaveBeenCalled();
    });
  });

  describe('duplicate-check debounce and cancellation', () => {
    it('debounces URL duplicate checks by 500ms and ignores stale in-flight responses when input is cleared', async () => {
      let resolveStale!: (val: { recipes: Array<{ id: string; name: string }> }) => void;
      mockRecipesGet.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStale = resolve;
          })
      );

      const { result } = renderHook(() => useMinimalCaptureController({}));

      act(() => {
        result.current.setUrlInput('https://example.com/soup');
      });

      // Before 500ms debounce, no request should be fired
      act(() => {
        vi.advanceTimersByTime(499);
      });
      expect(mockRecipesGet).not.toHaveBeenCalled();

      // At 500ms, request fires
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(mockRecipesGet).toHaveBeenCalledTimes(1);
      expect(mockRecipesGet).toHaveBeenCalledWith({
        queryParameters: { url: 'https://example.com/soup' },
      });

      // User clears input before stale response arrives
      act(() => {
        result.current.setUrlInput('');
      });
      await act(async () => {
        vi.advanceTimersByTime(0);
      });
      expect(result.current.urlDuplicate).toBeNull();

      // Stale response resolves late — must NOT overwrite cleared warning
      await act(async () => {
        resolveStale({ recipes: [{ id: 'stale-1', name: 'Stale Soup' }] });
      });
      expect(result.current.urlDuplicate).toBeNull();
    });

    it('debounces describe name duplicate checks by 500ms and ignores stale in-flight responses when name changes', async () => {
      let resolveFirst!: (val: { recipes: Array<{ id: string; name: string }> }) => void;
      mockRecipesGet
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            })
        )
        .mockResolvedValueOnce({ recipes: [] });

      const { result } = renderHook(() => useMinimalCaptureController({}));

      act(() => {
        result.current.setDescribeName('Chili');
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(mockRecipesGet).toHaveBeenCalledWith({
        queryParameters: { name: 'Chili' },
      });

      // User updates name before first request resolves
      act(() => {
        result.current.setDescribeName('New Salad');
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(result.current.describeDuplicate).toBeNull();

      // First stale response resolves late — must NOT overwrite updated state
      await act(async () => {
        resolveFirst({ recipes: [{ id: 'stale-chili', name: 'Chili' }] });
      });
      expect(result.current.describeDuplicate).toBeNull();
    });
  });

  describe('bundle import and PDF validation', () => {
    it('rejects non-text/AI files when preparedOnly is true', async () => {
      const { result } = renderHook(() => useMinimalCaptureController({ preparedOnly: true }));
      const imgFile = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });

      await act(async () => {
        await result.current.handleRecipeBundleFileChange(makeFileChangeEvent(imgFile));
      });

      expect(result.current.bundleImportError).toBe('Choose a shared recipe text file (.txt).');
      expect(mockParseRecipeBundleFile).not.toHaveBeenCalled();
    });

    it('validates PDF selection for memberId, isGoto, and file size, and stages valid PDFs', async () => {
      // Missing memberId
      useFamilyStore.setState({ selectedFamilyMemberId: null });
      const { result, rerender } = renderHook(
        ({ intent }: { intent?: string }) => useMinimalCaptureController({ intent }),
        { initialProps: { intent: undefined as string | undefined } }
      );
      const validPdf = new File(['%PDF-1.4'], 'cookbook.pdf', { type: 'application/pdf' });

      await act(async () => {
        await result.current.handleRecipeBundleFileChange(makeFileChangeEvent(validPdf));
      });
      expect(result.current.bundleImportError).toBe('Choose a PDF file.');
      expect(usePdfCaptureStore.getState().selection).toBeNull();

      // isGoto blocks PDF
      useFamilyStore.setState({ selectedFamilyMemberId: 'member-1' });
      rerender({ intent: 'goto' });
      await act(async () => {
        await result.current.handleRecipeBundleFileChange(makeFileChangeEvent(validPdf));
      });
      expect(result.current.bundleImportError).toBe('Choose a PDF file.');

      // Oversized PDF
      rerender({ intent: undefined });
      const bigPdf = new File(['%PDF'], 'huge.pdf', { type: 'application/pdf' });
      Object.defineProperty(bigPdf, 'size', { value: 21 * 1024 * 1024 });
      await act(async () => {
        await result.current.handleRecipeBundleFileChange(makeFileChangeEvent(bigPdf));
      });
      expect(result.current.bundleImportError).toBe('Choose a PDF up to 20 MiB.');

      // Valid PDF stages selection
      await act(async () => {
        await result.current.handleRecipeBundleFileChange(makeFileChangeEvent(validPdf));
      });
      expect(result.current.bundleImportError).toBeNull();
      expect(mockResetCapture).toHaveBeenCalled();
      expect(usePdfCaptureStore.getState().selection?.file).toBe(validPdf);
      expect(usePdfCaptureStore.getState().selection?.memberId).toBe('member-1');
    });

    it('parses valid bundle, checks duplicates by id/name, and imports with notification', async () => {
      const bundleFile = new File(['{}'], 'pasta.recipe', { type: 'application/json' });
      const parsedBundle = {
        info: { recipeId: 'orig-1' },
        recipe: { name: 'Pasta', rating: 2, notes: 'Quick dinner', steps: ['Boil'] },
      };
      mockParseRecipeBundleFile.mockResolvedValue(parsedBundle);
      mockRecipesGet.mockResolvedValueOnce({
        recipes: [{ id: 'orig-1', name: 'Pasta' }],
      });
      mockImportRecipeShareBundle.mockResolvedValue({
        id: 'imported-1',
        name: 'Pasta',
        imageUrl: 'https://img/pasta.jpg',
        importIssue: { reasons: ['duplicate'] },
      });

      const { result } = renderHook(() =>
        useMinimalCaptureController({ initialReturnTo: '/plan' })
      );

      await act(async () => {
        await result.current.handleRecipeBundleFileChange(makeFileChangeEvent(bundleFile));
      });

      expect(result.current.parsedBundle).toEqual(parsedBundle);
      expect(result.current.selectedBundleFileName).toBe('pasta.recipe');
      expect(result.current.bundleRating).toBe(2);
      expect(result.current.bundleNotes).toBe('Quick dinner');
      expect(result.current.fileDuplicate).toEqual({ id: 'orig-1', name: 'Pasta' });
      expect(mockRecipesGet).toHaveBeenCalledWith({
        queryParameters: { id: 'orig-1' },
      });

      await act(async () => {
        await result.current.handleAcceptBundle();
      });

      expect(mockImportRecipeShareBundle).toHaveBeenCalledTimes(1);
      expect(useLibraryStore.getState().notifications).toEqual([
        {
          recipeId: 'imported-1',
          name: 'Pasta',
          imageUrl: 'https://img/pasta.jpg',
          type: 'ready',
          isSuspectedDuplicate: true,
        },
      ]);
      expect(result.current.parsedBundle).toBeNull();
      expect(mockPush).toHaveBeenCalledWith('/plan');
    });
  });

  describe('handleCancelCapture', () => {
    it('resets all capture/url/describe/bundle/duplicate states and navigates to returnTarget when idle', () => {
      const { result } = renderHook(() =>
        useMinimalCaptureController({ initialReturnTo: '/recipes' })
      );

      act(() => {
        result.current.setShowDescribe(true);
        result.current.setShowUrlReview(true);
        result.current.setUrlInput('https://example.com');
        result.current.setDescribeName('Tacos');
        result.current.setDescribeText('Spicy');
        result.current.setBundleImportError('oops');
      });

      act(() => {
        result.current.handleCancelCapture();
      });

      expect(mockResetCapture).toHaveBeenCalledTimes(1);
      expect(result.current.showDescribe).toBe(false);
      expect(result.current.showUrlReview).toBe(false);
      expect(result.current.urlInput).toBe('');
      expect(result.current.describeName).toBe('');
      expect(result.current.describeText).toBe('');
      expect(result.current.bundleImportError).toBeNull();
      expect(mockPush).toHaveBeenCalledWith('/recipes');
    });

    it('is a no-op when a submission is in flight', () => {
      mockIsSubmitting = true;
      const { result } = renderHook(() => useMinimalCaptureController({}));

      act(() => {
        result.current.handleCancelCapture();
      });

      expect(mockResetCapture).not.toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();
    });
  });

  describe('URL and Describe capture flows', () => {
    it('completes URL capture with goto item, conditional pending recipe, and navigation', async () => {
      const { result } = renderHook(() =>
        useMinimalCaptureController({ intent: 'goto', initialReturnTo: '/recipes' })
      );

      await act(async () => {
        await result.current.handleUrlCapture('https://example.com/pasta');
      });

      expect(mockSubmitUrl).toHaveBeenCalledWith('https://example.com/pasta');
      expect(mockGotoPut).toHaveBeenCalledWith({
        items: [{ description: 'Recipe from link', recipeId: 'recipe-url-1', status: 'pending' }],
      });
      expect(useCaptureStore.getState().pendingRecipes).toMatchObject([
        { recipeId: 'recipe-url-1' },
      ]);
      expect(mockPush).toHaveBeenCalledWith('/recipes');

      // Conditional addPending: when submitUrl returns null, no pending item is added
      useCaptureStore.setState({ pendingRecipes: [] });
      mockSubmitUrl.mockResolvedValueOnce(null);

      await act(async () => {
        await result.current.handleUrlCapture('https://example.com/empty');
      });

      expect(useCaptureStore.getState().pendingRecipes).toEqual([]);
      expect(mockPush).toHaveBeenCalledTimes(2);
    });

    it('completes Describe capture with name, goto item, pending recipe, and requires returned id', async () => {
      const { result } = renderHook(() =>
        useMinimalCaptureController({ intent: 'goto', initialReturnTo: '/plan' })
      );

      act(() => {
        result.current.setDescribeName('  Tomato Soup  ');
        result.current.setDescribeText('Roasted tomatoes and basil');
      });

      await act(async () => {
        await result.current.handleDescribeSubmit();
      });

      expect(mockDescribePost).toHaveBeenCalledWith({
        name: 'Tomato Soup',
        description: 'Roasted tomatoes and basil',
      });
      expect(mockGotoPut).toHaveBeenCalledWith({
        items: [{ description: 'Tomato Soup', recipeId: 'recipe-desc-1', status: 'pending' }],
      });
      expect(useCaptureStore.getState().pendingRecipes).toMatchObject([
        { recipeId: 'recipe-desc-1', name: 'Tomato Soup' },
      ]);
      expect(mockPush).toHaveBeenCalledWith('/plan');

      // Missing id from describe response surfaces error and does not navigate or add pending
      useCaptureStore.setState({ pendingRecipes: [] });
      mockDescribePost.mockResolvedValueOnce({ data: {} });

      await act(async () => {
        await result.current.handleDescribeSubmit();
      });

      expect(result.current.describeError).toBe('No recipe ID returned.');
      expect(useCaptureStore.getState().pendingRecipes).toEqual([]);
      expect(mockPush).toHaveBeenCalledTimes(1);
    });
  });
});
