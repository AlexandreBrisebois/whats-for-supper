import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  updateMemberPreferences: vi.fn(),
  gotoGet: vi.fn(),
  gotoPut: vi.fn(),
  setFamilyMemberCookie: vi.fn(),
  clearFamilyMemberCookie: vi.fn(),
  setFamilyMemberIdCookie: vi.fn(),
  removeFamilyMemberIdCookie: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  setFamilyMemberCookie: (...args: unknown[]) => apiMocks.setFamilyMemberCookie(...args),
  clearFamilyMemberCookie: (...args: unknown[]) => apiMocks.clearFamilyMemberCookie(...args),
}));

vi.mock('@/lib/identity/cookie', () => ({
  getFamilyMemberIdCookie: vi.fn(() => null),
  setFamilyMemberIdCookie: (...args: unknown[]) => apiMocks.setFamilyMemberIdCookie(...args),
  removeFamilyMemberIdCookie: (...args: unknown[]) => apiMocks.removeFamilyMemberIdCookie(...args),
}));

vi.mock('@/lib/api/family', () => ({
  getFamilyMembers: vi.fn(),
  getCurrentFamilyMember: vi.fn(),
  createFamilyMember: vi.fn(),
  updateFamilyMember: vi.fn(),
  updateFamilyMemberPreferences: (...args: unknown[]) => apiMocks.updateMemberPreferences(...args),
  deleteFamilyMember: vi.fn(),
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      goto: {
        get: (...args: unknown[]) => apiMocks.gotoGet(...args),
        put: (...args: unknown[]) => apiMocks.gotoPut(...args),
      },
    },
  },
}));

import { useFamilyStore } from './familyStore';
import { createFamilyMember, getFamilyMembers, updateFamilyMember } from '@/lib/api/family';
import { demoSession } from '@/lib/api/demo-session';

const alex = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alex',
  browseViewMode: 'stack' as const,
  preferredLanguage: 'en',
  cookingViewMode: 'step-by-step' as const,
};
type TestMember = Omit<typeof alex, 'cookingViewMode'> & {
  cookingViewMode: 'step-by-step' | 'all-steps';
};

describe('familyStore cooking preferences', () => {
  beforeEach(() => {
    apiMocks.updateMemberPreferences.mockReset();
    useFamilyStore.setState({
      familyMembers: [alex],
      selectedFamilyMemberId: alex.id,
      error: null,
    });
  });

  it('does not save against a missing or guessed member', async () => {
    const result = await useFamilyStore
      .getState()
      .updateMemberPreferences('22222222-2222-4222-8222-222222222222', {
        cookingViewMode: 'all-steps',
      });

    expect(result).toBeNull();
    expect(apiMocks.updateMemberPreferences).not.toHaveBeenCalled();
  });

  it('ignores a late response from an older preference generation', async () => {
    let resolveFirst!: (value: TestMember) => void;
    let resolveSecond!: (value: TestMember) => void;
    apiMocks.updateMemberPreferences
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveSecond = resolve)));

    const first = useFamilyStore
      .getState()
      .updateMemberPreferences(alex.id, { cookingViewMode: 'all-steps' });
    const second = useFamilyStore
      .getState()
      .updateMemberPreferences(alex.id, { cookingViewMode: 'step-by-step' });
    resolveSecond({ ...alex, cookingViewMode: 'step-by-step' });
    await second;
    resolveFirst({ ...alex, cookingViewMode: 'all-steps' });
    await first;

    expect(useFamilyStore.getState().familyMembers[0]?.cookingViewMode).toBe('step-by-step');
  });

  it('rolls back only the failed field and does not show the error under another member', async () => {
    let rejectSave!: (reason: Error) => void;
    apiMocks.updateMemberPreferences.mockReturnValueOnce(
      new Promise((_resolve, reject) => (rejectSave = reject))
    );

    const save = useFamilyStore
      .getState()
      .updateMemberPreferences(alex.id, { cookingViewMode: 'all-steps' });
    useFamilyStore.setState((state) => ({
      familyMembers: state.familyMembers.map((member) => ({ ...member, name: 'Renamed' })),
      selectedFamilyMemberId: '22222222-2222-4222-8222-222222222222',
    }));
    rejectSave(new Error('offline'));
    await save;

    expect(useFamilyStore.getState().familyMembers[0]).toMatchObject({
      name: 'Renamed',
      cookingViewMode: 'step-by-step',
    });
    expect(useFamilyStore.getState().error).toBeNull();
  });
});

