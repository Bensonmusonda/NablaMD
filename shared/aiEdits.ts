export const ALLOWED_EDIT_ACTION_TYPES = [
  'replace_text',
  'insert_after',
  'insert_before',
  'append',
] as const;

export type AiEditActionType = (typeof ALLOWED_EDIT_ACTION_TYPES)[number];

export interface ReplaceTextEdit {
  type: 'replace_text';
  find: string;
  replace: string;
  note?: string;
}

export interface InsertAfterEdit {
  type: 'insert_after';
  anchor: string;
  text: string;
  note?: string;
}

export interface InsertBeforeEdit {
  type: 'insert_before';
  anchor: string;
  text: string;
  note?: string;
}

export interface AppendEdit {
  type: 'append';
  text: string;
  note?: string;
}

export type AiNoteEdit =
  | ReplaceTextEdit
  | InsertAfterEdit
  | InsertBeforeEdit
  | AppendEdit;

export interface TextRange {
  start: number;
  end: number;
}

export interface AiEditProposalPayload {
  edits: AiNoteEdit[];
  dropped: number;
  message?: string;
  refunded?: boolean;
}

export type ExactOnceMatchResult =
  | { ok: true; start: number; end: number }
  | { ok: false; count: 0 | 2 };

/**
 * Finds `needle` inside `haystack` using plain string search (never RegExp).
 * Succeeds if and only if `needle` is non-empty and appears exactly once.
 */
export function findExactOnce(haystack: string, needle: string): ExactOnceMatchResult {
  if (typeof haystack !== 'string' || typeof needle !== 'string' || needle.length === 0) {
    return { ok: false, count: 0 };
  }
  const first = haystack.indexOf(needle);
  if (first === -1) {
    return { ok: false, count: 0 };
  }
  const second = haystack.indexOf(needle, first + 1);
  if (second !== -1) {
    return { ok: false, count: 2 };
  }
  return { ok: true, start: first, end: first + needle.length };
}

export type MarkdownBlockKind =
  | 'frontmatter'
  | 'fence'
  | 'math-block'
  | 'blank'
  | 'heading'
  | 'hr'
  | 'table'
  | 'blockquote'
  | 'list-item'
  | 'paragraph';

interface LineSpan {
  index: number;
  start: number;
  end: number; // excludes line ending '\n' or '\r\n'
  raw: string;
}

interface ParsedBlockSpan {
  start: number;
  end: number;
  kind: MarkdownBlockKind;
}

function splitLinesWithOffsets(text: string): LineSpan[] {
  const lines: LineSpan[] = [];
  let offset = 0;
  let lineIndex = 0;
  while (offset <= text.length) {
    const nl = text.indexOf('\n', offset);
    if (nl === -1) {
      const raw = text.slice(offset);
      lines.push({
        index: lineIndex,
        start: offset,
        end: text.length,
        raw,
      });
      break;
    }
    const lineEnd = nl > offset && text[nl - 1] === '\r' ? nl - 1 : nl;
    lines.push({
      index: lineIndex,
      start: offset,
      end: lineEnd,
      raw: text.slice(offset, lineEnd),
    });
    offset = nl + 1;
    lineIndex += 1;
  }
  return lines;
}

const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:\s|$)/;
const HR_RE = /^ {0,3}(?:[-*_]\s*){3,}$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const LIST_ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+/;
const BLOCKQUOTE_RE = /^ {0,3}>/;
const CALLOUT_RE = /^ {0,3}>\s*\[!/;

function measureIndent(raw: string): number {
  let width = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === ' ') {
      width += 1;
    } else if (ch === '\t') {
      width += 4;
    } else {
      break;
    }
  }
  return width;
}

