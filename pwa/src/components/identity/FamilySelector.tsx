'use client';

import { useState } from 'react';

import { useLocale } from '@/components/common/LocaleProvider';
import { FamilyMemberList } from '@/components/identity/FamilyMemberList';
import {
  memberMutationFailure,
  type MemberMutationOutcome,
} from '@/lib/identity/memberMutationOutcome';
import { AddFamilyMemberForm } from '@/components/identity/AddFamilyMemberForm';
import { Button } from '@/components/ui/button';
import { useFamily } from '@/hooks/useFamily';
import { t } from '@/locales';

interface FamilySelectorProps {
  onFamilyMemberSelected: (familyMemberId: string) => void;
  onInvite?: (id: string, name: string) => void;
  isLoading?: boolean;
}

export function FamilySelector({
  onFamilyMemberSelected,
  onInvite,
  isLoading = false,
}: FamilySelectorProps) {
  const { locale } = useLocale();
  const [showAddForm, setShowAddForm] = useState(false);
  const {
    familyMembers,
    selectedMember,
    addMember,
    isLoading: storeLoading,
    error,
    loadFamily,
  } = useFamily();

  const isBusy = isLoading || storeLoading;

  async function handleAddAndSelect(name: string): Promise<MemberMutationOutcome> {
    const member = await addMember(name);
    if (!member) return memberMutationFailure();
    onFamilyMemberSelected(member.id);
    return 'ok';
  }

  return (
    <div className="w-full space-y-6">
      <FamilyMemberList
        members={familyMembers ?? []}
        selectedId={selectedMember?.id ?? null}
        onSelect={onFamilyMemberSelected}
        onInvite={onInvite}
        loadError={error}
        onRetry={() => void loadFamily()}
      />

      {!showAddForm && (
        <Button
          type="button"
          variant="secondary"
          size="md"
          onClick={() => setShowAddForm(true)}
          fullWidth
          data-testid="add-member-trigger"
        >
          {t('family.addPrompt', "Don't see your name? Add it", locale)}
        </Button>
      )}

      {showAddForm && (
        <div className="rounded-2xl bg-white border border-chrome-line p-5 shadow-card">
          <div className="mb-4 flex items-center justify-between">
            <p className="text-sm font-medium text-ink-body">
              {t('family.addMember', 'Add a family member', locale)}
            </p>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-12 px-2 text-xs font-medium text-ink-muted hover:text-ink-body focus-visible:outline-2 focus-visible:outline-hearth-ink"
              aria-label={t('profile.hideAddMemberFormAria', 'Hide add member form', locale)}
            >
              {t('buttons.cancel', 'Cancel', locale)}
            </button>
          </div>
          <AddFamilyMemberForm onSubmit={handleAddAndSelect} isLoading={isBusy} />
        </div>
      )}
    </div>
  );
}
