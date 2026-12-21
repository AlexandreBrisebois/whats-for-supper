'use client';

import { Calendar, Utensils } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import { Button } from '@/components/ui/button';
import { focusClearance } from './useSupperServingsDraft';

interface SupperServingsStripProps {
  editing: boolean;
  saveDisabled: boolean;
  onSave: () => void;
  onOpen: () => void;
}

export function SupperServingsStrip({
  editing,
  saveDisabled,
  onSave,
  onOpen,
}: SupperServingsStripProps) {
  const { locale } = useLocale();
  return (
    <div
      className={'mb-4 flex flex-wrap items-center gap-2 ' + focusClearance}
      data-testid="portions-mode-strip"
    >
      {editing ? (
        <Button
          type="button"
          variant="secondary"
          size="md"
          className="min-w-12 gap-2 rounded-full px-4 text-sm"
          data-testid="save-portions"
          disabled={saveDisabled}
          onClick={onSave}
        >
          <Calendar size={14} aria-hidden="true" />
          {t('navigation.recipes', 'Recipes', locale)}
        </Button>
      ) : (
        <Button
          type="button"
          variant="secondary"
          size="md"
          className="min-w-12 gap-2 rounded-full px-4 text-sm"
          data-testid="at-the-table-mode"
          onClick={onOpen}
        >
          <Utensils size={14} aria-hidden="true" />
          {t('portions.atTable', 'Portions', locale)}
        </Button>
      )}
    </div>
  );
}
