import React, { useCallback, useEffect, useRef } from 'react';
import {
  getDomPointAtMarkdownOffset,
  getMarkdownCaretInfo,
  getMarkdownOffsetAtPoint,
  serializeInlineDomToMarkdown,
} from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { resolveEditorSelection } from '../../lib/selectionMarkdown';
import { EditorMode } from '../../types/folio';
import { getCaretPointFromCoords, reconstructRawLine } from './editorUtils';

interface UseLiveBlockInteractionOptions {
  docId: string;
  docContent: string;
  blocks: MarkdownBlock[];
  editorMode: EditorMode;
  focusedLine: number | null;
  setFocusedLine: React.Dispatch<React.SetStateAction<number | null>>;
  setFocusedRawOffset: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingCodeLine: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingMathLine: React.Dispatch<React.SetStateAction<number | null>>;
  blocksContainerRef: React.RefObject<HTMLDivElement | null>;
  lineElementsRef: React.RefObject<Map<number, HTMLDivElement>>;
  onChangeContent: (docId: string, content: string) => void;
  replaceLines: (startLine: number, endLine: number, replacementText: string) => void;
  focusBlockAt: (line: number, rawOffset: number) => void;
  selectAll: () => void;
}

type SelectionWithModify = Selection & {
  modify?: (alter: string, direction: string, granularity: string) => void;
};

export type DashShortcutAction = 'properties' | 'hr' | null;

export interface DashShortcutInput {
  blocks: MarkdownBlock[];
  block: MarkdownBlock;
  curText: string;
  editorMode: EditorMode;
}

/**
 * Decides what pressing Enter on a "---" / "***" / "___" line should do.
 * At line 0 in live mode, parseMarkdownBlocks already classifies a lone "---"
 * as an 'hr' block as soon as it is typed, so both 'paragraph' and 'hr' must
 * trigger 'properties' when the note does not already start with frontmatter.
 */
export function getDashShortcutAction({
  blocks,
  block,
  curText,
  editorMode,
}: DashShortcutInput): DashShortcutAction {
  if (editorMode !== 'live') return null;
  if (block.type !== 'paragraph' && block.type !== 'hr') return null;
  const trimmed = curText.trim();
  if (!/^(?:---|\*\*\*|___)$/.test(trimmed)) return null;

  const hasLeadingFrontmatter = blocks[0]?.type === 'frontmatter';
  if (trimmed === '---' && block.startLine === 0) {
    return hasLeadingFrontmatter ? null : 'properties';
  }
  return 'hr';
}

function isAtomicBlock(block: MarkdownBlock | undefined): boolean {
  if (!block) return false;
  return (
    block.type === 'frontmatter' ||
    block.type === 'code' ||
    block.type === 'math-block' ||
    block.type === 'table' ||
    block.type === 'hr' ||
    block.type === 'image'
  );
}

function findAdjacentNavigableBlock(
  blocks: MarkdownBlock[],
  fromIdx: number,
  dir: -1 | 1,
  lineElements: Map<number, HTMLDivElement>
): MarkdownBlock | null {
  for (let i = fromIdx + dir; i >= 0 && i < blocks.length; i += dir) {
    const candidate = blocks[i];
    if (lineElements.has(candidate.startLine) || candidate.type === 'hr') {
      return candidate;
    }
  }
  return null;
}

