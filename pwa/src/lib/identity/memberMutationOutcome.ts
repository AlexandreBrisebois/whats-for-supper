import { useFamilyStore } from '@/store/familyStore';
import { t, type Locale } from '@/locales';

export type MemberMutationOutcome = 'ok' | 'conflict' | 'failed';

export function memberMutationFailure(): Exclude<MemberMutationOutcome, 'ok'> {
  return useFamilyStore.getState().errorStatus === 409 ? 'conflict' : 'failed';
}

export function memberMutationErrorMessage(
  outcome: Exclude<MemberMutationOutcome, 'ok'>,
  locale?: Locale
): string {
  return outcome === 'conflict'
    ? t('family.nameTakenError', 'A family member with this name already exists.', locale)
    : t(
        'family.saveError',
        'Could not save this name. Check your connection and try again.',
        locale
      );
}
