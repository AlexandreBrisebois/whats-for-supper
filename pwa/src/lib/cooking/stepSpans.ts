import { formatCookingInstruction } from './instructionPresentation';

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

export type StepBlockWithSpans =
  { kind: 'paragraph'; segments: StepTextSegment[] } | { kind: 'list'; items: StepTextSegment[][] };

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
  const rawParagraphs = formatCookingInstruction(instruction);
  const paragraphs: StepParagraphWithSpans[] = [];
  let start = 0;

  for (const text of rawParagraphs) {
    paragraphs.push({
      text,
      segments: sliceRangeSegments(text, start, cleanSpans),
    });
    start += text.length;
  }

  return paragraphs;
}

const LINE_BULLET_RE = /^[\t ]*(?:[•▪◦][\t ]*|[-*·][\t ]+)/;
const INLINE_BULLET_RE = /[•▪◦][\t ]*/g;

function trimRange(text: string, start: number, end: number): [number, number] | null {
  let s = start;
  let e = end;
  while (s < e && /[\t \r\n]/.test(text[s]!)) s += 1;
  while (e > s && /[\t \r\n]/.test(text[e - 1]!)) e -= 1;
  return e > s ? [s, e] : null;
}

function extractInlineBulletParts(
  line: string,
  lineStart: number,
  alreadyBullet: boolean
): Array<{ kind: 'text' | 'bullet'; start: number; end: number }> {
  const matches = [...line.matchAll(INLINE_BULLET_RE)];
  if (matches.length === 0) {
    const trimmed = trimRange(line, 0, line.length);
    return trimmed
      ? [
          {
            kind: alreadyBullet ? 'bullet' : 'text',
            start: lineStart + trimmed[0],
            end: lineStart + trimmed[1],
          },
        ]
      : [];
  }

  const parts: Array<{ kind: 'text' | 'bullet'; start: number; end: number }> = [];
  const firstMatch = matches[0]!;
  const lead = trimRange(line, 0, firstMatch.index);
  if (lead) {
    parts.push({
      kind: alreadyBullet ? 'bullet' : 'text',
      start: lineStart + lead[0],
      end: lineStart + lead[1],
    });
  }

  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i]!;
    const itemStart = current.index + current[0].length;
    const itemEnd = i + 1 < matches.length ? matches[i + 1]!.index : line.length;
    const trimmed = trimRange(line, itemStart, itemEnd);
    if (trimmed) {
      parts.push({
        kind: 'bullet',
        start: lineStart + trimmed[0],
        end: lineStart + trimmed[1],
      });
    }
  }

  return parts;
}

export function sliceStepBlocksWithSpans(
  instruction: string,
  spans?: readonly StepHighlightSpan[]
): StepBlockWithSpans[] {
  const cleanSpans = sanitizeSpans(instruction.length, spans);
  const rawParagraphs = formatCookingInstruction(instruction);
  const blocks: StepBlockWithSpans[] = [];
  let paraStart = 0;

  for (const para of rawParagraphs) {
    const paraEnd = paraStart + para.length;
    const hasBullets =
      LINE_BULLET_RE.test(para) ||
      /\r?\n[\t ]*(?:[•▪◦][\t ]*|[-*·][\t ]+)/.test(para) ||
      /[•▪◦]/.test(para);

    if (!hasBullets) {
      blocks.push({
        kind: 'paragraph',
        segments: sliceRangeSegments(para, paraStart, cleanSpans),
      });
      paraStart = paraEnd;
      continue;
    }

    const lineParts: Array<{ kind: 'text' | 'bullet'; start: number; end: number }> = [];
    let cursor = 0;
    while (cursor < para.length) {
      const nlIndex = para.indexOf('\n', cursor);
      const lineEnd = nlIndex === -1 ? para.length : nlIndex;
      const line = para.slice(cursor, lineEnd);
      const lineStart = paraStart + cursor;
      const bulletMatch = line.match(LINE_BULLET_RE);
      if (bulletMatch) {
        const afterMarker = bulletMatch[0].length;
        lineParts.push(
          ...extractInlineBulletParts(line.slice(afterMarker), lineStart + afterMarker, true)
        );
      } else {
        lineParts.push(...extractInlineBulletParts(line, lineStart, false));
      }
      cursor = nlIndex === -1 ? para.length : nlIndex + 1;
    }

    let pendingTextStart: number | null = null;
    let pendingTextEnd: number | null = null;
    let pendingList: StepTextSegment[][] = [];

    const flushText = () => {
      if (
        pendingTextStart !== null &&
        pendingTextEnd !== null &&
        pendingTextEnd > pendingTextStart
      ) {
        blocks.push({
          kind: 'paragraph',
          segments: sliceRangeSegments(
            instruction.slice(pendingTextStart, pendingTextEnd),
            pendingTextStart,
            cleanSpans
          ),
        });
      }
      pendingTextStart = null;
      pendingTextEnd = null;
    };

    const flushList = () => {
      if (pendingList.length > 0) {
        blocks.push({ kind: 'list', items: pendingList });
        pendingList = [];
      }
    };

    for (const part of lineParts) {
      if (part.kind === 'bullet') {
        flushText();
        pendingList.push(
          sliceRangeSegments(instruction.slice(part.start, part.end), part.start, cleanSpans)
        );
      } else {
        flushList();
        if (pendingTextStart === null) {
          pendingTextStart = part.start;
        }
        pendingTextEnd = part.end;
      }
    }

    flushText();
    flushList();
    paraStart = paraEnd;
  }

  return blocks;
}
