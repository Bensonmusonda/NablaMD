import {
  getMarkdownOffsetAtPoint,
  serializeInlineDomToMarkdown,
} from './inlineDom';
import { MarkdownBlock } from './markdownEngine';
import { EditorMode } from '../types/folio';

export interface SingleLineSelectionInfo {
  fullLineDomMd: string;
  hasDomPrefix: boolean;
  startMdOffset: number;
  endMdOffset: number;
  text: string;
}

export interface ResolvedEditorSelection {
  markdown: string;
  /** True when the browser's native copy should be preserved (e.g. partial text inside a code or table block). */
  useNativeCopy: boolean;
  startBlockIdx: number;
  endBlockIdx: number;
  startBlock: MarkdownBlock;
  endBlock: MarkdownBlock;
  beforeRaw: string;
  afterRaw: string;
  canDropEmptyPrefix: boolean;
  singleLineSelection: SingleLineSelectionInfo | null;
}

export interface InlineBlockBoundary {
  hasDomPrefix: boolean;
  fullDomMd: string;
  offset: number;
}

export interface AssembleCrossBlockInput {
  blocks: MarkdownBlock[];
  startBlockIdx: number;
  endBlockIdx: number;
  startInline?: InlineBlockBoundary | null;
  endInline?: InlineBlockBoundary | null;
}

export interface AssembledCrossBlockResult {
  markdown: string;
  beforeRaw: string;
  afterRaw: string;
  canDropEmptyPrefix: boolean;
}