function getCaretVisualInfo(
  el: HTMLDivElement,
  mdOffset: number,
  textLen: number
): {
  isOnFirstVisualLine: boolean;
  isOnLastVisualLine: boolean;
  caretX: number;
} {
  const elRect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const parsedLineHeight = parseFloat(cs.lineHeight);
  const fontSize = parseFloat(cs.fontSize) || 16;
  const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : fontSize * 1.5;
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;

  if (textLen === 0 || elRect.height <= lineHeight * 1.45 + padTop + padBottom) {
    let caretX = elRect.left;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0).cloneRange();
      range.collapse(false);
      const rects = range.getClientRects();
      const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
      if (rect && (rect.height > 0 || rect.left > 0)) {
        caretX = rect.left;
      }
    }
    return {
      isOnFirstVisualLine: true,
      isOnLastVisualLine: true,
      caretX,
    };
  }

  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const focusRange = el.ownerDocument.createRange();
    if (sel.focusNode && el.contains(sel.focusNode)) {
      try {
        focusRange.setStart(sel.focusNode, sel.focusOffset);
        focusRange.collapse(true);
      } catch {
        focusRange.setStart(el, 0);
        focusRange.collapse(true);
      }
    } else {
      const r = sel.getRangeAt(0);
      focusRange.setStart(r.endContainer, r.endOffset);
      focusRange.collapse(true);
    }

    const rects = focusRange.getClientRects();
    let rect: DOMRect | null = rects.length > 0 ? rects[rects.length - 1] : null;
    if (!rect || (rect.height === 0 && rect.top === 0 && rect.left === 0)) {
      const bounding = focusRange.getBoundingClientRect();
      if (bounding && (bounding.height > 0 || bounding.top > 0 || bounding.left > 0)) {
        rect = bounding;
      }
    }

    if (rect && (rect.height > 0 || rect.top > 0)) {
      const topDist = rect.top - (elRect.top + padTop);
      const bottomDist = elRect.bottom - padBottom - rect.bottom;
      return {
        isOnFirstVisualLine: topDist < lineHeight * 0.75,
        isOnLastVisualLine: bottomDist < lineHeight * 0.75,
        caretX: rect.left,
      };
    }
  }

  return {
    isOnFirstVisualLine: mdOffset === 0,
    isOnLastVisualLine: mdOffset >= textLen,
    caretX: mdOffset === 0 ? elRect.left : elRect.right,
  };
}

function computeTargetInlineOffsetForX(
  targetBlock: MarkdownBlock,
  targetEl: HTMLDivElement | undefined,
  caretX: number,
  enterFromTop: boolean
): number {
  if (!targetEl || targetBlock.content.length === 0) {
    return enterFromTop ? 0 : targetBlock.content.length;
  }
  const rect = targetEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return enterFromTop ? 0 : targetBlock.content.length;
  }
  const probeY = enterFromTop
    ? rect.top + Math.min(10, rect.height / 2)
    : rect.bottom - Math.min(10, rect.height / 2);
  const probeX = Math.max(rect.left + 1, Math.min(caretX, rect.right - 1));
  const pt = getCaretPointFromCoords(targetEl.ownerDocument, probeX, probeY);
  if (pt && targetEl.contains(pt.node)) {
    return getMarkdownOffsetAtPoint(targetEl, pt.node, pt.offset).mdOffset;
  }
  return enterFromTop ? 0 : targetBlock.content.length;
}

