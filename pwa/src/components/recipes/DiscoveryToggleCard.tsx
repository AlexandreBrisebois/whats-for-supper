'use client';

import React from 'react';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

interface DiscoveryToggleCardProps {
  isDiscoverable: boolean;
  onToggle: () => Promise<void>;
  isLoading?: boolean;
  testId?: string;
  descriptionClassName?: string;
  compactReading?: boolean;
}

export const DiscoveryToggleCard: React.FC<DiscoveryToggleCardProps> = ({
  isDiscoverable,
  onToggle,
  isLoading = false,
  testId = 'action-toggle-discovery',
  descriptionClassName = 'text-ink-muted',
  compactReading = false,
}) => {
  const { locale } = useLocale();
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={isLoading}
      className={`flex w-full items-center justify-between rounded-[1.5rem] border text-left transition-all duration-300 shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${compactReading ? 'min-h-[80px] flex-wrap gap-[12px] px-[16px] py-[12px]' : 'min-h-[5rem] gap-4 px-6 py-4'} ${
        isDiscoverable
          ? 'bg-sage-50 text-ink-body border-garden-line shadow-sm'
          : 'bg-white text-ink-body border-chrome-line hover:bg-cream-100'
      } ${isLoading ? 'opacity-50 cursor-wait' : ''}`}
      data-testid={testId}
      aria-pressed={isDiscoverable}
      aria-label={
        isDiscoverable
          ? t('recipes.turnOffDiscovery', 'Turn off Discovery for this recipe', locale)
          : t('recipes.turnOnDiscovery', 'Turn on Discovery for this recipe', locale)
      }
    >
      <span
        className={`flex min-w-0 flex-1 flex-col gap-0.5 leading-tight ${compactReading ? 'basis-[192px]' : ''}`}
      >
        <span className="text-sm font-bold leading-tight text-ink-body">
          {t('planner.askFamily', 'Ask the Family', locale)}
        </span>
        <span className={`text-xs font-semibold leading-tight ${descriptionClassName}`}>
          {t('discovery.showsInDiscovery', 'Shows in Discovery voting', locale)}
        </span>
      </span>
      <div
        className={`relative shrink-0 rounded-full transition-colors duration-300 ${compactReading ? 'h-[32px] w-[56px]' : 'h-8 w-14'} ${
          isDiscoverable ? 'bg-garden-fill' : 'bg-charcoal-200'
        }`}
        aria-hidden="true"
      >
        <div
          className={`absolute rounded-full bg-white shadow-md transition-transform duration-300 ${compactReading ? 'top-[4px] h-[24px] w-[24px]' : 'top-1 h-6 w-6'} ${
            isDiscoverable
              ? compactReading
                ? 'translate-x-[28px]'
                : 'translate-x-7'
              : compactReading
                ? 'translate-x-[4px]'
                : 'translate-x-1'
          }`}
          data-testid="discovery-switch"
        />
      </div>
    </button>
  );
};
