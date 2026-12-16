import type { StepTextSegment } from '@/lib/cooking/stepSpans';

export function StepParagraphSegments({ segments }: { segments: readonly StepTextSegment[] }) {
  return (
    <>
      {segments.map((segment, segIndex) =>
        segment.kind === 'scaled' ? (
          <span
            key={segIndex}
            data-span-kind="scaled"
            className="font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4"
          >
            {segment.text}
          </span>
        ) : segment.kind === 'unscaled' ? (
          <span key={segIndex} data-span-kind="unscaled" className="font-bold text-ink-body">
            {segment.text}
          </span>
        ) : (
          <span key={segIndex}>{segment.text}</span>
        )
      )}
    </>
  );
}

export function StepMarginalia({ marginalia }: { marginalia: string }) {
  const hasArrowPrefix = marginalia.startsWith('↳ ');
  const body = hasArrowPrefix ? marginalia.slice(2) : marginalia;
  const entries = body.split(' · ');

  return (
    <p
      data-testid="step-marginalia"
      className="mt-2 min-w-0 break-words rounded-lg border border-chrome-line bg-charcoal-50 px-3 py-1.5 text-sm font-normal leading-snug text-ink-body"
    >
      {hasArrowPrefix ? <span>{'↳ '}</span> : null}
      {entries.map((entry, idx) => {
        const colonIndex = entry.indexOf(': ');
        return (
          <span key={idx}>
            {idx > 0 ? <span>{' · '}</span> : null}
            {colonIndex >= 0 ? (
              <>
                <span>{entry.slice(0, colonIndex + 2)}</span>
                <span className="font-bold text-hearth-ink">{entry.slice(colonIndex + 2)}</span>
              </>
            ) : (
              <span>{entry}</span>
            )}
          </span>
        );
      })}
    </p>
  );
}
