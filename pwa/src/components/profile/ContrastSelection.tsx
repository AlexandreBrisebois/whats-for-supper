'use client';

import { useId } from 'react';
import { Contrast } from 'lucide-react';
import { useContrast } from '@/components/common/ContrastProvider';
import { useLocale } from '@/components/common/LocaleProvider';
import type { ContrastMode } from '@/lib/contrast';
import { useFamilyStore } from '@/store/familyStore';
import { t } from '@/locales';

export function ContrastSelection() {
  const headingId = useId();
  const subtitleId = useId();
  const { locale } = useLocale();
  const { contrastMode, setLocalContrastMode } = useContrast();
  const selectedFamilyMemberId = useFamilyStore((s) => s.selectedFamilyMemberId);
  const familyMembers = useFamilyStore((s) => s.familyMembers);
  const updateMemberPreferences = useFamilyStore((s) => s.updateMemberPreferences);
  const isHighContrast = contrastMode === 'high';

  const handleContrastChange = (next: ContrastMode) => {
    if (selectedFamilyMemberId) {
      const selectedMemberLoaded = familyMembers.some(
        (member) => member.id.toLowerCase() === selectedFamilyMemberId.toLowerCase()
      );
      if (!selectedMemberLoaded) {
        setLocalContrastMode(next);
      }
      void updateMemberPreferences(selectedFamilyMemberId, { contrastMode: next });
      return;
    }
    setLocalContrastMode(next);
  };

  return (
    <section
      role="group"
      aria-labelledby={headingId}
      className="w-full rounded-3xl bg-white border border-chrome-line p-[20px] shadow-[0_6px_24px_-10px_rgba(31,41,55,0.12)]"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <Contrast aria-hidden="true" className="h-5 w-5 shrink-0 text-hearth-ink" />
            <h2 id={headingId} className="text-base font-semibold text-ink-body">
              {t('profile.contrastHigh', 'High contrast', locale)}
            </h2>
          </div>
          <p id={subtitleId} className="mt-1 text-sm font-medium text-ink-muted">
            {t('profile.contrastSubtitle', 'Stronger borders and darker text', locale)}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={isHighContrast}
          aria-labelledby={headingId}
          aria-describedby={subtitleId}
          data-testid="contrast-switch"
          onClick={() => handleContrastChange(isHighContrast ? 'standard' : 'high')}
          className="inline-flex min-h-12 min-w-14 shrink-0 items-center justify-end rounded-full scroll-mb-[calc(8rem+env(safe-area-inset-bottom))] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-hearth-ink"
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors motion-reduce:transition-none ${
              isHighContrast ? 'bg-garden-fill' : 'bg-charcoal-200'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${
                isHighContrast ? 'translate-x-7' : 'translate-x-1'
              }`}
            />
          </span>
        </button>
      </div>
    </section>
  );
}
