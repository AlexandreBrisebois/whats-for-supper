import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';

export interface MockFamilyState {
  familyMembers: ReturnType<typeof builders.familyMember>[];
  createdMemberCount: number;
  gotoItems: any[];
  readFamilyCount: () => number;
}

export function createFamilyState(): MockFamilyState {
  const familyMembers = [
    builders.familyMember({ name: 'Alex' }),
    builders.familyMember({ id: MOCK_IDS.MEMBER_JORDAN, name: 'Jordan' }),
  ];

  return {
    familyMembers,
    createdMemberCount: 0,
    gotoItems: [] as any[],

    readFamilyCount: () => familyMembers.length,
  };
}