it('retains a visible roster error when the API error has no message', async () => {
  useFamilyStore.setState({
    familyMembers: [alex],
    isLoading: false,
    hasLoaded: false,
    error: null,
  });
  vi.mocked(getFamilyMembers).mockRejectedValueOnce(new Error(''));
  await useFamilyStore.getState().loadFamilyMembers();
  expect(useFamilyStore.getState()).toMatchObject({
    familyMembers: [alex],
    hasLoaded: true,
    isLoading: false,
    error: 'Failed to load family members',
  });
});

describe('familyStore contrastMode preferences', () => {
  const alexWithContrast = {
    ...alex,
    id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    contrastMode: null as 'standard' | 'high' | null,
  };

  beforeEach(() => {
    apiMocks.updateMemberPreferences.mockReset();
    useFamilyStore.setState({
      familyMembers: [alexWithContrast],
      selectedFamilyMemberId: alexWithContrast.id,
      error: null,
    });
  });

  it('optimistically updates and reconciles contrastMode using case-insensitive member matching', async () => {
    let resolveSave!: (value: typeof alexWithContrast) => void;
    apiMocks.updateMemberPreferences.mockReturnValueOnce(
      new Promise((resolve) => (resolveSave = resolve))
    );

    const save = useFamilyStore
      .getState()
      .updateMemberPreferences(alexWithContrast.id.toUpperCase(), { contrastMode: 'high' });

    expect(useFamilyStore.getState().familyMembers[0]?.contrastMode).toBe('high');
    expect(apiMocks.updateMemberPreferences).toHaveBeenCalledWith(alexWithContrast.id, {
      contrastMode: 'high',
    });

    resolveSave({ ...alexWithContrast, contrastMode: 'high' });
    await save;
    expect(useFamilyStore.getState().familyMembers[0]?.contrastMode).toBe('high');
  });

  it('reconciles contrastMode on error under case-insensitive selectedFamilyMemberId', async () => {
    let rejectSave!: (reason: Error) => void;
    apiMocks.updateMemberPreferences.mockReturnValueOnce(
      new Promise((_resolve, reject) => (rejectSave = reject))
    );
    useFamilyStore.setState({
      selectedFamilyMemberId: alexWithContrast.id.toUpperCase(),
    });

    const save = useFamilyStore
      .getState()
      .updateMemberPreferences(alexWithContrast.id, { contrastMode: 'high' });

    rejectSave(new Error('save failed'));
    await save;

    expect(useFamilyStore.getState().familyMembers[0]?.contrastMode).toBeNull();
    expect(useFamilyStore.getState().error).toBe('save failed');
  });

  it('ignores stale contrast preference responses when toggled rapidly', async () => {
    let resolveFirst!: (value: typeof alexWithContrast) => void;
    let resolveSecond!: (value: typeof alexWithContrast) => void;
    apiMocks.updateMemberPreferences
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveSecond = resolve)));

    const first = useFamilyStore
      .getState()
      .updateMemberPreferences(alexWithContrast.id, { contrastMode: 'high' });
    const second = useFamilyStore
      .getState()
      .updateMemberPreferences(alexWithContrast.id, { contrastMode: 'standard' });

    resolveSecond({ ...alexWithContrast, contrastMode: 'standard' });
    await second;
    resolveFirst({ ...alexWithContrast, contrastMode: 'high' });
    await first;

    expect(useFamilyStore.getState().familyMembers[0]?.contrastMode).toBe('standard');
  });

  it('rolls back contrastMode on error without overwriting unrelated changes or leaking error to another member', async () => {
    let rejectSave!: (reason: Error) => void;
    apiMocks.updateMemberPreferences.mockReturnValueOnce(
      new Promise((_resolve, reject) => (rejectSave = reject))
    );

    const save = useFamilyStore
      .getState()
      .updateMemberPreferences(alexWithContrast.id, { contrastMode: 'high' });
    useFamilyStore.setState((state) => ({
      familyMembers: state.familyMembers.map((member) => ({ ...member, name: 'Renamed' })),
      selectedFamilyMemberId: '22222222-2222-4222-8222-222222222222',
    }));

    rejectSave(new Error('network error'));
    await save;

    expect(useFamilyStore.getState().familyMembers[0]).toMatchObject({
      name: 'Renamed',
      contrastMode: null,
    });
    expect(useFamilyStore.getState().error).toBeNull();
  });
});