const BLOCK_SYNTAX_START_RE =
  /^(?:\s*[-*+]\s|\s*\d+\.\s|#{1,6}\s|>\s|```|\$\$|---\s*$|\*\*\*\s*$|___\s*$|\|.+|!\[[^\]]*\]\([^)]+\)\s*$)/;

export function startsWithMarkdownBlockSyntax(text: string): boolean {
  const firstLine = text.replace(/\r\n?/g, '\n').split('\n')[0] || '';
  return BLOCK_SYNTAX_START_RE.test(firstLine);
}

export function isInlineEditableBlockType(block: MarkdownBlock | undefined): boolean {
  if (!block) return false;
  return (
    block.type === 'paragraph' ||
    block.type === 'empty' ||
    block.type === 'heading' ||
    block.type === 'task' ||
    block.type === 'bullet' ||
    block.type === 'ordered' ||
    block.type === 'blockquote' ||
    block.type === 'plugin-block'
  );
}

export function reconstructRawLineFromBlock(block: MarkdownBlock, innerText: string): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level || 1)} ${innerText}`;
    case 'task':
      return `${'  '.repeat(block.indent || 0)}- [${block.checked ? 'x' : ' '}] ${innerText}`;
    case 'bullet':
      return `${'  '.repeat(block.indent || 0)}- ${innerText}`;
    case 'ordered':
      return `${'  '.repeat(block.indent || 0)}${block.orderedMarker || '1.'} ${innerText}`;
    case 'blockquote':
      return `> ${innerText}`;
    case 'plugin-block': {
      const m = block.raw.match(/^(>\s*\[![A-Za-z]+\]\s*)/);
      if (m) return `${m[1]}${innerText}`;
      const colon = block.raw.match(/^(::\w+\s+)/);
      if (colon) return `${colon[1]}${innerText}`;
      return innerText;
    }
    default:
      return innerText;
  }
}

/**
 * Pure, DOM-independent serializer that reconstructs canonical Markdown and
 * Cut/Paste splice boundaries (`beforeRaw`, `afterRaw`) for a multi-block selection.
 */
export function assembleCrossBlockSelection({
  blocks,
  startBlockIdx,
  endBlockIdx,
  startInline,
  endInline,
}: AssembleCrossBlockInput): AssembledCrossBlockResult {
  const startBlock = blocks[startBlockIdx];
  const endBlock = blocks[endBlockIdx];

  let startSelectedMd = startBlock.raw;
  let beforeRaw = '';

  if (startInline) {
    const startOff = Math.max(0, Math.min(startInline.offset, startInline.fullDomMd.length));
    if (startInline.hasDomPrefix) {
      startSelectedMd = startInline.fullDomMd.slice(startOff);
      beforeRaw = startInline.fullDomMd.slice(0, startOff);
    } else if (startOff === 0) {
      // Selection begins at the start of the line's visible content -> include hidden block prefix
      startSelectedMd = startBlock.raw;
      beforeRaw = '';
    } else {
      startSelectedMd = startInline.fullDomMd.slice(startOff);
      beforeRaw = reconstructRawLineFromBlock(
        startBlock,
        startInline.fullDomMd.slice(0, startOff)
      );
    }
  }

  const middleRaw: string[] = [];
  for (let i = startBlockIdx + 1; i < endBlockIdx; i += 1) {
    middleRaw.push(blocks[i].raw);
  }

  let endSelectedMd = endBlock.raw;
  let afterRaw = '';

  if (endInline) {
    const endOff = Math.max(0, Math.min(endInline.offset, endInline.fullDomMd.length));
    if (endInline.hasDomPrefix) {
      endSelectedMd = endInline.fullDomMd.slice(0, endOff);
      afterRaw = endInline.fullDomMd.slice(endOff);
    } else if (endOff === 0 && endBlock.raw.length > 0) {
      // Selection ends right at column 0 of the next non-empty line (e.g. triple-click / line drag):
      // don't pull in the next line's hidden prefix, and preserve the next line intact on Cut/Paste.
      endSelectedMd = '';
      afterRaw = endBlock.raw;
    } else if (endOff === 0) {
      endSelectedMd = '';
      afterRaw = '';
    } else {
      endSelectedMd = reconstructRawLineFromBlock(
        endBlock,
        endInline.fullDomMd.slice(0, endOff)
      );
      afterRaw = endInline.fullDomMd.slice(endOff);
    }
  }

  const parts = [startSelectedMd, ...middleRaw, endSelectedMd];
  return {
    markdown: parts.join('\n'),
    beforeRaw,
    afterRaw,
    canDropEmptyPrefix: false,
  };
}

/**
 * Pure helper that splices pasted/replacement text into document lines and computes
 * the resulting target line and raw caret offset.
 */
export function applyTextReplacementToDocument(
  docContent: string,
  startLine: number,
  endLine: number,
  beforeRaw: string,
  insertedText: string,
  afterRaw: string
): {
  nextContent: string;
  targetLine: number;
  targetRawOffset: number;
} {
  const normalized = insertedText.replace(/\r\n?/g, '\n');
  const combined = `${beforeRaw}${normalized}${afterRaw}`;
  const lines = docContent.split('\n');
  const replacementLines = combined.split('\n');
  const safeStart = Math.max(0, Math.min(startLine, lines.length));
  const safeCount = Math.max(0, Math.min(endLine - startLine + 1, lines.length - safeStart));
  lines.splice(safeStart, safeCount, ...replacementLines);

  const insertedLines = normalized.split('\n');
  const targetLine = safeStart + insertedLines.length - 1;
  const targetRawOffset =
    insertedLines.length === 1
      ? beforeRaw.length + insertedLines[0].length
      : insertedLines[insertedLines.length - 1].length;

  return {
    nextContent: lines.join('\n'),
    targetLine,
    targetRawOffset,
  };
}

function isNonEditableTokenButton(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as HTMLElement;
  return (
    el.getAttribute('data-wikilink-open') !== null ||
    el.getAttribute('data-link-open') !== null
  );
}

function visibleTextLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent || '').replace(/\u200B/g, '').length;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  if (isNonEditableTokenButton(node)) return 0;
  let total = 0;
  for (const child of Array.from(node.childNodes)) {
    total += visibleTextLength(child);
  }
  return total;
}

function getVisibleTextOffsetWithin(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  let acc = 0;
  let found = false;

  function walk(node: Node) {
    if (found) return;
    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        acc += (node.textContent || '').slice(0, targetOffset).replace(/\u200B/g, '').length;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const children = Array.from(node.childNodes).slice(0, targetOffset);
        for (const ch of children) acc += visibleTextLength(ch);
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      acc += (node.textContent || '').replace(/\u200B/g, '').length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (isNonEditableTokenButton(node)) return;
    if (!node.contains(targetNode)) {
      acc += visibleTextLength(node);
      return;
    }
    for (const child of Array.from(node.childNodes)) {
      walk(child);
      if (found) break;
    }
  }

  for (const child of Array.from(root.childNodes)) {
    walk(child);
    if (found) break;
  }
  return acc;
}

function isAtStartOfElement(el: HTMLElement, node: Node, offset: number): boolean {
  if (!el.contains(node)) return false;
  return getVisibleTextOffsetWithin(el, node, offset) === 0;
}

function isAtEndOfElement(el: HTMLElement, node: Node, offset: number): boolean {
  if (!el.contains(node)) return false;
  const total = visibleTextLength(el);
  return getVisibleTextOffsetWithin(el, node, offset) >= total;
}

function isAtomicInlineToken(el: HTMLElement): boolean {
  return (
    el.getAttribute('data-template') === 'math' ||
    el.getAttribute('data-md') === 'image'
  );
}

function getCollapsedTokenAncestors(root: HTMLElement, node: Node): HTMLElement[] {
  const result: HTMLElement[] = [];
  let cur: HTMLElement | null =
    node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  while (cur && cur !== root && root.contains(cur)) {
    if (
      cur.getAttribute('data-md') !== null &&
      cur.getAttribute('data-md-active') !== 'true' &&
      cur.getAttribute('data-raw') !== null
    ) {
      result.push(cur);
    }
    cur = cur.parentElement;
  }
  return result;
}

function getTokenMdBounds(root: HTMLElement, tokenEl: HTMLElement): { start: number; end: number } | null {
  const parent = tokenEl.parentNode;
  const raw = tokenEl.getAttribute('data-raw');
  if (!parent || raw === null) return null;
  const idx = Array.from(parent.childNodes).indexOf(tokenEl);
  if (idx < 0) return null;
  const start = getMarkdownOffsetAtPoint(root, parent, idx).mdOffset;
  return { start, end: start + raw.length };
}

/**
 * Computes canonical markdown offsets `[startMd, endMd]` for a DOM Range boundary
 * inside an inline container `root`, snapping collapsed token edges (bold, italic,
 * links, wikilinks, inline math `$...$`, etc.) so hidden syntax is preserved cleanly.
 */
export function getSnappedBoundaryMdOffset(
  root: HTMLElement,
  boundary: 'start' | 'end',
  node: Node,
  offset: number,
  otherNode: Node,
  otherOffset: number,
  fullDomMdLen: number
): number {
  if (!root.contains(node)) {
    if (node.contains(root)) {
      const elRange = root.ownerDocument.createRange();
      elRange.selectNodeContents(root);
      const ptRange = root.ownerDocument.createRange();
      try {
        ptRange.setStart(node, offset);
        ptRange.collapse(true);
        const cmpStart = ptRange.compareBoundaryPoints(Range.START_TO_START, elRange);
        if (cmpStart <= 0) return 0;
        const cmpEnd = ptRange.compareBoundaryPoints(Range.START_TO_END, elRange);
        if (cmpEnd >= 0) return fullDomMdLen;
      } catch {
        return boundary === 'start' ? 0 : fullDomMdLen;
      }
      return boundary === 'start' ? 0 : fullDomMdLen;
    }
    const pos = root.compareDocumentPosition(node);
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 0;
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return fullDomMdLen;
    return boundary === 'start' ? 0 : fullDomMdLen;
  }

  let mdOffset = getMarkdownOffsetAtPoint(root, node, offset).mdOffset;
  const ancestors = getCollapsedTokenAncestors(root, node);

  for (const tokenEl of ancestors) {
    const bounds = getTokenMdBounds(root, tokenEl);
    if (!bounds) break;

    if (isAtomicInlineToken(tokenEl)) {
      mdOffset = boundary === 'start' ? bounds.start : bounds.end;
      continue;
    }

    if (boundary === 'start') {
      const atStart = isAtStartOfElement(tokenEl, node, offset);
      const otherInside = tokenEl.contains(otherNode);
      const coversToEnd = !otherInside || isAtEndOfElement(tokenEl, otherNode, otherOffset);
      if (atStart && coversToEnd) {
        mdOffset = bounds.start;
      } else {
        break;
      }
    } else {
      const atEnd = isAtEndOfElement(tokenEl, node, offset);
      const otherInside = tokenEl.contains(otherNode);
      const coversFromStart = !otherInside || isAtStartOfElement(tokenEl, otherNode, otherOffset);
      if (atEnd && coversFromStart) {
        mdOffset = bounds.end;
      } else {
        break;
      }
    }
  }

  return Math.max(0, Math.min(mdOffset, fullDomMdLen));
}

function findBlockWrapperFromNode(container: HTMLElement, node: Node): HTMLElement | null {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  const wrap = el?.closest('[data-block-start]') as HTMLElement | null;
  return wrap && container.contains(wrap) ? wrap : null;
}

function findIntersectedBlockWrappers(
  range: Range,
  container: HTMLElement
): { first: HTMLElement | null; last: HTMLElement | null } {
  const wrappers = Array.from(container.querySelectorAll<HTMLElement>('[data-block-start]'));
  const doc = container.ownerDocument;
  const elRange = doc.createRange();

  let first: HTMLElement | null = null;
  let last: HTMLElement | null = null;

  for (const wrap of wrappers) {
    elRange.selectNodeContents(wrap);
    const rangeStartVsElEnd = range.compareBoundaryPoints(Range.END_TO_START, elRange);
    const rangeEndVsElStart = range.compareBoundaryPoints(Range.START_TO_END, elRange);
    const isEmptyWrap = elRange.collapsed;

    const overlaps = isEmptyWrap
      ? rangeStartVsElEnd <= 0 && rangeEndVsElStart >= 0
      : rangeStartVsElEnd < 0 && rangeEndVsElStart > 0;

    if (overlaps) {
      if (!first) first = wrap;
      last = wrap;
    }
  }

  return { first, last };
}

function getInlineElementForBlock(
  block: MarkdownBlock,
  editorMode: EditorMode,
  container: HTMLElement,
  lineElements: Map<number, HTMLDivElement>
): HTMLElement | null {
  if (editorMode === 'live') {
    return lineElements.get(block.startLine) ?? null;
  }
  if (!isInlineEditableBlockType(block)) return null;
  return container.querySelector<HTMLElement>(`[data-block-start="${block.startLine}"]`);
}

/**
 * Resolves any non-collapsed DOM `Range` inside the Live or Read editor into
 * canonical raw Markdown and exact line-splice metadata for Copy, Cut, and Paste.
 */
export function resolveEditorSelection(
  range: Range,
  container: HTMLElement,
  blocks: MarkdownBlock[],
  lineElements: Map<number, HTMLDivElement>,
  editorMode: EditorMode
): ResolvedEditorSelection | null {
  if (blocks.length === 0 || range.collapsed) return null;
  if (!container.contains(range.startContainer) && !container.contains(range.endContainer)) {
    return null;
  }

  let startWrap = findBlockWrapperFromNode(container, range.startContainer);
  let endWrap = findBlockWrapperFromNode(container, range.endContainer);

  if (!startWrap || !endWrap) {
    const intersected = findIntersectedBlockWrappers(range, container);
    if (!startWrap) startWrap = intersected.first;
    if (!endWrap) endWrap = intersected.last;
  }

  if (!startWrap || !endWrap) {
    return null;
  }

  const startLineAttr = Number(startWrap.getAttribute('data-block-start'));
  const endLineAttr = Number(endWrap.getAttribute('data-block-end'));

  let startBlockIdx = blocks.findIndex((b) => b.startLine === startLineAttr);
  let endBlockIdx = blocks.findIndex((b) => b.endLine === endLineAttr);
  if (startBlockIdx < 0 || endBlockIdx < 0) return null;

  if (startBlockIdx > endBlockIdx) {
    const tmp = startBlockIdx;
    startBlockIdx = endBlockIdx;
    endBlockIdx = tmp;
  }

  const startBlock = blocks[startBlockIdx];
  const endBlock = blocks[endBlockIdx];

  // Single-block selection
  if (startBlockIdx === endBlockIdx) {
    const inlineEl = getInlineElementForBlock(startBlock, editorMode, container, lineElements);

    if (inlineEl) {
      const hasDomPrefix = inlineEl.querySelector('[data-block-prefix]') !== null;
      const fullDomMd =
        editorMode === 'live' ? serializeInlineDomToMarkdown(inlineEl) : startBlock.content;

      const sOff = getSnappedBoundaryMdOffset(
        inlineEl,
        'start',
        range.startContainer,
        range.startOffset,
        range.endContainer,
        range.endOffset,
        fullDomMd.length
      );
      const eOff = getSnappedBoundaryMdOffset(
        inlineEl,
        'end',
        range.endContainer,
        range.endOffset,
        range.startContainer,
        range.startOffset,
        fullDomMd.length
      );
      const minOff = Math.min(sOff, eOff);
      const maxOff = Math.max(sOff, eOff);

      const selectedSlice = fullDomMd.slice(minOff, maxOff);
      const beforeDom = fullDomMd.slice(0, minOff);
      const afterDom = fullDomMd.slice(maxOff);
      const beforeRaw = hasDomPrefix
        ? beforeDom
        : reconstructRawLineFromBlock(startBlock, beforeDom);
      const canDropEmptyPrefix =
        !hasDomPrefix &&
        Boolean(startBlock.prefix) &&
        beforeDom === '' &&
        afterDom === '';

      const singleLineSelection: SingleLineSelectionInfo | null =
        editorMode === 'live' && maxOff > minOff
          ? {
              fullLineDomMd: fullDomMd,
              hasDomPrefix,
              startMdOffset: minOff,
              endMdOffset: maxOff,
              text: selectedSlice,
            }
          : null;

      return {
        markdown: selectedSlice,
        useNativeCopy: false,
        startBlockIdx,
        endBlockIdx,
        startBlock,
        endBlock,
        beforeRaw,
        afterRaw: afterDom,
        canDropEmptyPrefix,
        singleLineSelection,
      };
    }

    // Rendered display math block: return canonical $$...$$ instead of garbled KaTeX MathML+HTML text
    if (startBlock.type === 'math-block' || startBlock.type === 'hr') {
      return {
        markdown: startBlock.raw,
        useNativeCopy: false,
        startBlockIdx,
        endBlockIdx,
        startBlock,
        endBlock,
        beforeRaw: '',
        afterRaw: '',
        canDropEmptyPrefix: false,
        singleLineSelection: null,
      };
    }

    // Partial selection inside a single code block, table cell, image caption, or frontmatter:
    // let native copy preserve exact highlighted text.
    return {
      markdown: range.toString() || startBlock.raw,
      useNativeCopy: true,
      startBlockIdx,
      endBlockIdx,
      startBlock,
      endBlock,
      beforeRaw: '',
      afterRaw: '',
      canDropEmptyPrefix: false,
      singleLineSelection: null,
    };
  }

  // Multi-block / cross-block selection
  const startInlineEl = getInlineElementForBlock(startBlock, editorMode, container, lineElements);
  const endInlineEl = getInlineElementForBlock(endBlock, editorMode, container, lineElements);

  let startInline: InlineBlockBoundary | null = null;
  if (startInlineEl) {
    const hasDomPrefix = startInlineEl.querySelector('[data-block-prefix]') !== null;
    const fullDomMd =
      editorMode === 'live' ? serializeInlineDomToMarkdown(startInlineEl) : startBlock.content;
    const offset = getSnappedBoundaryMdOffset(
      startInlineEl,
      'start',
      range.startContainer,
      range.startOffset,
      range.endContainer,
      range.endOffset,
      fullDomMd.length
    );
    startInline = { hasDomPrefix, fullDomMd, offset };
  }

  let endInline: InlineBlockBoundary | null = null;
  if (endInlineEl) {
    const hasDomPrefix = endInlineEl.querySelector('[data-block-prefix]') !== null;
    const fullDomMd =
      editorMode === 'live' ? serializeInlineDomToMarkdown(endInlineEl) : endBlock.content;
    const offset = getSnappedBoundaryMdOffset(
      endInlineEl,
      'end',
      range.endContainer,
      range.endOffset,
      range.startContainer,
      range.startOffset,
      fullDomMd.length
    );
    endInline = { hasDomPrefix, fullDomMd, offset };
  }

  const assembled = assembleCrossBlockSelection({
    blocks,
    startBlockIdx,
    endBlockIdx,
    startInline,
    endInline,
  });

  return {
    markdown: assembled.markdown,
    useNativeCopy: false,
    startBlockIdx,
    endBlockIdx,
    startBlock,
    endBlock,
    beforeRaw: assembled.beforeRaw,
    afterRaw: assembled.afterRaw,
    canDropEmptyPrefix: assembled.canDropEmptyPrefix,
    singleLineSelection: null,
  };
}
