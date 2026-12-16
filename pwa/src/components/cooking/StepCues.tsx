import type { ReactNode } from 'react';
import type { StepBlockWithSpans, StepTextSegment } from '@/lib/cooking/stepSpans';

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

export function StepInstructionBlocks({
  blocks,
  leadingAction,
  paragraphClassName,
  listClassName,
}: {
  blocks: readonly StepBlockWithSpans[];
  leadingAction?: ReactNode;
  paragraphClassName?: string;
  listClassName?: string;
}) {
  return (
    <>
      {blocks.map((block, blockIndex) => {
        const action = blockIndex === 0 ? leadingAction : null;
        if (block.kind === 'list') {
          const list = (
            <ul
              className={`list-disc space-y-1.5 pl-6 marker:text-ink-muted${listClassName ? ` ${listClassName}` : ''}`}
            >
              {block.items.map((itemSegments, itemIndex) => (
                <li key={itemIndex} className="min-w-0 break-words">
                  <StepParagraphSegments segments={itemSegments} />
                </li>
              ))}
            </ul>
          );
          return action ? (
            <div key={blockIndex} className="flow-root">
              {action}
              {list}
            </div>
          ) : (
            <div key={blockIndex}>{list}</div>
          );
        }
        return (
          <p key={blockIndex} className={paragraphClassName}>
            {action}
            <StepParagraphSegments segments={block.segments} />
          </p>
        );
      })}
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