describe('familyStore loadGoTo session cache', () => {
  const initialDemoGeneration = demoSession.generation;
  const initialResetRequired = demoSession.resetRequired;

  beforeEach(() => {
    apiMocks.gotoGet.mockReset();
    apiMocks.gotoPut.mockReset();
    demoSession.generation = null;
    demoSession.resetRequired = false;
    useFamilyStore.setState({
      familySettings: {},
      gotoMembershipVersion: 0,
      gotoLoaded: false,
    });
  });

  afterEach(() => {
    demoSession.generation = initialDemoGeneration;
    demoSession.resetRequired = initialResetRequired;
  });

  it('deduplicates concurrent calls and caches per session via gotoLoaded until saveGoTo or demo_reset', async () => {
    let resolveGoto!: (value: {
      data: { items: { recipeId: string; description: string }[] };
    }) => void;
    apiMocks.gotoGet.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveGoto = resolve;
      })
    );

    const first = useFamilyStore.getState().loadGoTo();
    const second = useFamilyStore.getState().loadGoTo();
    expect(apiMocks.gotoGet).toHaveBeenCalledOnce();

    const payload = { items: [{ recipeId: 'r-1', description: 'Tacos' }] };
    resolveGoto({ data: payload });

    await expect(first).resolves.toEqual(payload);
    await expect(second).resolves.toEqual(payload);
    expect(useFamilyStore.getState().gotoLoaded).toBe(true);

    await expect(useFamilyStore.getState().loadGoTo()).resolves.toEqual(payload);
    expect(apiMocks.gotoGet).toHaveBeenCalledOnce();

    const updated = { items: [{ recipeId: 'r-2', description: 'Pasta' }] };
    apiMocks.gotoPut.mockResolvedValueOnce({});
    await useFamilyStore.getState().saveGoTo(updated);
    expect(useFamilyStore.getState().gotoLoaded).toBe(false);

    apiMocks.gotoGet.mockResolvedValueOnce({ data: updated });
    await expect(useFamilyStore.getState().loadGoTo()).resolves.toEqual(updated);
    expect(apiMocks.gotoGet).toHaveBeenCalledTimes(2);
    expect(useFamilyStore.getState().gotoLoaded).toBe(true);

    demoSession.observe('gen-1');
    demoSession.observe('gen-2');
    expect(useFamilyStore.getState().gotoLoaded).toBe(false);
  });
});