function isTableStart(lines: LineSpan[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const header = lines[idx].raw;
  const sep = lines[idx + 1].raw;
  if (!header.includes('|') || !sep.includes('|')) return false;
  return TABLE_SEP_RE.test(sep);
}

function isSingleLineMathBlock(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.length >= 4 && trimmed.startsWith('$$') && trimmed.endsWith('$$');
}

function isMultiLineMathDelimiter(raw: string): boolean {
  return raw.trim() === '$$';
}

function parseMarkdownBlockSpans(text: string): ParsedBlockSpan[] {
  const lines = splitLinesWithOffsets(text);
  const blocks: ParsedBlockSpan[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.raw.trim();

    // YAML frontmatter at start of document
    if (i === 0 && trimmed === '---') {
      let endIdx = -1;
      for (let j = 1; j < lines.length; j += 1) {
        const t = lines[j].raw.trim();
        if (t === '---' || t === '...') {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'frontmatter' });
        i = endIdx + 1;
        continue;
      }
    }

    // Blank line
    if (trimmed === '') {
      blocks.push({ start: line.start, end: line.end, kind: 'blank' });
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.raw.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      let endIdx = lines.length - 1;
      for (let j = i + 1; j < lines.length; j += 1) {
        const closeTrimmed = lines[j].raw.trim();
        if (
          closeTrimmed.length >= fenceLen &&
          closeTrimmed.split('').every((ch) => ch === fenceChar)
        ) {
          endIdx = j;
          break;
        }
      }
      blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'fence' });
      i = endIdx + 1;
      continue;
    }

    // Display math block ($$ ... $$)
    if (isSingleLineMathBlock(line.raw)) {
      blocks.push({ start: line.start, end: line.end, kind: 'math-block' });
      i += 1;
      continue;
    }
    if (isMultiLineMathDelimiter(line.raw)) {
      let endIdx = lines.length - 1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (isMultiLineMathDelimiter(lines[j].raw)) {
          endIdx = j;
          break;
        }
      }
      blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'math-block' });
      i = endIdx + 1;
      continue;
    }

    // ATX Heading
    if (ATX_HEADING_RE.test(line.raw)) {
      blocks.push({ start: line.start, end: line.end, kind: 'heading' });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line.raw)) {
      blocks.push({ start: line.start, end: line.end, kind: 'hr' });
      i += 1;
      continue;
    }

    // GFM Table
    if (isTableStart(lines, i)) {
      let endIdx = i + 1;
      while (
        endIdx + 1 < lines.length &&
        lines[endIdx + 1].raw.trim() !== '' &&
        lines[endIdx + 1].raw.includes('|')
      ) {
        endIdx += 1;
      }
      blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'table' });
      i = endIdx + 1;
      continue;
    }

    // Blockquote / Callout
    if (BLOCKQUOTE_RE.test(line.raw)) {
      let endIdx = i;
      while (endIdx + 1 < lines.length && BLOCKQUOTE_RE.test(lines[endIdx + 1].raw)) {
        endIdx += 1;
      }
      blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'blockquote' });
      i = endIdx + 1;
      continue;
    }

    // List item (with optional indented continuation lines)
    const listMatch = line.raw.match(LIST_ITEM_RE);
    if (listMatch) {
      const baseIndent = listMatch[1].length;
      let endIdx = i;
      while (endIdx + 1 < lines.length) {
        const nextRaw = lines[endIdx + 1].raw;
        if (nextRaw.trim() === '') break;
        if (LIST_ITEM_RE.test(nextRaw)) break;
        if (
          ATX_HEADING_RE.test(nextRaw) ||
          FENCE_OPEN_RE.test(nextRaw) ||
          isMultiLineMathDelimiter(nextRaw) ||
          BLOCKQUOTE_RE.test(nextRaw)
        ) {
          break;
        }
        const nextIndentMatch = nextRaw.match(/^(\s*)/);
        const nextIndent = nextIndentMatch ? nextIndentMatch[1].length : 0;
        if (nextIndent > baseIndent) {
          endIdx += 1;
          continue;
        }
        break;
      }
      blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'list-item' });
      i = endIdx + 1;
      continue;
    }

    // Paragraph (contiguous prose lines)
    let endIdx = i;
    while (endIdx + 1 < lines.length) {
      const nextRaw = lines[endIdx + 1].raw;
      if (nextRaw.trim() === '') break;
      if (
        ATX_HEADING_RE.test(nextRaw) ||
        HR_RE.test(nextRaw) ||
        FENCE_OPEN_RE.test(nextRaw) ||
        isSingleLineMathBlock(nextRaw) ||
        isMultiLineMathDelimiter(nextRaw) ||
        BLOCKQUOTE_RE.test(nextRaw) ||
        LIST_ITEM_RE.test(nextRaw) ||
        isTableStart(lines, endIdx + 1)
      ) {
        break;
      }
      endIdx += 1;
    }
    blocks.push({ start: line.start, end: lines[endIdx].end, kind: 'paragraph' });
    i = endIdx + 1;
  }

  return blocks;
}

export interface ContainingBlockBounds {
  start: number;
  end: number;
  startKind: MarkdownBlockKind;
  endKind: MarkdownBlockKind;
}