export function useLiveBlockInteraction({
  docId,
  docContent,
  blocks,
  editorMode,
  focusedLine,
  setFocusedLine,
  setFocusedRawOffset,
  setEditingCodeLine,
  setEditingMathLine,
  blocksContainerRef,
  lineElementsRef,
  onChangeContent,
  replaceLines,
  focusBlockAt,
  selectAll,
}: UseLiveBlockInteractionOptions) {
  const dragOriginRef = useRef<{
    active: boolean;
    x: number;
    y: number;
    escaped: boolean;
    anchorLine: number | null;
  }>({ active: false, x: 0, y: 0, escaped: false, anchorLine: null });

  useEffect(() => {
    const onWindowPointerUp = () => {
      dragOriginRef.current.active = false;
    };
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, []);

  const handleKeyDownBlock = useCallback(
    (
      e: React.KeyboardEvent<HTMLDivElement>,
      block: MarkdownBlock,
      blockIdx: number,
      showEditablePrefix: boolean
    ) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        e.stopPropagation();
        selectAll();
        return;
      }

      const el = e.currentTarget;
      const sel = window.getSelection();
      const isCollapsed = !sel || sel.rangeCount === 0 || sel.isCollapsed;
      const { mdOffset } = getMarkdownCaretInfo(el);
      const curText = serializeInlineDomToMarkdown(el);
      const prefixLen = showEditablePrefix ? block.prefix?.length || 0 : 0;
      const isCallout =
        block.type === 'plugin-block' && block.pluginMatch?.plugin.templateType === 'callout';

      // Horizontal rule / start-of-note properties shortcut on Enter
      if (e.key === 'Enter' && !e.shiftKey) {
        const dashAction = getDashShortcutAction({ blocks, block, curText, editorMode });
        if (dashAction === 'properties') {
          e.preventDefault();
          const lines = docContent.split('\n');
          if (lines.length <= 1) {
            lines.splice(0, 1, '---', '---', '');
          } else {
            lines.splice(0, 1, '---', '---');
          }
          onChangeContent(docId, lines.join('\n'));
          setFocusedLine(null);
          setFocusedRawOffset(null);
          requestAnimationFrame(() => {
            const addBtn = blocksContainerRef.current?.querySelector<HTMLButtonElement>(
              '[data-properties-add-btn="true"]'
            );
            addBtn?.focus({ preventScroll: true });
          });
          return;
        }
        if (dashAction === 'hr') {
          e.preventDefault();
          const lines = docContent.split('\n');
          lines.splice(block.startLine, 1, '---', '');
          onChangeContent(docId, lines.join('\n'));
          focusBlockAt(block.startLine + 1, 0);
          return;
        }
      }

      // Fenced code / display math shortcut on Enter
      if (e.key === 'Enter' && !e.shiftKey && block.type === 'paragraph') {
        const fenceStart = curText.match(/^```([a-zA-Z0-9_-]*)$/);
        if (fenceStart) {
          e.preventDefault();
          const lines = docContent.split('\n');
          const replacement = [`\`\`\`${fenceStart[1]}`, '', '```'];
          if (block.endLine === lines.length - 1) replacement.push('');
          lines.splice(block.startLine, 1, ...replacement);
          onChangeContent(docId, lines.join('\n'));
          setFocusedLine(null);
          setFocusedRawOffset(null);
          setEditingCodeLine(block.startLine);
          return;
        }
        if (curText.trim() === '$$') {
          e.preventDefault();
          const lines = docContent.split('\n');
          const replacement = ['$$', '', '$$'];
          if (block.endLine === lines.length - 1) replacement.push('');
          lines.splice(block.startLine, 1, ...replacement);
          onChangeContent(docId, lines.join('\n'));
          setFocusedLine(null);
          setFocusedRawOffset(null);
          setEditingMathLine(block.startLine);
          return;
        }
      }

      // Enter & Shift+Enter (intercept Shift+Enter too so browser never inserts a phantom <br>)
      if (e.key === 'Enter') {
        e.preventDefault();

        if (prefixLen > 0 && mdOffset < prefixLen) {
          const beforeRaw = curText.slice(0, mdOffset);
          const afterRaw = curText.slice(mdOffset);
          const lines = docContent.split('\n');
          lines.splice(block.startLine, 1, beforeRaw, afterRaw);
          onChangeContent(docId, lines.join('\n'));
          focusBlockAt(block.startLine + 1, 0);
          return;
        }

        const contentText = prefixLen > 0 ? curText.slice(prefixLen) : curText;
        const contentOffset = prefixLen > 0 ? mdOffset - prefixLen : mdOffset;
        const beforeMd = contentText.slice(0, contentOffset);
        const afterMd = contentText.slice(contentOffset);

        if (
          !e.shiftKey &&
          (block.type === 'task' ||
            block.type === 'bullet' ||
            block.type === 'ordered' ||
            block.type === 'blockquote') &&
          contentText.trim() === ''
        ) {
          replaceLines(block.startLine, block.startLine, '');
          focusBlockAt(block.startLine, 0);
          return;
        }

        let nextLinePrefix = '';
        if (e.shiftKey) {
          // Soft continuation line: stay inside quote/callout card, do not repeat list bullets/numbers
          if (block.type === 'blockquote' || isCallout) {
            nextLinePrefix = '> ';
          }
        } else if (block.type === 'task') {
          nextLinePrefix = `${'  '.repeat(block.indent || 0)}- [ ] `;
        } else if (block.type === 'bullet') {
          nextLinePrefix = `${'  '.repeat(block.indent || 0)}- `;
        } else if (block.type === 'ordered') {
          const num = parseInt(block.orderedMarker || '1', 10) || 1;
          nextLinePrefix = `${'  '.repeat(block.indent || 0)}${num + 1}. `;
        } else if (block.type === 'blockquote' || isCallout) {
          nextLinePrefix = '> ';
        }

        const currentLineRaw = reconstructRawLine(block, beforeMd);
        const lines = docContent.split('\n');
        lines.splice(block.startLine, 1, currentLineRaw, `${nextLinePrefix}${afterMd}`);
        onChangeContent(docId, lines.join('\n'));
        focusBlockAt(block.startLine + 1, nextLinePrefix.length);
        return;
      }

      if (
        e.key === 'Tab' &&
        (block.type === 'bullet' || block.type === 'task' || block.type === 'ordered')
      ) {
        e.preventDefault();
        const lines = docContent.split('\n');
        const rawLine = lines[block.startLine] || '';
        if (e.shiftKey) {
          if (rawLine.startsWith('  ')) {
            lines[block.startLine] = rawLine.slice(2);
            onChangeContent(docId, lines.join('\n'));
          }
        } else {
          lines[block.startLine] = '  ' + rawLine;
          onChangeContent(docId, lines.join('\n'));
        }
        return;
      }

      // Backspace at offset 0 (ONLY when selection is collapsed so highlighted text starting at col 0 deletes normally)
      if (e.key === 'Backspace' && isCollapsed && mdOffset === 0) {
        if (blockIdx > 0) {
          const prevBlock = blocks[blockIdx - 1];
          if (prevBlock && !isAtomicBlock(prevBlock)) {
            e.preventDefault();
            const prevRawLen = prevBlock.raw.length;
            const merged = `${prevBlock.raw}${curText}`;
            const lines = docContent.split('\n');
            lines.splice(prevBlock.startLine, 2, merged);
            onChangeContent(docId, lines.join('\n'));
            focusBlockAt(prevBlock.startLine, prevRawLen);
          } else if (prevBlock && isAtomicBlock(prevBlock)) {
            if (block.type === 'empty' && curText === '') {
              e.preventDefault();
              const lines = docContent.split('\n');
              lines.splice(block.startLine, 1);
              onChangeContent(docId, lines.join('\n'));
              const fallbackPrev = findAdjacentNavigableBlock(
                blocks,
                blockIdx,
                -1,
                lineElementsRef.current
              );
              if (fallbackPrev) {
                focusBlockAt(fallbackPrev.startLine, fallbackPrev.raw.length);
              } else {
                setFocusedLine(null);
                setFocusedRawOffset(null);
              }
            } else if (prevBlock.type === 'hr') {
              e.preventDefault();
              focusBlockAt(prevBlock.startLine, prevBlock.raw.length);
            }
          }
        }
        return;
      }

      // Forward Delete at end of line (collapsed selection)
      if (e.key === 'Delete' && isCollapsed && mdOffset >= curText.length) {
        if (blockIdx < blocks.length - 1) {
          const nextBlock = blocks[blockIdx + 1];
          const curRaw = showEditablePrefix ? curText : reconstructRawLine(block, curText);
          if (nextBlock && !isAtomicBlock(nextBlock)) {
            e.preventDefault();
            const merged = `${curRaw}${nextBlock.raw}`;
            const lines = docContent.split('\n');
            lines.splice(block.startLine, 2, merged);
            onChangeContent(docId, lines.join('\n'));
            focusBlockAt(block.startLine, curRaw.length);
          } else if (nextBlock && isAtomicBlock(nextBlock)) {
            if (block.type === 'empty' && curRaw === '') {
              e.preventDefault();
              const lines = docContent.split('\n');
              lines.splice(block.startLine, 1);
              onChangeContent(docId, lines.join('\n'));
              if (nextBlock.type === 'hr') {
                focusBlockAt(block.startLine, 0);
              } else {
                const fallbackPrev = findAdjacentNavigableBlock(
                  blocks,
                  blockIdx,
                  -1,
                  lineElementsRef.current
                );
                if (fallbackPrev) {
                  focusBlockAt(fallbackPrev.startLine, fallbackPrev.raw.length);
                } else {
                  setFocusedLine(null);
                  setFocusedRawOffset(null);
                }
              }
            } else if (nextBlock.type === 'hr') {
              e.preventDefault();
              focusBlockAt(nextBlock.startLine, 0);
            }
          }
        }
        return;
      }

      // Arrow navigation & Shift+Arrow cross-block selection
      const isArrow =
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight';

      if (isArrow && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const focusMdOffset =
          sel && sel.focusNode && el.contains(sel.focusNode)
            ? getMarkdownOffsetAtPoint(el, sel.focusNode, sel.focusOffset).mdOffset
            : mdOffset;
        const visual =
          e.key === 'ArrowUp' || e.key === 'ArrowDown'
            ? getCaretVisualInfo(el, focusMdOffset, curText.length)
            : null;

        const atPrevBoundary =
          (e.key === 'ArrowUp' && Boolean(visual?.isOnFirstVisualLine)) ||
          (e.key === 'ArrowLeft' && focusMdOffset === 0);
        const atNextBoundary =
          (e.key === 'ArrowDown' && Boolean(visual?.isOnLastVisualLine)) ||
          (e.key === 'ArrowRight' && focusMdOffset >= curText.length);

        if (!atPrevBoundary && !atNextBoundary) {
          return;
        }

        const dir: -1 | 1 = atPrevBoundary ? -1 : 1;
        const targetBlock = findAdjacentNavigableBlock(
          blocks,
          blockIdx,
          dir,
          lineElementsRef.current
        );
        if (!targetBlock) return;

        // Shift+Arrow crossing line boundary -> transition to cross-block DOM selection
        if (e.shiftKey) {
          const targetEl = lineElementsRef.current.get(targetBlock.startLine);
          const container = blocksContainerRef.current;
          if (!targetEl || !container) return;

          e.preventDefault();

          const anchorDomMdOffset =
            sel && sel.anchorNode && el.contains(sel.anchorNode)
              ? getMarkdownOffsetAtPoint(el, sel.anchorNode, sel.anchorOffset).mdOffset
              : mdOffset;
          const anchorInlineOffset = Math.max(0, anchorDomMdOffset - prefixLen);
          const anchorLine = block.startLine;

          let targetInlineOffset: number;
          if (e.key === 'ArrowLeft') {
            targetInlineOffset = targetBlock.content.length;
          } else if (e.key === 'ArrowRight') {
            targetInlineOffset = 0;
          } else {
            targetInlineOffset = computeTargetInlineOffsetForX(
              targetBlock,
              targetEl,
              visual?.caretX ?? el.getBoundingClientRect().left,
              dir === 1
            );
          }

          setFocusedLine(null);
          setFocusedRawOffset(null);
          el.blur();
          container.focus({ preventScroll: true });

          requestAnimationFrame(() => {
            const liveAnchorEl = lineElementsRef.current.get(anchorLine);
            const liveTargetEl = lineElementsRef.current.get(targetBlock.startLine);
            const liveSel = window.getSelection();
            if (!liveAnchorEl || !liveTargetEl || !liveSel) return;
            const anchorPt = getDomPointAtMarkdownOffset(liveAnchorEl, anchorInlineOffset);
            const focusPt = getDomPointAtMarkdownOffset(liveTargetEl, targetInlineOffset);
            liveSel.setBaseAndExtent(anchorPt.node, anchorPt.offset, focusPt.node, focusPt.offset);
          });
          return;
        }

        // Plain arrow key (collapsed) crossing to adjacent line
        if (!isCollapsed) return;

        e.preventDefault();
        if (targetBlock.type === 'hr') {
          focusBlockAt(targetBlock.startLine, dir === -1 ? targetBlock.raw.length : 0);
          return;
        }

        if (e.key === 'ArrowLeft') {
          focusBlockAt(targetBlock.startLine, targetBlock.raw.length);
          return;
        }

        if (e.key === 'ArrowRight') {
          focusBlockAt(targetBlock.startLine, targetBlock.prefix?.length || 0);
          return;
        }

        const targetEl = lineElementsRef.current.get(targetBlock.startLine);
        const targetInlineOffset = computeTargetInlineOffsetForX(
          targetBlock,
          targetEl,
          visual?.caretX ?? el.getBoundingClientRect().left,
          dir === 1
        );
        const targetPrefixLen = targetBlock.prefix?.length || 0;
        focusBlockAt(targetBlock.startLine, targetPrefixLen + targetInlineOffset);
      }
    },
    [
      blocks,
      blocksContainerRef,
      docContent,
      docId,
      editorMode,
      focusBlockAt,
      lineElementsRef,
      onChangeContent,
      replaceLines,
      selectAll,
      setEditingCodeLine,
      setEditingMathLine,
      setFocusedLine,
      setFocusedRawOffset,
    ]
  );

  const handleContainerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (
        editorMode !== 'live' ||
        e.pointerType !== 'mouse' ||
        e.button !== 0 ||
        target?.closest('math-field, textarea, input, button')
      ) {
        dragOriginRef.current.active = false;
        return;
      }
      dragOriginRef.current = {
        active: true,
        x: e.clientX,
        y: e.clientY,
        escaped: false,
        anchorLine: focusedLine,
      };
    },
    [editorMode, focusedLine]
  );

  const handleContainerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragOriginRef.current;
      if (!drag.active || e.buttons !== 1 || editorMode !== 'live') return;

      const container = blocksContainerRef.current;
      if (!container) return;

      if (drag.anchorLine !== null && !drag.escaped) {
        const anchorEl = lineElementsRef.current.get(drag.anchorLine);
        if (!anchorEl) return;
        const rect = anchorEl.getBoundingClientRect();
        if (e.clientY >= rect.top - 2 && e.clientY <= rect.bottom + 2) {
          return;
        }
        drag.escaped = true;
        setFocusedLine(null);
        setFocusedRawOffset(null);
        anchorEl.blur();
        container.focus({ preventScroll: true });

        const startX = drag.x;
        const startY = drag.y;
        const endX = e.clientX;
        const endY = e.clientY;
        requestAnimationFrame(() => {
          const startPt = getCaretPointFromCoords(document, startX, startY);
          const endPt = getCaretPointFromCoords(document, endX, endY);
          const sel = window.getSelection();
          if (
            sel &&
            startPt &&
            endPt &&
            container.contains(startPt.node) &&
            container.contains(endPt.node)
          ) {
            sel.setBaseAndExtent(startPt.node, startPt.offset, endPt.node, endPt.offset);
          }
        });
        return;
      }

      if (drag.escaped) {
        const startPt = getCaretPointFromCoords(document, drag.x, drag.y);
        const endPt = getCaretPointFromCoords(document, e.clientX, e.clientY);
        const sel = window.getSelection();
        if (
          sel &&
          startPt &&
          endPt &&
          container.contains(startPt.node) &&
          container.contains(endPt.node)
        ) {
          sel.setBaseAndExtent(startPt.node, startPt.offset, endPt.node, endPt.offset);
        }
      }
    },
    [blocksContainerRef, editorMode, lineElementsRef, setFocusedLine, setFocusedRawOffset]
  );

  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        e.stopPropagation();
        selectAll();
        return;
      }

      if (editorMode !== 'live') return;
      const target = e.target as HTMLElement | null;
      const targetTag = target?.tagName?.toLowerCase();
      if (targetTag === 'textarea' || targetTag === 'math-field' || target?.closest('math-field')) {
        return;
      }
      if (focusedLine !== null) return;

      const sel = window.getSelection() as SelectionWithModify | null;
      const container = blocksContainerRef.current;
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !container) return;

      const range = sel.getRangeAt(0);
      if (
        !container.contains(range.startContainer) &&
        !container.contains(range.endContainer)
      ) {
        return;
      }

      // Shift+Arrow while a cross-block selection is active: continue extending inside container
      const isArrow =
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight';

      if (isArrow && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.shiftKey && typeof sel.modify === 'function') {
          e.preventDefault();
          const prevAnchorNode = sel.anchorNode;
          const prevAnchorOffset = sel.anchorOffset;
          const prevFocusNode = sel.focusNode;
          const prevFocusOffset = sel.focusOffset;

          const direction =
            e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 'backward' : 'forward';
          const granularity =
            e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? 'character' : 'line';

          sel.modify('extend', direction, granularity);

          if (
            sel.focusNode &&
            !container.contains(sel.focusNode) &&
            prevAnchorNode &&
            prevFocusNode
          ) {
            sel.setBaseAndExtent(
              prevAnchorNode,
              prevAnchorOffset,
              prevFocusNode,
              prevFocusOffset
            );
          }
          return;
        }

        // Plain arrow key collapses cross-block selection into the edge block
        if (!e.shiftKey) {
          const edgeNode =
            e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? range.startContainer
              : range.endContainer;
          const edgeOffset =
            e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? range.startOffset : range.endOffset;
          const edgeWrap = (
            edgeNode.nodeType === Node.ELEMENT_NODE
              ? (edgeNode as HTMLElement)
              : edgeNode.parentElement
          )?.closest('[data-block-start]') as HTMLElement | null;
          if (edgeWrap) {
            const lineNum = Number(edgeWrap.getAttribute('data-block-start'));
            const edgeBlock = blocks.find((b) => b.startLine === lineNum);
            const edgeInlineEl = lineElementsRef.current.get(lineNum);
            if (edgeBlock && edgeInlineEl) {
              e.preventDefault();
              let inlineOff =
                e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 0 : edgeBlock.content.length;
              if (edgeInlineEl.contains(edgeNode)) {
                inlineOff = getMarkdownOffsetAtPoint(edgeInlineEl, edgeNode, edgeOffset).mdOffset;
              }
              sel.removeAllRanges();
              focusBlockAt(edgeBlock.startLine, (edgeBlock.prefix?.length || 0) + inlineOff);
              return;
            }
          }
        }
      }

      const isDelete = e.key === 'Backspace' || e.key === 'Delete';
      const isCut =
        (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'x';
      const isPrintable = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;

      if (!isDelete && !isCut && !isPrintable) return;
      e.preventDefault();

      const resolved = resolveEditorSelection(
        range,
        container,
        blocks,
        lineElementsRef.current,
        editorMode
      );

      if (isCut) {
        const cutText = resolved?.markdown || sel.toString();
        void navigator.clipboard?.writeText(cutText);
      }

      const insertChar = isPrintable ? e.key : '';

      if (!resolved) {
        onChangeContent(docId, insertChar);
        sel.removeAllRanges();
        focusBlockAt(0, insertChar.length);
        return;
      }

      const replacementRaw = `${resolved.beforeRaw}${insertChar}${resolved.afterRaw}`;
      const lines = docContent.split('\n');
      lines.splice(
        resolved.startBlock.startLine,
        resolved.endBlock.endLine - resolved.startBlock.startLine + 1,
        replacementRaw
      );
      onChangeContent(docId, lines.join('\n'));
      sel.removeAllRanges();
      focusBlockAt(
        resolved.startBlock.startLine,
        resolved.beforeRaw.length + insertChar.length
      );
    },
    [
      blocks,
      blocksContainerRef,
      docContent,
      docId,
      editorMode,
      focusBlockAt,
      focusedLine,
      lineElementsRef,
      onChangeContent,
      selectAll,
    ]
  );

  return {
    handleKeyDownBlock,
    handleContainerPointerDown,
    handleContainerPointerMove,
    handleContainerKeyDown,
  };
}
