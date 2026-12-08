import type { FamilyGetResponse_data } from '../../lib/api/generated/api/family/index';
import { MOCK_IDS } from '../mock-ids';

export const familyBuilders = {
  familyMember: (overrides: Partial<FamilyGetResponse_data> = {}): FamilyGetResponse_data => ({
    id: MOCK_IDS.MEMBER_ALEX,
    name: 'Alex',
    browseViewMode: 'stack',
    browseSortMode: 'alphabetical',
    cookingViewMode: null,
    preferredLanguage: 'en' as any,
    contrastMode: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }),
};
