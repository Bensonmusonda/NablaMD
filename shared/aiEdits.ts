import { isValidSingleHashTagToken } from './tags.ts';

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

export interface DroppedEditDetail {
  type: AiEditActionType;
  note?: string;
  text: string;
  reason: string;
}

export interface AiEditProposalPayload {
  edits: AiNoteEdit[];
  dropped: number;
  dropReasons?: string[];
  droppedDetails?: DroppedEditDetail[];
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

interface NormalizedWithMap {
  normalized: string;
  origStarts: number[];
  origEnds: number[];
}

function normalizeCharForTolerantMatch(ch: string): string {
  const code = ch.charCodeAt(0);
  // NBSP and Unicode Space Separators (Zs) -> ASCII space
  if (
    code === 0x00a0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  ) {
    return ' ';
  }
  // Curly single quotes -> straight '
  if (code === 0x2018 || code === 0x2019 || code === 0x201a || code === 0x201b) {
    return "'";
  }
  // Curly double quotes -> straight "
  if (code === 0x201c || code === 0x201d || code === 0x201e || code === 0x201f) {
    return '"';
  }
  return ch;
}

function isHorizontalWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}

/**
 * Normalizes NBSP/Unicode spaces to ASCII space, curly quotes to straight quotes,
 * CRLF/CR to LF, and strips trailing horizontal whitespace on each line, while
 * keeping an exact `[origStarts[k], origEnds[k])` index map back to the original text.
 * Never constructs a RegExp.
 */
function normalizeForTolerantMatch(text: string): NormalizedWithMap {
  const chars: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (ch === '\r') {
      while (chars.length > 0 && isHorizontalWhitespace(chars[chars.length - 1])) {
        chars.pop();
        origStarts.pop();
        origEnds.pop();
      }
      const nextIsLf = i + 1 < text.length && text[i + 1] === '\n';
      chars.push('\n');
      origStarts.push(i);
      origEnds.push(nextIsLf ? i + 2 : i + 1);
      i += nextIsLf ? 2 : 1;
      continue;
    }

    if (ch === '\n') {
      while (chars.length > 0 && isHorizontalWhitespace(chars[chars.length - 1])) {
        chars.pop();
        origStarts.pop();
        origEnds.pop();
      }
      chars.push('\n');
      origStarts.push(i);
      origEnds.push(i + 1);
      i += 1;
      continue;
    }

    chars.push(normalizeCharForTolerantMatch(ch));
    origStarts.push(i);
    origEnds.push(i + 1);
    i += 1;
  }

  while (chars.length > 0 && isHorizontalWhitespace(chars[chars.length - 1])) {
    chars.pop();
    origStarts.pop();
    origEnds.pop();
  }

  return {
    normalized: chars.join(''),
    origStarts,
    origEnds,
  };
}

/**
 * Finds `needle` in `haystack` using exact plain-string search first.
 * If not found (`count === 0`), runs ONE tolerant pass normalizing Unicode spaces,
 * curly quotes, CRLF->LF, and trailing per-line whitespace on both strings, mapping
 * a unique match back to the exact original `[start, end)` span in `haystack`.
 * Rejects ambiguous matches (`count === 2`) in either pass. Never uses RegExp.
 */
export function findTargetOnce(haystack: string, needle: string): ExactOnceMatchResult {
  const exact = findExactOnce(haystack, needle);
  if (exact.ok || exact.count === 2) {
    return exact;
  }
  if (typeof haystack !== 'string' || typeof needle !== 'string' || needle.length === 0) {
    return { ok: false, count: 0 };
  }

  const normNeedle = normalizeForTolerantMatch(needle).normalized;
  if (normNeedle.length === 0) {
    return { ok: false, count: 0 };
  }

  const normHaystack = normalizeForTolerantMatch(haystack);
  const first = normHaystack.normalized.indexOf(normNeedle);
  if (first === -1) {
    return { ok: false, count: 0 };
  }
  const second = normHaystack.normalized.indexOf(normNeedle, first + 1);
  if (second !== -1) {
    return { ok: false, count: 2 };
  }

  return {
    ok: true,
    start: normHaystack.origStarts[first],
    end: normHaystack.origEnds[first + normNeedle.length - 1],
  };
}

/**
 * Returns true if `needle` appears in `haystack` either verbatim or under the single
 * tolerant normalization pass. Used to distinguish `outside_selection` from `not_found`.
 */
