import {
  getMarkdownOffsetAtPoint,
  serializeInlineDomToMarkdown,
} from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
import {
  reconstructRawLineFromBlock,
  resolveEditorSelection,
} from '../../lib/selectionMarkdown';
import { EditorMode, ProseFont, SyncStatus } from '../../types/folio';
import {
  ContextMenuLinkTarget,
  EditorContextMenuState,
  EditorSelectionSnapshot,
  LiveCutRange,
  LivePasteTarget,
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
  return reconstructRawLineFromBlock(block, innerText);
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
  blocks: MarkdownBlock[],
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

  const resolved = resolveEditorSelection(range, container, blocks, lineElements, editorMode);
  const text = resolved?.markdown || sel.toString();
  if (!text.trim()) return null;

  let liveLine: EditorSelectionSnapshot['liveLine'];
  if (resolved?.singleLineSelection) {
    liveLine = {
      startLine: resolved.startBlock.startLine,
      startMdOffset: resolved.singleLineSelection.startMdOffset,
      endMdOffset: resolved.singleLineSelection.endMdOffset,
      hasDomPrefix: resolved.singleLineSelection.hasDomPrefix,
      fullLineDomMd: resolved.singleLineSelection.fullLineDomMd,
    };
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
  blocks: MarkdownBlock[],
  editorMode: EditorMode,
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
  let cutRange: LiveCutRange | null = null;
  let pasteTarget: LivePasteTarget | undefined;

  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && container) {
    const range = sel.getRangeAt(0);
    if (
      container.contains(range.startContainer) ||
      container.contains(range.endContainer)
    ) {
      const resolved = resolveEditorSelection(range, container, blocks, lineElements, editorMode);
      if (resolved) {
        selectedText = resolved.markdown;
        singleLineSelection = resolved.singleLineSelection;
        if (editorMode === 'live' && !resolved.useNativeCopy) {
          cutRange = {
            startLine: resolved.startBlock.startLine,
            endLine: resolved.endBlock.endLine,
            beforeRaw: resolved.beforeRaw,
            afterRaw: resolved.afterRaw,
          };
          pasteTarget = {
            kind: 'range',
            startLine: resolved.startBlock.startLine,
            endLine: resolved.endBlock.endLine,
            beforeRaw: resolved.beforeRaw,
            afterRaw: resolved.afterRaw,
            canDropEmptyPrefix: resolved.canDropEmptyPrefix,
            fallbackFocusLine: resolved.startBlock.startLine,
            fallbackFocusOffset: resolved.beforeRaw.length,
          };
        }
      } else {
        selectedText = sel.toString();
      }
    }
  }

  // Snapshot collapsed caret or right-click point as paste target when no active selection
  if (editorMode === 'live' && !pasteTarget) {
    const lineEl = lineElements.get(block.startLine);
    if (lineEl) {
      const curDomMd = serializeInlineDomToMarkdown(lineEl);
      const hasDomPrefix = lineEl.querySelector('[data-block-prefix]') !== null;
      let caretMdOffset = curDomMd.length;

      if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        if (lineEl.contains(range.startContainer)) {
          caretMdOffset = getMarkdownOffsetAtPoint(
            lineEl,
            range.startContainer,
            range.startOffset
          ).mdOffset;
        } else {
          const pt = getCaretPointFromCoords(lineEl.ownerDocument, position.x, position.y);
          if (pt && lineEl.contains(pt.node)) {
            caretMdOffset = getMarkdownOffsetAtPoint(lineEl, pt.node, pt.offset).mdOffset;
          }
        }
      } else {
        const pt = getCaretPointFromCoords(lineEl.ownerDocument, position.x, position.y);
        if (pt && lineEl.contains(pt.node)) {
          caretMdOffset = getMarkdownOffsetAtPoint(lineEl, pt.node, pt.offset).mdOffset;
        }
      }

      const clamped = Math.max(0, Math.min(caretMdOffset, curDomMd.length));
      const beforeDom = curDomMd.slice(0, clamped);
      const afterDom = curDomMd.slice(clamped);
      const beforeRaw = hasDomPrefix ? beforeDom : reconstructRawLine(block, beforeDom);
      const canDropEmptyPrefix =
        !hasDomPrefix && Boolean(block.prefix) && beforeDom === '' && afterDom === '';

      pasteTarget = {
        kind: 'range',
        startLine: block.startLine,
        endLine: block.endLine,
        beforeRaw,
        afterRaw: afterDom,
        canDropEmptyPrefix,
        fallbackFocusLine: block.startLine,
        fallbackFocusOffset: beforeRaw.length,
      };
    } else {
      pasteTarget = {
        kind: 'after-block',
        line: block.endLine,
      };
    }
  }

  return {
    kind: 'block',
    blockStartLine: block.startLine,
    position,
    selectedText: selectedText.trim() ? selectedText : undefined,
    singleLineSelection,
    linkTarget,
    pasteTarget,
    cutRange,
  };
}

export function buildCanvasContextMenuState(
  position: { x: number; y: number },
  blocks: MarkdownBlock[],
  editorMode: EditorMode,
  container: HTMLDivElement | null,
  lineElements: Map<number, HTMLDivElement>
): Extract<EditorContextMenuState, { kind: 'canvas' }> {
  const sel = window.getSelection();
  let selectedText: string | undefined;
  let cutRange: LiveCutRange | null = null;
  let pasteTarget: LivePasteTarget = { kind: 'canvas-end' };

  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && container) {
    const range = sel.getRangeAt(0);
    if (
      container.contains(range.startContainer) ||
      container.contains(range.endContainer)
    ) {
      const resolved = resolveEditorSelection(range, container, blocks, lineElements, editorMode);
      if (resolved && resolved.markdown.trim()) {
        selectedText = resolved.markdown;
        if (editorMode === 'live' && !resolved.useNativeCopy) {
          cutRange = {
            startLine: resolved.startBlock.startLine,
            endLine: resolved.endBlock.endLine,
            beforeRaw: resolved.beforeRaw,
            afterRaw: resolved.afterRaw,
          };
          pasteTarget = {
            kind: 'range',
            startLine: resolved.startBlock.startLine,
            endLine: resolved.endBlock.endLine,
            beforeRaw: resolved.beforeRaw,
            afterRaw: resolved.afterRaw,
            canDropEmptyPrefix: resolved.canDropEmptyPrefix,
            fallbackFocusLine: resolved.startBlock.startLine,
            fallbackFocusOffset: resolved.beforeRaw.length,
          };
        }
      }
    }
  }

  return {
    kind: 'canvas',
    position,
    selectedText,
    pasteTarget,
    cutRange,
  };
}
