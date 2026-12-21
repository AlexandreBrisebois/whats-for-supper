'use client';

import { useId } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import { cn } from '@/lib/utils';
import { t } from '@/locales';

export const MAX_DIETARY_RESTRICTIONS_SCALARS = 200;

export function countUnicodeScalars(value: string): number {
  return Array.from(value).length;
}

export function normalizeDietaryRestrictions(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isDietaryRestrictionsValid(value: string): boolean {
  return countUnicodeScalars(value.trim()) <= MAX_DIETARY_RESTRICTIONS_SCALARS;
}

export interface HostingDietaryRestrictionsFieldProps {
  value: string;
  onChange: (next: string) => void;
  label?: string;
  placeholder?: string;
  helperText?: string;
  fromLabel?: string | null;
  error?: string | null;
  disabled?: boolean;
  id?: string;
  testId?: string;
  className?: string;
}

export function HostingDietaryRestrictionsField({
  value,
  onChange,
  label,
  placeholder,
  helperText,
  fromLabel,
  error,
  disabled = false,
  id,
  testId = 'hosting-dietary-field',
  className,
}: HostingDietaryRestrictionsFieldProps) {
  const { locale } = useLocale();
  const resolvedLabel =
    label ?? t('hostingHost.dietaryLabel', 'Dietary restrictions (optional)', locale);
  const resolvedPlaceholder =
    placeholder ?? t('hostingHost.dietaryPlaceholder', 'e.g. no peanuts, vegetarian', locale);
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const scalarCount = countUnicodeScalars(value.trim());
  const overLimit = scalarCount > MAX_DIETARY_RESTRICTIONS_SCALARS;

  const describedBy = [helperText ? helperId : null, error ? errorId : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={inputId} className="block text-xs font-bold tracking-wide text-ink-body">
          {resolvedLabel}
        </label>
        {fromLabel && (
          <span
            data-testid={`${testId}-from`}
            className="inline-flex items-center rounded-full border border-chrome-line bg-cream px-2.5 py-0.5 text-xs font-semibold text-ink-muted"
          >
            {fromLabel}
          </span>
        )}
      </div>
      <input
        id={inputId}
        type="text"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder={resolvedPlaceholder}
        aria-invalid={Boolean(error) || overLimit || undefined}
        aria-describedby={describedBy || undefined}
        data-testid={testId}
        className={cn(
          'min-h-12 w-full rounded-2xl border bg-white px-3.5 py-2.5 text-sm text-ink-body placeholder:text-ink-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-60',
          error || overLimit ? 'border-hearth-line bg-terracotta-50/40' : 'border-chrome-line'
        )}
      />
      {helperText && (
        <p id={helperId} className="text-xs text-ink-muted">
          {helperText}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs font-semibold text-hearth-ink">
          {error}
        </p>
      )}
    </div>
  );
}
