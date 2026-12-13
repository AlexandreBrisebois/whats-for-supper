export type StepSpanKind = 'scaled' | 'unscaled';

export interface StepHighlightSpan {
  start: number;
  end: number;
  kind: StepSpanKind;
}

export interface StepTextSegment {
  text: string;
  kind: StepSpanKind | null;
}

export interface StepParagraphWithSpans {
  text: string;
  segments: StepTextSegment[];
}

function sanitizeSpans(
  instructionLength: number,
  spans?: readonly StepHighlightSpan[]
): StepHighlightSpan[] {
  if (!spans || spans.length === 0) return [];
  const sorted = [...spans]
    .filter((span) => Number.isFinite(span.start) && Number.isFinite(span.end) && span.start >= 0)
    .map((span) => ({
      start: Math.floor(span.start),
      end: Math.min(Math.floor(span.end), instructionLength),
      kind: span.kind,
    }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const clean: StepHighlightSpan[] = [];
  let cursor = 0;
  for (const span of sorted) {
    if (span.start < cursor) continue;
    clean.push(span);
    cursor = span.end;
  }
  return clean;
}

function sliceRangeSegments(
  text: string,
  rangeStart: number,
  spans: readonly StepHighlightSpan[]
): StepTextSegment[] {
  const rangeEnd = rangeStart + text.length;
  const segments: StepTextSegment[] = [];
  let cursor = 0;

  for (const span of spans) {
    if (span.end <= rangeStart) continue;
    if (span.start >= rangeEnd) break;

    const localStart = Math.max(0, span.start - rangeStart);
    const localEnd = Math.min(text.length, span.end - rangeStart);
    if (localEnd <= localStart) continue;

    if (localStart > cursor) {
      segments.push({ text: text.slice(cursor, localStart), kind: null });
    }
    segments.push({ text: text.slice(localStart, localEnd), kind: span.kind });
    cursor = localEnd;
  }

  if (cursor < text.length || segments.length === 0) {
    segments.push({ text: text.slice(cursor), kind: null });
  }
  return segments;
}

export function sliceStepParagraphsWithSpans(
  instruction: string,
  spans?: readonly StepHighlightSpan[]
): StepParagraphWithSpans[] {
  const cleanSpans = sanitizeSpans(instruction.length, spans);
  const paragraphs: StepParagraphWithSpans[] = [];
  let start = 0;

  for (const match of instruction.matchAll(/\r?\n[\t ]*\r?\n(?:[\t ]*\r?\n)*/g)) {
    const end = match.index + match[0].length;
    const text = instruction.slice(start, end);
    paragraphs.push({
      text,
      segments: sliceRangeSegments(text, start, cleanSpans),
    });
    start = end;
  }

  if (start < instruction.length || paragraphs.length === 0) {
    const text = instruction.slice(start);
    paragraphs.push({
      text,
      segments: sliceRangeSegments(text, start, cleanSpans),
    });
  }

  return paragraphs;
}