export function containsTargetText(haystack: string, needle: string): boolean {
  if (typeof haystack !== 'string' || typeof needle !== 'string' || needle.length === 0) {
    return false;
  }
  if (haystack.includes(needle)) {
    return true;
  }
  const normNeedle = normalizeForTolerantMatch(needle).normalized;
  if (normNeedle.length === 0) {
    return false;
  }
  return normalizeForTolerantMatch(haystack).normalized.includes(normNeedle);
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

export interface ParsedBlockSpan {
  start: number;
  end: number;
  kind: MarkdownBlockKind;
  unclosed?: boolean;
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
const BULLET_LIST_ITEM_RE = /^(\s*)[-*+]\s+/;
const ORDERED_LIST_ITEM_RE = /^(\s*)\d+[.)]\s+/;
const BLOCKQUOTE_RE = /^ {0,3}>/;
const CALLOUT_RE = /^ {0,3}>\s*\[!/;
const VALID_CALLOUT_LINE_RE = /^ {0,3}>\s*\[![A-Za-z][A-Za-z0-9_-]*\][+-]?(?:\s|$)/;
const MISSING_QUOTE_CALLOUT_RE = /^ {0,3}\[![A-Za-z0-9_-]*\]/;
const INVALID_DECIMAL_LIST_RE = /^\s*\d+(?:\.\d+)+[.)](?:\s|$)/;
const INVALID_RANGE_LIST_RE = /^\s*\d+-\d+[.)]\s+/;
const INVALID_TIGHT_ORDERED_LIST_RE = /^\s*\d+[.)][A-Za-z]/;
const INVALID_ATX_HEADING_RE = /^ {0,3}(?:#{1,6}[^#\s]|#{7,})/;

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

export function parseMarkdownBlockSpans(text: string): ParsedBlockSpan[] {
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
      const infoString = line.raw.slice((fenceMatch.index ?? 0) + fenceMatch[0].length);
      // CommonMark: backtick fence info strings cannot contain backticks (otherwise it's inline code).
      if (fenceChar !== '`' || !infoString.includes('`')) {
        let endIdx = lines.length - 1;
        let closed = false;
        for (let j = i + 1; j < lines.length; j += 1) {
          const closeTrimmed = lines[j].raw.trim();
          if (
            closeTrimmed.length >= fenceLen &&
            closeTrimmed.split('').every((ch) => ch === fenceChar)
          ) {
            endIdx = j;
            closed = true;
            break;
          }
        }
        blocks.push({
          start: line.start,
          end: lines[endIdx].end,
          kind: 'fence',
          ...(closed ? {} : { unclosed: true }),
        });
        i = endIdx + 1;
        continue;
      }
    }

    // Display math block ($$ ... $$)
    if (isSingleLineMathBlock(line.raw)) {
      blocks.push({ start: line.start, end: line.end, kind: 'math-block' });
      i += 1;
      continue;
    }
    if (isMultiLineMathDelimiter(line.raw)) {
      let endIdx = lines.length - 1;
      let closed = false;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (isMultiLineMathDelimiter(lines[j].raw)) {
          endIdx = j;
          closed = true;
          break;
        }
      }
      blocks.push({
        start: line.start,
        end: lines[endIdx].end,
        kind: 'math-block',
        ...(closed ? {} : { unclosed: true }),
      });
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

type ListKind = 'bullet' | 'ordered';

interface ListLineInfo {
  kind: ListKind;
  indent: number;
}

function getListLineInfo(raw: string): ListLineInfo | null {
  const clean = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  if (BULLET_LIST_ITEM_RE.test(clean)) {
    return { kind: 'bullet', indent: measureIndent(clean) };
  }
  if (ORDERED_LIST_ITEM_RE.test(clean)) {
    return { kind: 'ordered', indent: measureIndent(clean) };
  }
  return null;
}

/**
 * Resolves the enclosing list kind for `precedingLines` relative to a candidate following list
 * item at `targetIndent`.
 * - If the immediately preceding list item is less indented than `targetIndent`, the following
 *   item is a more-indented child and counts as the same list.
 * - If the following item outdents to a shallower level, walks up the contiguous list block
 *   to find the enclosing ancestor item at indent <= `targetIndent` and checks its kind.
 */
function isSameListAsPreceding(precedingLines: string[], nextLine: string): boolean {
  const nextInfo = getListLineInfo(nextLine);
  if (!nextInfo) return false;

  // Walk backward from the end of precedingLines within the same contiguous list run
  let lastListInfo: ListLineInfo | null = null;
  let lastNonBlankIdx = precedingLines.length - 1;
  while (lastNonBlankIdx >= 0 && precedingLines[lastNonBlankIdx].trim() === '') {
    lastNonBlankIdx -= 1;
  }
  if (lastNonBlankIdx < 0) return false;

  // Find the list item owning lastNonBlankIdx (which may itself be an indented continuation line)
  let cursor = lastNonBlankIdx;
  const lastLineIndent = measureIndent(precedingLines[cursor]);
  while (cursor >= 0) {
    const raw = precedingLines[cursor];
    if (raw.trim() === '') break;
    const info = getListLineInfo(raw);
    if (info) {
      if (lastListInfo === null) {
        // Only treat lastNonBlankIdx as belonging to this list item if it IS this item or more indented
        if (cursor === lastNonBlankIdx || lastLineIndent > info.indent) {
          lastListInfo = info;
        } else {
          return false;
        }
      }
      // More-indented child of the immediately preceding list item counts as the same list
      if (cursor === lastNonBlankIdx && nextInfo.indent > info.indent) {
        return true;
      }
      if (info.indent <= nextInfo.indent) {
        if (info.indent < nextInfo.indent) {
          // nextLine is a child of this ancestor list item
          return true;
        }
        return info.kind === nextInfo.kind;
      }
      cursor -= 1;
      continue;
    }
    // Non-list line: allowed only while walking past indented continuation lines
    if (lastListInfo === null && measureIndent(raw) > 0) {
      cursor -= 1;
      continue;
    }
    if (lastListInfo !== null && measureIndent(raw) > nextInfo.indent) {
      cursor -= 1;
      continue;
    }
    break;
  }

  return lastListInfo !== null && lastListInfo.indent === nextInfo.indent && lastListInfo.kind === nextInfo.kind;
}

/**
 * Counts the number of consecutive line breaks immediately following `offset` before
 * the next non-blank line. Also reports whether any non-blank content follows.
 */
function inspectGapAfter(
  text: string,
  offset: number
): { hasNextContent: boolean; newlineCount: number; nextLine: string } {
  let pos = offset;
  let newlineCount = 0;

  while (pos < text.length) {
    const ch = text[pos];
    if (ch === '\r') {
      if (text[pos + 1] === '\n') pos += 2;
      else pos += 1;
      newlineCount += 1;
      continue;
    }
    if (ch === '\n') {
      pos += 1;
      newlineCount += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      // Only skip whitespace if the rest of this line is blank
      let probe = pos;
      while (probe < text.length && (text[probe] === ' ' || text[probe] === '\t')) {
        probe += 1;
      }
      if (probe >= text.length) {
        return { hasNextContent: false, newlineCount, nextLine: '' };
      }
      if (text[probe] === '\n' || text[probe] === '\r') {
        pos = probe;
        continue;
      }
      break;
    }
    break;
  }

  if (pos >= text.length) {
    return { hasNextContent: false, newlineCount, nextLine: '' };
  }

  const lineEnd = text.indexOf('\n', pos);
  const rawNext = lineEnd === -1 ? text.slice(pos) : text.slice(pos, lineEnd);
  const nextLine = rawNext.endsWith('\r') ? rawNext.slice(0, -1) : rawNext;
  return { hasNextContent: true, newlineCount, nextLine };
}

/**
 * Counts the number of consecutive line breaks immediately preceding `offset` back to
 * the end of the previous non-blank line. Also reports whether any non-blank content precedes.
 */
function inspectGapBefore(
  text: string,
  offset: number
): { hasPrevContent: boolean; newlineCount: number; prevEndOffset: number } {
  let pos = offset;
  let newlineCount = 0;

  while (pos > 0) {
    const ch = text[pos - 1];
    if (ch === '\n') {
      pos -= 1;
      if (pos > 0 && text[pos - 1] === '\r') pos -= 1;
      newlineCount += 1;
      continue;
    }
    if (ch === '\r') {
      pos -= 1;
      newlineCount += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      // Only skip horizontal whitespace if it occupies an otherwise blank line
      let probe = pos - 1;
      while (probe > 0 && (text[probe - 1] === ' ' || text[probe - 1] === '\t')) {
        probe -= 1;
      }
      if (probe === 0) {
        return { hasPrevContent: false, newlineCount, prevEndOffset: 0 };
      }
      if (text[probe - 1] === '\n' || text[probe - 1] === '\r') {
        pos = probe;
        continue;
      }
      break;
    }
    break;
  }

  if (pos === 0) {
    return { hasPrevContent: false, newlineCount, prevEndOffset: 0 };
  }

  return { hasPrevContent: true, newlineCount, prevEndOffset: pos };
}

function splitRawLines(text: string): string[] {
  return text.split(/\r?\n/);
}

function firstLineOf(s: string): string {
  const idx = s.indexOf('\n');
  const raw = idx === -1 ? s : s.slice(0, idx);
  return raw.endsWith('\r') ? raw.slice(0, -1) : raw;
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
export const TARGET_NOT_FOUND_DROP_REASON =
  "The AI quoted text that isn't in your note exactly. Try selecting that section and asking again.";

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

    const match = findTargetOnce(searchSlice, edit.find);
    if (!match.ok) {
      if (match.count === 0 && allowedRange !== undefined && containsTargetText(content, edit.find)) {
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

    const match = findTargetOnce(searchSlice, edit.anchor);
    if (!match.ok) {
      if (match.count === 0 && allowedRange !== undefined && containsTargetText(content, edit.anchor)) {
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
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    const insertedLines = splitRawLines(inserted);
    const insertedFirstLine = insertedLines[0] ?? '';

    const beforeLines = splitRawLines(searchSlice.slice(0, bounds.end));
    const neededBefore =
      bounds.endKind === 'list-item' && isSameListAsPreceding(beforeLines, insertedFirstLine)
        ? 1
        : 2;
    const sepBefore = eol.repeat(neededBefore);

    const gapAfter = inspectGapAfter(searchSlice, bounds.end);
    let extraAfter = '';
    if (gapAfter.hasNextContent) {
      const virtualPreceding =
        neededBefore === 1 ? [...beforeLines, ...insertedLines] : [...insertedLines];
      const neededAfter = isSameListAsPreceding(virtualPreceding, gapAfter.nextLine) ? 1 : 2;
      if (gapAfter.newlineCount < neededAfter) {
        extraAfter = eol.repeat(neededAfter - gapAfter.newlineCount);
      }
    }

    // Splice strictly at bounds.end so existing surrounding text & gaps stay byte-for-byte untouched.
    return buildSuccess(bounds.end, bounds.end, sepBefore + inserted + extraAfter);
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

    const match = findTargetOnce(searchSlice, edit.anchor);
    if (!match.ok) {
      if (match.count === 0 && allowedRange !== undefined && containsTargetText(content, edit.anchor)) {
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
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    const insertedLines = splitRawLines(inserted);
    const insertedFirstLine = insertedLines[0] ?? '';
    const anchorBlockFirstLine = firstLineOf(searchSlice.slice(bounds.start));

    const gapBefore = inspectGapBefore(searchSlice, bounds.start);
    let extraBefore = '';
    let prevLines: string[] = [];
    let sameListBefore = false;
    if (gapBefore.hasPrevContent) {
      prevLines = splitRawLines(searchSlice.slice(0, gapBefore.prevEndOffset));
      sameListBefore = isSameListAsPreceding(prevLines, insertedFirstLine);
      const neededBefore = sameListBefore ? 1 : 2;
      if (gapBefore.newlineCount < neededBefore) {
        extraBefore = eol.repeat(neededBefore - gapBefore.newlineCount);
      }
    }

    const virtualPrecedingForAfter =
      sameListBefore && gapBefore.newlineCount === 1
        ? [...prevLines, ...insertedLines]
        : [...insertedLines];
    const neededAfter =
      bounds.startKind === 'list-item' &&
      isSameListAsPreceding(virtualPrecedingForAfter, anchorBlockFirstLine)
        ? 1
        : 2;
    const sepAfter = eol.repeat(neededAfter);

    // Splice strictly at bounds.start so existing surrounding text & gaps stay byte-for-byte untouched.
    return buildSuccess(bounds.start, bounds.start, extraBefore + inserted + sepAfter);
  }

  if (edit.type === 'append') {
    if (typeof edit.text !== 'string' || edit.text.trim().length === 0) {
      return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
    }

    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    if (searchSlice.trim().length === 0) {
      return buildSuccess(0, searchSlice.length, inserted);
    }

    const gapBefore = inspectGapBefore(searchSlice, searchSlice.length);
    const prevLines = splitRawLines(searchSlice.slice(0, gapBefore.prevEndOffset));
    const insertedFirstLine = firstLineOf(inserted);
    const neededBefore = isSameListAsPreceding(prevLines, insertedFirstLine) ? 1 : 2;
    const extraBefore =
      gapBefore.newlineCount < neededBefore
        ? eol.repeat(neededBefore - gapBefore.newlineCount)
        : '';

    // Append strictly at end of slice without consuming existing trailing gaps.
    return buildSuccess(searchSlice.length, searchSlice.length, extraBefore + inserted);
  }

  return { ok: false, reason: 'invalid_edit', message: NOTE_CHANGED_ERROR_MESSAGE };
}

// ============================================================================
// General Structural Validation (validateEditResult)
// ============================================================================

export type ValidateEditResultOutcome =
  | { ok: true }
  | { ok: false; reason: string };

interface DelimiterCounts {
  backtickFenceLines: number;
  tildeFenceLines: number;
  unclosedFence: boolean;
  displayMath: number;
  inlineMath: number;
  backticks: number;
  unclosedBacktickSpan: boolean;
  wikiOpen: number;
  wikiClose: number;
  wikiMinDepth: number;
  bracketOpen: number;
  bracketClose: number;
  bracketMinDepth: number;
  parenOpen: number;
  parenClose: number;
  parenMinDepth: number;
}

function scanDelimiters(text: string): DelimiterCounts {
  const lines = splitRawLines(text);
  let backtickFenceLines = 0;
  let tildeFenceLines = 0;
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;
  const nonFenceLines: string[] = [];

  for (const raw of lines) {
    if (openFenceChar !== null) {
      const trimmed = raw.trim();
      if (
        trimmed.length >= openFenceLen &&
        trimmed.split('').every((ch) => ch === openFenceChar)
      ) {
        if (openFenceChar === '`') backtickFenceLines += 1;
        else tildeFenceLines += 1;
        openFenceChar = null;
        openFenceLen = 0;
      }
      continue;
    }

    const fenceMatch = raw.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const fc = fenceMatch[1][0] as '`' | '~';
      const flen = fenceMatch[1].length;
      const info = raw.slice((fenceMatch.index ?? 0) + fenceMatch[0].length);
      if (fc !== '`' || !info.includes('`')) {
        if (fc === '`') backtickFenceLines += 1;
        else tildeFenceLines += 1;
        openFenceChar = fc;
        openFenceLen = flen;
        continue;
      }
    }

    nonFenceLines.push(raw);
  }

  let displayMath = 0;
  let inlineMath = 0;
  let backticks = 0;
  let openBacktickLen = 0;
  let wikiOpen = 0;
  let wikiClose = 0;
  let wikiDepth = 0;
  let wikiMinDepth = 0;
  let bracketOpen = 0;
  let bracketClose = 0;
  let bracketDepth = 0;
  let bracketMinDepth = 0;
  let parenOpen = 0;
  let parenClose = 0;
  let parenDepth = 0;
  let parenMinDepth = 0;

  // Strip leading ordered-list "1) " markers from non-fence lines so ")" isn't treated as unmatched paren
  const cleanedBody = nonFenceLines
    .map((line) => line.replace(/^(\s*\d+)\)(\s+)/, '$1 $2'))
    .join('\n');

  let i = 0;
  while (i < cleanedBody.length) {
    const ch = cleanedBody[i];

    // Inside an inline code span: only matching backtick runs can close it
    if (openBacktickLen > 0) {
      if (ch === '`') {
        let runLen = 0;
        while (i + runLen < cleanedBody.length && cleanedBody[i + runLen] === '`') {
          runLen += 1;
        }
        backticks += runLen;
        if (runLen === openBacktickLen) {
          openBacktickLen = 0;
        }
        i += runLen;
        continue;
      }
      i += 1;
      continue;
    }

    // Backslash escape outside code spans
    if (ch === '\\' && i + 1 < cleanedBody.length) {
      i += 2;
      continue;
    }

    // Inline code span opener
    if (ch === '`') {
      let runLen = 0;
      while (i + runLen < cleanedBody.length && cleanedBody[i + runLen] === '`') {
        runLen += 1;
      }
      backticks += runLen;
      openBacktickLen = runLen;
      i += runLen;
      continue;
    }

    // Math delimiters ($ and $$)
    if (ch === '$') {
      if (cleanedBody[i + 1] === '$') {
        displayMath += 1;
        i += 2;
      } else {
        inlineMath += 1;
        i += 1;
      }
      continue;
    }

    // Wiki-links [[ ]] and brackets [ ]
    if (ch === '[' && cleanedBody[i + 1] === '[') {
      wikiOpen += 1;
      wikiDepth += 1;
      i += 2;
      continue;
    }
    if (ch === ']' && cleanedBody[i + 1] === ']' && wikiDepth > 0) {
      wikiClose += 1;
      wikiDepth -= 1;
      if (wikiDepth < wikiMinDepth) wikiMinDepth = wikiDepth;
      i += 2;
      continue;
    }
    if (ch === '[') {
      bracketOpen += 1;
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      bracketClose += 1;
      bracketDepth -= 1;
      if (bracketDepth < bracketMinDepth) bracketMinDepth = bracketDepth;
      i += 1;
      continue;
    }

    // Parentheses ( )
    if (ch === '(') {
      parenOpen += 1;
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      parenClose += 1;
      parenDepth -= 1;
      if (parenDepth < parenMinDepth) parenMinDepth = parenDepth;
      i += 1;
      continue;
    }

    i += 1;
  }

  return {
    backtickFenceLines,
    tildeFenceLines,
    unclosedFence: openFenceChar !== null,
    displayMath,
    inlineMath,
    backticks,
    unclosedBacktickSpan: openBacktickLen !== 0,
    wikiOpen,
    wikiClose,
    wikiMinDepth,
    bracketOpen,
    bracketClose,
    bracketMinDepth,
    parenOpen,
    parenClose,
    parenMinDepth,
  };
}

function validateInsertedDelimiters(text: string): ValidateEditResultOutcome {
  const c = scanDelimiters(text);
  if (c.unclosedFence || c.backtickFenceLines % 2 !== 0 || c.tildeFenceLines % 2 !== 0) {
    return { ok: false, reason: 'unclosed code fence' };
  }
  if (c.displayMath % 2 !== 0) {
    return { ok: false, reason: 'unclosed math block ($$)' };
  }
  if (c.inlineMath % 2 !== 0) {
    return { ok: false, reason: 'unbalanced inline math ($)' };
  }
  if (c.unclosedBacktickSpan || c.backticks % 2 !== 0) {
    return { ok: false, reason: 'unbalanced backtick' };
  }
  if (c.wikiOpen !== c.wikiClose || c.wikiMinDepth < 0) {
    return { ok: false, reason: 'unbalanced wiki-link' };
  }
  if (c.bracketOpen !== c.bracketClose || c.bracketMinDepth < 0) {
    return { ok: false, reason: 'unbalanced brackets' };
  }
  if (c.parenOpen !== c.parenClose || c.parenMinDepth < 0) {
    return { ok: false, reason: 'unbalanced parentheses' };
  }
  return { ok: true };
}

function validateReplaceDelimiters(find: string, replace: string): ValidateEditResultOutcome {
  const f = scanDelimiters(find);
  const r = scanDelimiters(replace);

  if (f.backtickFenceLines % 2 !== r.backtickFenceLines % 2 || f.tildeFenceLines % 2 !== r.tildeFenceLines % 2) {
    return { ok: false, reason: 'unclosed code fence' };
  }
  if (f.displayMath % 2 !== r.displayMath % 2) {
    return { ok: false, reason: 'unclosed math block ($$)' };
  }
  if (f.inlineMath % 2 !== r.inlineMath % 2) {
    return { ok: false, reason: 'unbalanced inline math ($)' };
  }
  if (f.backticks % 2 !== r.backticks % 2) {
    return { ok: false, reason: 'unbalanced backtick' };
  }
  if (
    f.wikiOpen - f.wikiClose !== r.wikiOpen - r.wikiClose ||
    (f.wikiOpen + f.wikiClose) % 2 !== (r.wikiOpen + r.wikiClose) % 2 ||
    (f.wikiMinDepth >= 0 && r.wikiMinDepth < 0)
  ) {
    return { ok: false, reason: 'unbalanced wiki-link' };
  }
  if (
    f.bracketOpen - f.bracketClose !== r.bracketOpen - r.bracketClose ||
    (f.bracketOpen + f.bracketClose) % 2 !== (r.bracketOpen + r.bracketClose) % 2 ||
    (f.bracketMinDepth >= 0 && r.bracketMinDepth < 0)
  ) {
    return { ok: false, reason: 'unbalanced brackets' };
  }
  if (
    f.parenOpen - f.parenClose !== r.parenOpen - r.parenClose ||
    (f.parenOpen + f.parenClose) % 2 !== (r.parenOpen + r.parenClose) % 2 ||
    (f.parenMinDepth >= 0 && r.parenMinDepth < 0)
  ) {
    return { ok: false, reason: 'unbalanced parentheses' };
  }
  return { ok: true };
}

/**
 * Counts GFM table columns on a single row, respecting escaped pipes (`\|`),
 * inline code spans, and inline math spans.
 */
function countTableColumns(raw: string): number {
  let s = raw.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);

  let cols = 1;
  let inMath = false;
  let openBacktickLen = 0;

  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (openBacktickLen > 0) {
      if (ch === '`') {
        let runLen = 0;
        while (i + runLen < s.length && s[i + runLen] === '`') runLen += 1;
        if (runLen === openBacktickLen) openBacktickLen = 0;
        i += runLen - 1;
      }
      continue;
    }
    if (ch === '\\' && i + 1 < s.length) {
      i += 1;
      continue;
    }
    if (ch === '`') {
      let runLen = 0;
      while (i + runLen < s.length && s[i + runLen] === '`') runLen += 1;
      openBacktickLen = runLen;
      i += runLen - 1;
      continue;
    }
    if (ch === '$') {
      inMath = !inMath;
      continue;
    }
    if (ch === '|' && !inMath) {
      cols += 1;
    }
  }
  return cols;
}

function isPipeTableCandidateLine(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.includes('|')) return false;
  if (TABLE_SEP_RE.test(trimmed)) return true;
  if (trimmed.startsWith('|')) return true;
  return false;
}

function validateTableGroup(group: string[]): ValidateEditResultOutcome {
  if (group.length < 2) {
    return { ok: false, reason: 'incomplete table (missing header or separator row)' };
  }
  const header = group[0];
  const sep = group[1];
  if (!header.includes('|') || !sep.includes('|') || !TABLE_SEP_RE.test(sep)) {
    return { ok: false, reason: 'table is missing a valid separator row' };
  }
  const expectedCols = countTableColumns(header);
  if (expectedCols < 1) {
    return { ok: false, reason: 'invalid table header' };
  }
  if (countTableColumns(sep) !== expectedCols) {
    return { ok: false, reason: 'table rows have mismatched column counts' };
  }
  for (let r = 2; r < group.length; r += 1) {
    if (countTableColumns(group[r]) !== expectedCols) {
      return { ok: false, reason: 'table rows have mismatched column counts' };
    }
  }
  return { ok: true };
}

/**
 * Validates Markdown syntax (list markers, ATX headings, GFM tables, callouts) on non-code,
 * non-math lines. When `checkStandaloneTables` is true, orphan pipe rows also fail.
 */
function validateLinesSyntax(
  text: string,
  options: { checkTables: boolean }
): ValidateEditResultOutcome {
  const lines = splitRawLines(text);
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;
  let inMathBlock = false;
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (openFenceChar !== null) {
      if (
        trimmed.length >= openFenceLen &&
        trimmed.split('').every((ch) => ch === openFenceChar)
      ) {
        openFenceChar = null;
        openFenceLen = 0;
      }
      i += 1;
      continue;
    }

    if (inMathBlock) {
      if (isMultiLineMathDelimiter(raw)) {
        inMathBlock = false;
      }
      i += 1;
      continue;
    }

    const fenceMatch = raw.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const fc = fenceMatch[1][0] as '`' | '~';
      const flen = fenceMatch[1].length;
      const info = raw.slice((fenceMatch.index ?? 0) + fenceMatch[0].length);
      if (fc !== '`' || !info.includes('`')) {
        openFenceChar = fc;
        openFenceLen = flen;
        i += 1;
        continue;
      }
    }

    if (isSingleLineMathBlock(raw)) {
      i += 1;
      continue;
    }
    if (isMultiLineMathDelimiter(raw)) {
      inMathBlock = true;
      i += 1;
      continue;
    }

    // List markers: reject decimal markers (2.5.), ranges (2-3.), or missing space after ordered marker
    if (INVALID_DECIMAL_LIST_RE.test(raw) || INVALID_RANGE_LIST_RE.test(raw)) {
      return { ok: false, reason: 'invalid list marker (use whole numbers)' };
    }
    if (INVALID_TIGHT_ORDERED_LIST_RE.test(raw)) {
      return { ok: false, reason: 'list marker must be followed by a space' };
    }

    // ATX headings must have a space after # (1-6 hashes), but a line starting with
    // a valid single-# inline tag (e.g. `#physics`) is prose, not a malformed heading.
    if (INVALID_ATX_HEADING_RE.test(raw)) {
      const firstToken = raw.replace(/^ {0,3}/, '').split(/\s/, 1)[0];
      if (!isValidSingleHashTagToken(firstToken)) {
        return { ok: false, reason: 'heading must have a space after #' };
      }
    }

    // Callout syntax: > [!type] (and reject bare [!type] missing leading >)
    if (CALLOUT_RE.test(raw) && !VALID_CALLOUT_LINE_RE.test(raw)) {
      return { ok: false, reason: 'invalid callout syntax (expected > [!type])' };
    }
    if (MISSING_QUOTE_CALLOUT_RE.test(raw)) {
      return { ok: false, reason: 'callout must start with > [!type]' };
    }

    // GFM tables: validate contiguous pipe-table groups
    if (
      options.checkTables &&
      (isPipeTableCandidateLine(raw) ||
        (i + 1 < lines.length &&
          raw.includes('|') &&
          lines[i + 1].includes('|') &&
          TABLE_SEP_RE.test(lines[i + 1])))
    ) {
      const group: string[] = [raw];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) {
        group.push(lines[j]);
        j += 1;
      }
      const tableCheck = validateTableGroup(group);
      if (!tableCheck.ok) {
        return tableCheck;
      }
      i = j;
      continue;
    }

    i += 1;
  }

  return { ok: true };
}

