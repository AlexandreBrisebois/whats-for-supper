import { vi } from 'vitest';
import { useFamilyStore } from '@/store/familyStore';
import { usePlannerStore } from '@/store/plannerStore';

const cooksModeMember = {
  id: '11111111-1111-4111-8111-111111111119',
  name: 'Alex',
  browseViewMode: 'stack' as const,
  preferredLanguage: 'en',
  cookingViewMode: 'step-by-step' as const,
};

const originalUpdateMemberPreferences = useFamilyStore.getState().updateMemberPreferences;

export function setCookingView(cookingViewMode: 'step-by-step' | 'all-steps' | null) {
  useFamilyStore.setState({
    selectedFamilyMemberId: cooksModeMember.id,
    familyMembers: [{ ...cooksModeMember, cookingViewMode }],
  });
}

function resetCooksModeStores() {
  usePlannerStore.setState({ cookProgress: {}, cookGathered: {} });
  setCookingView('step-by-step');
  useFamilyStore.setState({ updateMemberPreferences: originalUpdateMemberPreferences });
}

export function createAssignedContext(
  occurrenceId = '11111111-1111-4111-8111-111111111121',
  supperDate = '2026-10-16'
) {
  return {
    supperDate,
    context: 'assigned' as const,
    occurrenceId,
  };
}

export function resetCooksModeApiMocks(mocks: {
  layoutMocks: { stacked: boolean };
  preparationMocks: { prepareSupper: ReturnType<typeof vi.fn> };
  routerMocks: { push: ReturnType<typeof vi.fn> };
  cookingMocks: {
    markCooked: ReturnType<typeof vi.fn>;
    confirmPreparation: ReturnType<typeof vi.fn>;
  };
  getRecipeMock: ReturnType<typeof vi.fn>;
  getIngredientProjectionMock: ReturnType<typeof vi.fn>;
  updateRecipeMock: ReturnType<typeof vi.fn>;
  saveRecipeImportIssueMock: ReturnType<typeof vi.fn>;
  resolveRecipeImportIssueMock: ReturnType<typeof vi.fn>;
}) {
  mocks.layoutMocks.stacked = true;
  mocks.preparationMocks.prepareSupper.mockReset();
  mocks.getRecipeMock.mockReset();
  mocks.getIngredientProjectionMock.mockReset();
  mocks.updateRecipeMock.mockReset();
  mocks.saveRecipeImportIssueMock.mockReset();
  mocks.resolveRecipeImportIssueMock.mockReset();
  mocks.routerMocks.push.mockReset();
  mocks.cookingMocks.markCooked.mockReset().mockResolvedValue(undefined);
  mocks.cookingMocks.confirmPreparation.mockReset();
  resetCooksModeStores();
}
