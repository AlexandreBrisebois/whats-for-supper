'use client';

import React from 'react';
import { ChevronRight } from 'lucide-react';

export type PivotActionTone =
  'hearth-bordered' | 'hearth-danger' | 'hearth' | 'sunlight' | 'garden' | 'neutral';

const TONE_STYLES: Record<PivotActionTone, { button: string; icon: string; title: string }> = {
  'hearth-bordered': {
    button: 'border-hearth-line hover:bg-terracotta-50',
    icon: 'bg-terracotta-50 text-hearth-ink',
    title: 'text-ink-body',
  },
  'hearth-danger': {
    button: 'border-hearth-line hover:bg-terracotta-50',
    icon: 'bg-terracotta-50 text-hearth-ink',
    title: 'text-hearth-ink',
  },
  hearth: {
    button: 'border-chrome-line hover:border-hearth-line hover:bg-terracotta-50',
    icon: 'bg-terracotta-50 text-hearth-ink',
    title: 'text-ink-body',
  },
  sunlight: {
    button: 'border-chrome-line hover:border-sunlight-line hover:bg-ochre-50',
    icon: 'bg-ochre-100 text-sunlight-ink',
    title: 'text-ink-body',
  },
  garden: {
    button: 'border-chrome-line hover:border-garden-line hover:bg-sage-50',
    icon: 'bg-sage-50 text-garden-ink',
    title: 'text-ink-body',
  },
  neutral: {
    button: 'border-chrome-line hover:bg-charcoal-100',
    icon: 'bg-charcoal-100 text-ink-muted',
    title: 'text-ink-body',
  },
};

interface PivotActionRowProps {
  testId: string;
  onClick?: () => void;
  tone: PivotActionTone;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  showChevron?: boolean;
}

export const PivotActionRow: React.FC<PivotActionRowProps> = ({
  testId,
  onClick,
  tone,
  icon,
  title,
  subtitle,
  showChevron = true,
}) => {
  const styles = TONE_STYLES[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={`flex min-h-[60px] w-full items-center gap-3 rounded-[1.125rem] border bg-white px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body ${styles.button}`}
    >
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${styles.icon}`}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block font-heading text-[15px] font-extrabold leading-tight tracking-tight ${styles.title}`}
        >
          {title}
        </span>{' '}
        <span className="mt-0.5 block text-xs font-medium leading-snug text-ink-muted">
          {subtitle}
        </span>
      </span>
      {showChevron && (
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
      )}
    </button>
  );
};