export interface ContainingBlockOptions {
  /**
   * When true and the ending block is a `list-item`, extend `end` across all
   * subsequent more-indented continuation and child lines (nested bullets,
   * ordered sub-items, and indented continuations) so `insert_after` places
   * new content after the whole list item subtree rather than splitting its children.
   */
  includeNestedListChildren?: boolean;
}

/**
 * Finds the start and end character offsets of the Markdown block(s) containing
 * `[matchStart, matchEnd)`. Keeps multi-line blocks (fenced code, `$$` math, tables,
 * frontmatter, paragraphs, blockquotes) intact when inserting before or after an anchor.
 */
export function findContainingBlockBounds(
  text: string,
  matchStart: number,
  matchEnd: number,
  options?: ContainingBlockOptions
): ContainingBlockBounds {
  const blocks = parseMarkdownBlockSpans(text);
  if (blocks.length === 0) {
    return { start: 0, end: text.length, startKind: 'paragraph', endKind: 'paragraph' };
  }

  const clampedStart = Math.max(0, Math.min(matchStart, text.length));
  const clampedEnd = Math.max(clampedStart, Math.min(matchEnd, text.length));

  let firstBlock = blocks[0];
  let lastBlock = blocks[blocks.length - 1];

  for (const b of blocks) {
    if (clampedStart <= b.end) {
      firstBlock = b;
      break;
    }
  }

  for (let idx = blocks.length - 1; idx >= 0; idx -= 1) {
    const b = blocks[idx];
    if (clampedEnd > b.start || (clampedStart === clampedEnd && clampedStart >= b.start)) {
      lastBlock = b;
      break;
    }
  }

  if (lastBlock.end < firstBlock.start) {
    lastBlock = firstBlock;
  }

  let resolvedEnd = lastBlock.end;

  if (options?.includeNestedListChildren && lastBlock.kind === 'list-item') {
    const lines = splitLinesWithOffsets(text);
    const startLineIdx = lines.findIndex((l) => l.start === lastBlock.start);
    let endLineIdx = lines.findIndex((l) => l.end === lastBlock.end);

    if (startLineIdx !== -1 && endLineIdx !== -1) {
      const baseIndent = measureIndent(lines[startLineIdx].raw);
      let cursor = endLineIdx + 1;

      while (cursor < lines.length) {
        if (lines[cursor].raw.trim() === '') {
          let lookahead = cursor + 1;
          while (lookahead < lines.length && lines[lookahead].raw.trim() === '') {
            lookahead += 1;
          }
          if (lookahead < lines.length && measureIndent(lines[lookahead].raw) > baseIndent) {
            endLineIdx = lookahead;
            cursor = lookahead + 1;
            continue;
          }
          break;
        }

        if (measureIndent(lines[cursor].raw) > baseIndent) {
          endLineIdx = cursor;
          cursor += 1;
          continue;
        }
        break;
      }

      resolvedEnd = lines[endLineIdx].end;
    }
  }

  return {
    start: firstBlock.start,
    end: resolvedEnd,
    startKind: firstBlock.kind,
    endKind: lastBlock.kind,
  };
}

function isListStartLine(s: string): boolean {
  return LIST_ITEM_RE.test(s);
}

function isBlockquoteStartLine(s: string): boolean {
  return BLOCKQUOTE_RE.test(s);
}

function isCalloutStartLine(s: string): boolean {
  return CALLOUT_RE.test(s);
}

function lastLineOf(s: string): string {
  const idx = s.lastIndexOf('\n');
  return idx === -1 ? s : s.slice(idx + 1);
}

function firstLineOf(s: string): string {
  const idx = s.indexOf('\n');
  return idx === -1 ? s : s.slice(0, idx);
}

export type ApplyEditFailureReason =
  | 'invalid_edit'
  | 'not_found'
  | 'multiple_matches'
  | 'outside_selection'
  | 'invalid_range';

export type ApplyEditResult =
  | {
      ok: true;
      content: string;
      spliceStart: number;
      spliceEnd: number;
      expectedText: string;
      replacement: string;
      nextAllowedRange?: TextRange;
    }
  | {
      ok: false;
      reason: ApplyEditFailureReason;
      message: string;
    };

export const NOTE_CHANGED_ERROR_MESSAGE = "Note changed, can't apply";
export const MULTIPLE_MATCHES_ERROR_MESSAGE = 'That text appears more than once';
export const OUTSIDE_SELECTION_ERROR_MESSAGE = 'Edit is outside your selection';