/**
 * Pure structural validator for an AI edit result. Runs all 6 invariants on the active slice
 * (full note, or selection slice when `allowedRange` is provided):
 * 1. No collateral damage to blocks outside the splice.
 * 2. Do not split an existing list of the same kind.
 * 3. Delimiter balance (fences, $$, inline $, backticks, [], (), [[]]).
 * 4. Valid Markdown/NablaMD syntax (list markers, ATX headings, GFM tables, callouts).
 * 5. Protected regions (YAML frontmatter; no inserting inside fence or $$ unless anchoring the whole block).
 * 6. Selection scope respected (comparisons run on the selection slice).
 */
export function validateEditResult(
  contentBefore: string,
  edit: AiNoteEdit,
  applyResult: ApplyEditResult,
  allowedRange?: TextRange
): ValidateEditResultOutcome {
  if (!applyResult.ok) {
    return { ok: false, reason: applyResult.message };
  }

  const baseOffset = allowedRange ? allowedRange.start : 0;
  const sliceBefore = allowedRange
    ? contentBefore.slice(allowedRange.start, allowedRange.end)
    : contentBefore;
  const nextRange = applyResult.nextAllowedRange ?? allowedRange;
  const sliceAfter = nextRange
    ? applyResult.content.slice(nextRange.start, nextRange.end)
    : applyResult.content;

  const relStart = applyResult.spliceStart - baseOffset;
  const relEnd = applyResult.spliceEnd - baseOffset;
  const delta = applyResult.replacement.length - (relEnd - relStart);
  const afterSpliceEnd = relEnd + delta;

  const allBlocksBefore = parseMarkdownBlockSpans(sliceBefore);
  const allBlocksAfter = parseMarkdownBlockSpans(sliceAfter);
  const blocksBefore = allBlocksBefore.filter((b) => b.kind !== 'blank');
  const blocksAfter = allBlocksAfter.filter((b) => b.kind !== 'blank');

  // --- Invariant 5: Protected regions ---
  const frontmatterBefore = blocksBefore.find((b) => b.kind === 'frontmatter');
  if (frontmatterBefore) {
    if (relStart <= frontmatterBefore.end && relEnd >= frontmatterBefore.start) {
      return { ok: false, reason: 'cannot modify protected frontmatter' };
    }
  }

  if (edit.type === 'insert_after' || edit.type === 'insert_before') {
    const anchorMatch = findTargetOnce(sliceBefore, edit.anchor);
    if (anchorMatch.ok) {
      for (const b of blocksBefore) {
        if (b.kind !== 'fence' && b.kind !== 'math-block') continue;
        const overlapsBlock = anchorMatch.start < b.end && anchorMatch.end > b.start;
        if (overlapsBlock) {
          const isWholeBlock = anchorMatch.start === b.start && anchorMatch.end === b.end;
          if (!isWholeBlock) {
            return {
              ok: false,
              reason:
                b.kind === 'fence'
                  ? 'cannot insert inside a code block (anchor the whole block)'
                  : 'cannot insert inside a math block (anchor the whole block)',
            };
          }
        }
      }
    }
    // Also refuse any insertion point strictly inside an existing fence or math-block
    for (const b of blocksBefore) {
      if ((b.kind === 'fence' || b.kind === 'math-block') && relStart > b.start && relStart < b.end) {
        return {
          ok: false,
          reason:
            b.kind === 'fence'
              ? 'cannot insert inside a code block'
              : 'cannot insert inside a math block',
        };
      }
    }
  }

  // --- Invariant 3: Delimiter balance ---
  if (edit.type === 'replace_text') {
    const delimCheck = validateReplaceDelimiters(applyResult.expectedText, edit.replace);
    if (!delimCheck.ok) return delimCheck;
  } else {
    const delimCheck = validateInsertedDelimiters(edit.text);
    if (!delimCheck.ok) return delimCheck;
  }

  // --- Invariant 4: Valid syntax ---
  if (edit.type === 'replace_text') {
    // Check syntax of the affected blocks in sliceAfter (so adding a valid row inside an existing table passes,
    // while breaking a table, introducing a decimal list marker, bad heading, or malformed callout fails).
    const affectedBlocksAfter = blocksAfter.filter(
      (b) => b.end > relStart && b.start < Math.max(afterSpliceEnd, relStart + 1)
    );
    for (const block of affectedBlocksAfter) {
      if (block.kind === 'fence' || block.kind === 'math-block') {
        if (block.unclosed) {
          return {
            ok: false,
            reason: block.kind === 'fence' ? 'unclosed code fence' : 'unclosed math block ($$)',
          };
        }
        continue;
      }
      const blockText = sliceAfter.slice(block.start, block.end);
      const syntaxCheck = validateLinesSyntax(blockText, { checkTables: true });
      if (!syntaxCheck.ok) return syntaxCheck;
    }
    // Also check the replacement lines themselves if replacement was pure deletion/inline inside a non-fence block
    const inProtectedBefore = blocksBefore.some(
      (b) =>
        (b.kind === 'fence' || b.kind === 'math-block') &&
        relStart >= b.start &&
        relEnd <= b.end
    );
    if (!inProtectedBefore && edit.replace.length > 0) {
      const repSyntax = validateLinesSyntax(edit.replace, { checkTables: false });
      if (!repSyntax.ok) return repSyntax;
    }
  } else {
    const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
    const syntaxCheck = validateLinesSyntax(inserted, { checkTables: true });
    if (!syntaxCheck.ok) return syntaxCheck;
  }

  // --- Invariant 2: Do not split an existing list ---
  if (edit.type === 'insert_after' || edit.type === 'insert_before') {
    let prevBlock: ParsedBlockSpan | null = null;
    for (let idx = blocksBefore.length - 1; idx >= 0; idx -= 1) {
      if (blocksBefore[idx].end <= relStart) {
        prevBlock = blocksBefore[idx];
        break;
      }
    }
    let nextBlock: ParsedBlockSpan | null = null;
    for (let idx = 0; idx < blocksBefore.length; idx += 1) {
      if (blocksBefore[idx].start >= relEnd) {
        nextBlock = blocksBefore[idx];
        break;
      }
    }

    if (prevBlock && nextBlock && prevBlock.kind === 'list-item' && nextBlock.kind === 'list-item') {
      const prevLines = splitRawLines(sliceBefore.slice(0, prevBlock.end));
      const nextFirstLine = firstLineOf(sliceBefore.slice(nextBlock.start, nextBlock.end));
      if (isSameListAsPreceding(prevLines, nextFirstLine)) {
        const inserted = edit.text.replace(/^\r?\n+|\r?\n+$/g, '');
        const insertedNonBlankBlocks = parseMarkdownBlockSpans(inserted).filter(
          (b) => b.kind !== 'blank'
        );
        if (
          insertedNonBlankBlocks.length === 0 ||
          insertedNonBlankBlocks[0].kind !== 'list-item' ||
          insertedNonBlankBlocks[insertedNonBlankBlocks.length - 1].kind !== 'list-item'
        ) {
          return { ok: false, reason: 'cannot split an existing list' };
        }
        const insertedLines = splitRawLines(inserted);
        const insertedFirst = insertedLines[0] ?? '';
        const sameKindBefore = isSameListAsPreceding(prevLines, insertedFirst);
        const sameKindAfter = isSameListAsPreceding([...prevLines, ...insertedLines], nextFirstLine);
        if (!sameKindBefore || !sameKindAfter) {
          return { ok: false, reason: 'cannot split an existing list' };
        }
      }
    }
  }

  // --- Invariant 1: No collateral damage ---
  const prefixBefore = blocksBefore.filter((b) => b.end <= relStart);
  const prefixAfter = blocksAfter.filter((b) => b.end <= relStart);
  if (prefixBefore.length !== prefixAfter.length) {
    return { ok: false, reason: 'edit damaged surrounding blocks' };
  }
  for (let i = 0; i < prefixBefore.length; i += 1) {
    const pb = prefixBefore[i];
    const pa = prefixAfter[i];
    if (
      pb.kind !== pa.kind ||
      sliceBefore.slice(pb.start, pb.end) !== sliceAfter.slice(pa.start, pa.end)
    ) {
      return { ok: false, reason: 'edit damaged surrounding blocks' };
    }
  }

  const suffixBefore = blocksBefore.filter((b) => b.start >= relEnd);
  const suffixAfter = blocksAfter.filter((b) => b.start >= afterSpliceEnd);
  if (suffixBefore.length !== suffixAfter.length) {
    return { ok: false, reason: 'edit damaged surrounding blocks' };
  }
  for (let i = 0; i < suffixBefore.length; i += 1) {
    const sb = suffixBefore[i];
    const sa = suffixAfter[i];
    if (
      sb.kind !== sa.kind ||
      sliceBefore.slice(sb.start, sb.end) !== sliceAfter.slice(sa.start, sa.end)
    ) {
      return { ok: false, reason: 'edit damaged surrounding blocks' };
    }
  }

  // Ensure no newly created block inside the splice is an unclosed fence or unclosed math block
  for (const b of blocksAfter) {
    if (b.unclosed && b.end > relStart && b.start < afterSpliceEnd) {
      return {
        ok: false,
        reason: b.kind === 'fence' ? 'unclosed code fence' : 'unclosed math block ($$)',
      };
    }
  }

  return { ok: true };
}