describe('familyStore browseSortMode, selectFamilyMember race guard, and roster loading', () => {
  beforeEach(() => {
    apiMocks.updateMemberPreferences.mockReset();
    apiMocks.setFamilyMemberCookie.mockReset().mockResolvedValue(undefined);
    apiMocks.clearFamilyMemberCookie.mockReset().mockResolvedValue(undefined);
    apiMocks.setFamilyMemberIdCookie.mockReset();
    apiMocks.removeFamilyMemberIdCookie.mockReset();
    vi.mocked(getFamilyMembers).mockReset();
    vi.mocked(createFamilyMember).mockReset();
    useFamilyStore.setState({
      familyMembers: [{ ...alex, browseSortMode: 'alphabetical' as const }],
      selectedFamilyMemberId: alex.id,
      isLoading: false,
      error: null,
    });
  });

  it('reconciles browseSortMode from the server response', async () => {
    apiMocks.updateMemberPreferences.mockResolvedValueOnce({
      ...alex,
      browseSortMode: 'smart',
    });

    await useFamilyStore.getState().updateMemberPreferences(alex.id, { browseSortMode: 'smart' });

    expect(apiMocks.updateMemberPreferences).toHaveBeenCalledWith(alex.id, {
      browseSortMode: 'smart',
    });
    expect(useFamilyStore.getState().familyMembers[0]?.browseSortMode).toBe('smart');
  });

  it('ignores stale selectFamilyMember resolutions when switching members rapidly', async () => {
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;
    apiMocks.setFamilyMemberCookie
      .mockReturnValueOnce(new Promise<void>((resolve) => (resolveFirst = resolve)))
      .mockReturnValueOnce(new Promise<void>((resolve) => (resolveSecond = resolve)));

    const first = useFamilyStore.getState().selectFamilyMember('member-first');
    const second = useFamilyStore.getState().selectFamilyMember('member-second');

    resolveSecond();
    await second;
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBe('member-second');
    expect(apiMocks.setFamilyMemberIdCookie).toHaveBeenCalledTimes(1);
    expect(apiMocks.setFamilyMemberIdCookie).toHaveBeenCalledWith('member-second');

    resolveFirst();
    await first;
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBe('member-second');
    expect(apiMocks.setFamilyMemberIdCookie).toHaveBeenCalledTimes(1);
  });

  it('does not bail loadFamilyMembers while an unrelated addMember mutation is in flight', async () => {
    let resolveCreate!: (
      member: typeof alex & { browseSortMode: 'alphabetical'; contrastMode: null }
    ) => void;
    vi.mocked(createFamilyMember).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCreate = resolve;
      })
    );
    const updatedRoster = [
      { ...alex, browseSortMode: 'alphabetical' as const, contrastMode: null },
      {
        ...alex,
        id: 'member-2',
        name: 'Sam',
        browseSortMode: 'smart' as const,
        contrastMode: null,
      },
    ];
    vi.mocked(getFamilyMembers).mockResolvedValueOnce(updatedRoster);

    const addPromise = useFamilyStore.getState().addMember('Sam');
    expect(useFamilyStore.getState().isLoading).toBe(true);

    await useFamilyStore.getState().loadFamilyMembers();
    expect(getFamilyMembers).toHaveBeenCalledOnce();
    expect(useFamilyStore.getState().familyMembers).toEqual(updatedRoster);
    expect(useFamilyStore.getState().isLoading).toBe(true);

    resolveCreate({
      ...alex,
      id: 'member-2',
      name: 'Sam',
      browseSortMode: 'alphabetical',
      contrastMode: null,
    });
    await addPromise;
    expect(useFamilyStore.getState().isLoading).toBe(false);
  });
});

describe('familyStore updateMember outcome', () => {
  beforeEach(() => {
    vi.mocked(updateFamilyMember).mockReset();
    useFamilyStore.setState({
      familyMembers: [alex],
      selectedFamilyMemberId: alex.id,
      isLoading: false,
      error: null,
      errorStatus: null,
    });
  });

  it('returns the updated member and replaces it in the roster', async () => {
    const renamed = {
      ...alex,
      name: 'Sam',
      browseSortMode: 'alphabetical' as const,
      contrastMode: null,
    };
    vi.mocked(updateFamilyMember).mockResolvedValueOnce(renamed);

    const result = await useFamilyStore.getState().updateMember(alex.id, ' Sam ');

    expect(result).toEqual(renamed);
    expect(updateFamilyMember).toHaveBeenCalledWith(alex.id, { name: 'Sam' });
    expect(useFamilyStore.getState().familyMembers[0]?.name).toBe('Sam');
    expect(useFamilyStore.getState().error).toBeNull();
  });

  it('returns null and records the conflict status when the rename is rejected with 409', async () => {
    vi.mocked(updateFamilyMember).mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), { responseStatusCode: 409 })
    );

    const result = await useFamilyStore.getState().updateMember(alex.id, 'Sam');

    expect(result).toBeNull();
    expect(useFamilyStore.getState().familyMembers[0]?.name).toBe('Alex');
    expect(useFamilyStore.getState().error).toBe('duplicate');
    expect(useFamilyStore.getState().errorStatus).toBe(409);
    expect(useFamilyStore.getState().selectedFamilyMemberId).toBe(alex.id);
  });

  it('returns null without a status when the rename fails on the network', async () => {
    vi.mocked(updateFamilyMember).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const result = await useFamilyStore.getState().updateMember(alex.id, 'Sam');

    expect(result).toBeNull();
    expect(useFamilyStore.getState().errorStatus).toBeNull();
  });

  it('returns null for a blank name without calling the API', async () => {
    const result = await useFamilyStore.getState().updateMember(alex.id, '   ');

    expect(result).toBeNull();
    expect(updateFamilyMember).not.toHaveBeenCalled();
  });
});