/**
 * Pure function that re-verifies an AI edit against the current note content (and optional
 * selection range) and computes the exact minimal splice to apply.
 *
 * - Never uses RegExp or String.prototype.replace (immune to regex metacharacters and `$` patterns).
 * - Enforces the exact-once rule for `find` / `anchor` at accept time.
 * - When `allowedRange` is provided (selection scope), requires matches strictly inside that range
 *   and returns the shifted `nextAllowedRange` for subsequent edits in the same batch.
 */
export function applyEditToText(
  content: string,
  edit: AiNoteEdit,
  allowedRange?: TextRange
): ApplyEditResult {
  if (typeof content !== 'string' || !edit || typeof edit !== 'object') {
    return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
  }

  let baseOffset = 0;
  let searchSlice = content;

  if (allowedRange !== undefined) {
    if (
      !Number.isInteger(allowedRange.start) ||
      !Number.isInteger(allowedRange.end) ||
      allowedRange.start < 0 ||
      allowedRange.end < allowedRange.start ||
      allowedRange.end > content.length
    ) {
      return { ok: false, reason: 'invalid_range', message: NOTE_CHANGED_ERROR_MESSAGE };
    }
    baseOffset = allowedRange.start;
    searchSlice = content.slice(allowedRange.start, allowedRange.end);
  }

  const buildSuccess = (
    relSpliceStart: number,
    relSpliceEnd: number,
    replacement: string
  ): ApplyEditResult => {
    const spliceStart = baseOffset + relSpliceStart;
    const spliceEnd = baseOffset + relSpliceEnd;
    const expectedText = content.slice(spliceStart, spliceEnd);
    const nextContent = content.slice(0, spliceStart) + replacement + content.slice(spliceEnd);
    const delta = replacement.length - (spliceEnd - spliceStart);
    const nextAllowedRange =
      allowedRange !== undefined
        ? { start: allowedRange.start, end: Math.max(allowedRange.start, allowedRange.end + delta) }
        : undefined;

    return {
      ok: true,
      content: nextContent,
      spliceStart,
      spliceEnd,
      expectedText,
      replacement,
      nextAllowedRange,
    };
  };

  if (edit.type === 'replace_text') {
    if (
      typeof edit.find !== 'string' ||
      edit.find.length === 0 ||
      typeof edit.replace !== 'string' ||
      edit.find === edit.replace
    ) {
      return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
    }

    const match = findExactOnce(searchSlice, edit.find);
    if (!match.ok) {
      if (match.count === 0 && allowedRange !== undefined && content.includes(edit.find)) {
        return {
          ok: false,
          reason: 'outside_selection',
          message: OUTSIDE_SELECTION_ERROR_MESSAGE,
        };
      }
      if (match.count === 2) {
        return {
          ok: false,
          reason: 'multiple_matches',
          message: MULTIPLE_MATCHES_ERROR_MESSAGE,
        };
      }
      return {
        ok: false,
        reason: 'not_found',
        message: NOTE_CHANGED_ERROR_MESSAGE,
      };
    }

    return buildSuccess(match.start, match.end, edit.replace);
  }

  if (edit.type === 'insert_after') {
    if (
      typeof edit.anchor !== 'string' ||
      edit.anchor.length === 0 ||
      typeof edit.text !== 'string' ||
      edit.text.trim().length === 0
    ) {
      return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
    }

    const match = findExactOnce(searchSlice, edit.anchor);
    if (!match.ok) {
      if (match.count === 0 && allowedRange !== undefined && content.includes(edit.anchor)) {
        return {
          ok: false,
          reason: 'outside_selection',
          message: OUTSIDE_SELECTION_ERROR_MESSAGE,
        };
      }
      if (match.count === 2) {
        return {
          ok: false,
          reason: 'multiple_matches',
          message: MULTIPLE_MATCHES_ERROR_MESSAGE,
        };
      }
      return {
        ok: false,
        reason: 'not_found',
        message: NOTE_CHANGED_ERROR_MESSAGE,
      };
    }

    const bounds = findContainingBlockBounds(searchSlice, match.start, match.end, {
      includeNestedListChildren: true,
    });
    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    const insertedFirstLine = firstLineOf(inserted);
    const insertedLastLine = lastLineOf(inserted);

    const sepBefore =
      bounds.endKind === 'list-item' && isListStartLine(insertedFirstLine)
        ? '\n'
        : bounds.endKind === 'blockquote' &&
            isBlockquoteStartLine(insertedFirstLine) &&
            !isCalloutStartLine(insertedFirstLine)
          ? '\n'
          : '\n\n';

    const afterSlice = searchSlice.slice(bounds.end);
    let nlCount = 0;
    while (nlCount < afterSlice.length && (afterSlice[nlCount] === '\n' || afterSlice[nlCount] === '\r')) {
      nlCount += 1;
    }
    const remainder = afterSlice.slice(nlCount);

    if (remainder.length === 0) {
      return buildSuccess(bounds.end, bounds.end, sepBefore + inserted);
    }

    const nextFirstLine = firstLineOf(remainder);
    const sepAfter =
      isListStartLine(insertedLastLine) && isListStartLine(nextFirstLine)
        ? '\n'
        : isBlockquoteStartLine(insertedLastLine) &&
            isBlockquoteStartLine(nextFirstLine) &&
            !isCalloutStartLine(nextFirstLine)
          ? '\n'
          : '\n\n';

    return buildSuccess(bounds.end, bounds.end + nlCount, sepBefore + inserted + sepAfter);
  }

  if (edit.type === 'insert_before') {
    if (
      typeof edit.anchor !== 'string' ||
      edit.anchor.length === 0 ||
      typeof edit.text !== 'string' ||
      edit.text.trim().length === 0
    ) {
      return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
    }

    const match = findExactOnce(searchSlice, edit.anchor);
    if (!match.ok) {
      if (match.count === 0 && allowedRange !== undefined && content.includes(edit.anchor)) {
        return {
          ok: false,
          reason: 'outside_selection',
          message: OUTSIDE_SELECTION_ERROR_MESSAGE,
        };
      }
      if (match.count === 2) {
        return {
          ok: false,
          reason: 'multiple_matches',
          message: MULTIPLE_MATCHES_ERROR_MESSAGE,
        };
      }
      return {
        ok: false,
        reason: 'not_found',
        message: NOTE_CHANGED_ERROR_MESSAGE,
      };
    }

    const bounds = findContainingBlockBounds(searchSlice, match.start, match.end);
    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    const insertedFirstLine = firstLineOf(inserted);
    const insertedLastLine = lastLineOf(inserted);
    const anchorBlockFirstLine = firstLineOf(searchSlice.slice(bounds.start));

    const sepAfter =
      bounds.startKind === 'list-item' && isListStartLine(insertedLastLine)
        ? '\n'
        : bounds.startKind === 'blockquote' &&
            isBlockquoteStartLine(insertedLastLine) &&
            !isCalloutStartLine(anchorBlockFirstLine)
          ? '\n'
          : '\n\n';

    const beforeSlice = searchSlice.slice(0, bounds.start);
    if (beforeSlice.trim().length === 0) {
      return buildSuccess(bounds.start, bounds.start, inserted + sepAfter);
    }

    let nlCount = 0;
    while (
      nlCount < bounds.start &&
      (searchSlice[bounds.start - 1 - nlCount] === '\n' ||
        searchSlice[bounds.start - 1 - nlCount] === '\r')
    ) {
      nlCount += 1;
    }
    const prevContent = searchSlice.slice(0, bounds.start - nlCount);
    const prevLastLine = lastLineOf(prevContent);

    const sepBefore =
      isListStartLine(prevLastLine) && isListStartLine(insertedFirstLine)
        ? '\n'
        : isBlockquoteStartLine(prevLastLine) &&
            isBlockquoteStartLine(insertedFirstLine) &&
            !isCalloutStartLine(insertedFirstLine)
          ? '\n'
          : '\n\n';

    return buildSuccess(bounds.start - nlCount, bounds.start, sepBefore + inserted + sepAfter);
  }

  if (edit.type === 'append') {
    if (typeof edit.text !== 'string' || edit.text.trim().length === 0) {
      return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
    }

    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    if (searchSlice.trim().length === 0) {
      return buildSuccess(0, searchSlice.length, inserted);
    }

    let nlCount = 0;
    while (
      nlCount < searchSlice.length &&
      (searchSlice[searchSlice.length - 1 - nlCount] === '\n' ||
        searchSlice[searchSlice.length - 1 - nlCount] === '\r')
    ) {
      nlCount += 1;
    }

    const trimmedEnd = searchSlice.length - nlCount;
    const prevLastLine = lastLineOf(searchSlice.slice(0, trimmedEnd));
    const insertedFirstLine = firstLineOf(inserted);

    const sepBefore =
      isListStartLine(prevLastLine) && isListStartLine(insertedFirstLine) ? '\n' : '\n\n';
    const trailing = nlCount > 0 ? '\n' : '';

    return buildSuccess(trimmedEnd, searchSlice.length, sepBefore + inserted + trailing);
  }

  return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
}
