import type { CookingStep } from '@/lib/cooking/stepParser';

export interface SectionHeading {
  number: number | null;
  title: string;
}

export interface StepSectionHeadingEntry {
  isSectionStart: boolean;
  heading: SectionHeading | null;
}

export function formatSectionHeading(
  rawTitle: string,
  sectionNumber: number,
  showNumber: boolean
): SectionHeading {
  const trimmed = rawTitle.trim();
  if (!showNumber) {
    return { number: null, title: trimmed };
  }
  const stripped = trimmed.replace(/^\d+\s*[|.:–—-]\s*/, '').trim();
  if (!stripped || /^\d+\s*[|.:–—-]?$/.test(trimmed)) {
    return { number: null, title: trimmed };
  }
  return { number: sectionNumber, title: stripped };
}

export function resolveStepSectionHeadings(
  steps: readonly CookingStep[]
): StepSectionHeadingEntry[] {
  const namedSectionCount = steps.reduce((count, step, index) => {
    const hasSection =
      Boolean(step.sectionTitle?.trim()) && step.sectionTitle !== steps[index - 1]?.sectionTitle;
    return hasSection ? count + 1 : count;
  }, 0);
  const showSectionNumbers = namedSectionCount >= 2;

  let sectionNumber = 0;
  let activeHeading: SectionHeading | null = null;

  return steps.map((step, index) => {
    const trimmed = step.sectionTitle?.trim();
    if (!trimmed) {
      activeHeading = null;
      return { isSectionStart: false, heading: null };
    }
    if (step.sectionTitle !== steps[index - 1]?.sectionTitle) {
      sectionNumber += 1;
      activeHeading = formatSectionHeading(trimmed, sectionNumber, showSectionNumbers);
      return { isSectionStart: true, heading: activeHeading };
    }
    return { isSectionStart: false, heading: activeHeading };
  });
}

const SIZE_CLASSES = {
  xs: { text: 'text-xs leading-tight', bar: 'h-3' },
  sm: { text: 'text-base leading-snug', bar: 'h-4' },
  md: { text: 'text-base md:text-lg leading-snug', bar: 'h-4 md:h-[1.125rem]' },
} as const;

export interface CookSectionHeadingProps {
  number: number | null;
  title: string;
  as?: 'h3' | 'h4' | 'p';
  size?: keyof typeof SIZE_CLASSES;
  className?: string;
  'data-testid'?: string;
}

export function CookSectionHeading({
  number,
  title,
  as = 'h3',
  size = 'sm',
  className,
  'data-testid': testId,
}: CookSectionHeadingProps) {
  const Tag = as;
  const { text, bar } = SIZE_CLASSES[size];

  return (
    <Tag
      data-testid={testId}
      className={`flex min-w-0 items-center gap-2 font-bold text-hearth-ink ${text}${className ? ` ${className}` : ''}`}
    >
      {number !== null && (
        <>
          <span className="shrink-0 tabular-nums">{number}</span>
          <span aria-hidden="true" className={`${bar} w-px shrink-0 bg-hearth-line`} />
        </>
      )}
      <span className="min-w-0 break-words">{title}</span>
    </Tag>
  );
}
