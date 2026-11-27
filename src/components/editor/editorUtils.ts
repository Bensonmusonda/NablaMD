import {
  getMarkdownOffsetAtPoint,
  serializeInlineDomToMarkdown,
} from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { EditorMode, ProseFont, SyncStatus } from '../../types/folio';
import {
  ContextMenuLinkTarget,
  EditorContextMenuState,
  EditorSelectionSnapshot,
  SingleLineSelectionInfo,
} from './types';

export function getCaretPointFromCoords(
  doc: Document,
  x: number,
  y: number
): { node: Node; offset: number } | null {
  const docAny = doc as Document & {
    caretPositionFromPoint?: (px: number, py: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (px: number, py: number) => Range | null;
  };
  if (typeof docAny.caretPositionFromPoint === 'function') {
    const pos = docAny.caretPositionFromPoint(x, y);
    if (pos?.offsetNode) {
      return { node: pos.offsetNode, offset: pos.offset };
    }
  }
  if (typeof docAny.caretRangeFromPoint === 'function') {
    const range = docAny.caretRangeFromPoint(x, y);
    if (range) {
      return { node: range.startContainer, offset: range.startOffset };
    }
  }
  return null;
}

export function reconstructRawLine(block: MarkdownBlock, innerText: string): string {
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

export function getFontBodyClass(proseFont: ProseFont): string {
  if (proseFont === 'serif') return 'font-serif';
  if (proseFont === 'sans') return 'font-sans';
  return 'font-editor';
}

export function getSyncLabel(syncStatus: SyncStatus, isCloudSignedIn: boolean): string {
  if (syncStatus === 'syncing') return 'Syncing…';
  if (syncStatus === 'synced' && isCloudSignedIn) return 'Synced';
  if (syncStatus === 'error') return 'Sync issue';
  return 'Saved locally';
}

export function captureSelectionSnapshot(
  docId: string,
  editorMode: EditorMode,
  container: HTMLDivElement | null,
  lineElements: Map<number, HTMLDivElement>,
  rawTextarea: HTMLTextAreaElement | null
): EditorSelectionSnapshot | null {
  if (editorMode === 'raw' && rawTextarea) {
    const start = rawTextarea.selectionStart ?? 0;
    const end = rawTextarea.selectionEnd ?? 0;
    if (end > start) {
      const text = rawTextarea.value.slice(start, end);
      if (text.trim()) {
        return {
          docId,
          text,
          mode: 'raw',
          rawRange: { start, end },
        };
      }
    }
    return null;
  }

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !container) return null;
  const range = sel.getRangeAt(0);
  if (
    !container.contains(range.startContainer) &&
    !container.contains(range.endContainer)
  ) {
    return null;
  }

  const text = sel.toString();
  if (!text.trim()) return null;

  let liveLine: EditorSelectionSnapshot['liveLine'];
  const startBlockNode =
    range.startContainer instanceof Element
      ? range.startContainer.closest('[data-block-start]')
      : range.startContainer.parentElement?.closest('[data-block-start]');
  const startLineAttr = startBlockNode?.getAttribute('data-block-start');
  if (startLineAttr !== null && startLineAttr !== undefined) {
    const lineNum = Number(startLineAttr);
    const lineEl = lineElements.get(lineNum);
    if (
      lineEl &&
      lineEl.contains(range.startContainer) &&
      lineEl.contains(range.endContainer)
    ) {
      const sOff = getMarkdownOffsetAtPoint(
        lineEl,
        range.startContainer,
        range.startOffset
      ).mdOffset;
      const eOff = getMarkdownOffsetAtPoint(
        lineEl,
        range.endContainer,
        range.endOffset
      ).mdOffset;
      const minOff = Math.min(sOff, eOff);
      const maxOff = Math.max(sOff, eOff);
      if (maxOff > minOff) {
        liveLine = {
          startLine: lineNum,
          startMdOffset: minOff,
          endMdOffset: maxOff,
          hasDomPrefix: lineEl.querySelector('[data-block-prefix]') !== null,
          fullLineDomMd: serializeInlineDomToMarkdown(lineEl),
        };
      }
    }
  }

  return {
    docId,
    text,
    mode: editorMode,
    liveLine,
  };
}

export function buildBlockContextMenuState(
  targetEl: HTMLElement | null,
  block: MarkdownBlock,
  position: { x: number; y: number },
  container: HTMLDivElement | null,
  lineElements: Map<number, HTMLDivElement>
): Extract<EditorContextMenuState, { kind: 'block' }> {
  const wikiEl = targetEl?.closest(
    '[data-template="wikilink"], [data-wikilink-open]'
  ) as HTMLElement | null;
  const anchorEl = targetEl?.closest(
    'a[data-md="link"], a[data-link-open]'
  ) as HTMLElement | null;

  let linkTarget: ContextMenuLinkTarget | null = null;

  if (wikiEl) {
    const t =
      wikiEl.getAttribute('data-target') ||
      wikiEl.getAttribute('data-wikilink-open') ||
      '';
    if (t.trim()) linkTarget = { kind: 'wikilink', target: t.trim() };
  } else if (anchorEl) {
    const href = anchorEl.getAttribute('href') || '';
    const label = anchorEl.textContent?.trim() || href;
    if (href) linkTarget = { kind: 'url', href, label };
  }

  const sel = window.getSelection();
  let selectedText = '';
  let singleLineSelection: SingleLineSelectionInfo | null = null;

  if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    if (
      container &&
      (container.contains(range.startContainer) ||
        container.contains(range.endContainer))
    ) {
      selectedText = sel.toString();
      const lineEl = lineElements.get(block.startLine);
      if (
        lineEl &&
        lineEl.contains(range.startContainer) &&
        lineEl.contains(range.endContainer)
      ) {
        const sOff = getMarkdownOffsetAtPoint(
          lineEl,
          range.startContainer,
          range.startOffset
        ).mdOffset;
        const eOff = getMarkdownOffsetAtPoint(
          lineEl,
          range.endContainer,
          range.endOffset
        ).mdOffset;
        const minOff = Math.min(sOff, eOff);
        const maxOff = Math.max(sOff, eOff);
        if (maxOff > minOff) {
          singleLineSelection = {
            fullLineDomMd: serializeInlineDomToMarkdown(lineEl),
            hasDomPrefix: lineEl.querySelector('[data-block-prefix]') !== null,
            startMdOffset: minOff,
            endMdOffset: maxOff,
            text: selectedText,
          };
        }
      }
    }
  }

  return {
    kind: 'block',
    blockStartLine: block.startLine,
    position,
    selectedText: selectedText.trim() ? selectedText : undefined,
    singleLineSelection,
    linkTarget,
  };
}
