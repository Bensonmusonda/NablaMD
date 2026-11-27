import React, { useCallback, useEffect, useRef } from 'react';
import {
  getMarkdownCaretInfo,
  getMarkdownOffsetAtPoint,
  serializeInlineDomToMarkdown,
} from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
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
      const { mdOffset } = getMarkdownCaretInfo(el);
      const curText = serializeInlineDomToMarkdown(el);
      const prefixLen = showEditablePrefix ? block.prefix?.length || 0 : 0;

      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        block.type === 'paragraph' &&
        /^(?:---|\*\*\*|___)$/.test(curText.trim())
      ) {
        e.preventDefault();
        const lines = docContent.split('\n');
        if (block.startLine === 0 && curText.trim() === '---') {
          if (lines.length <= 1) {
            lines.splice(0, 1, '---', '---', '');
          } else {
            lines.splice(0, 1, '---', '---');
          }
          onChangeContent(docId, lines.join('\n'));
          setFocusedLine(null);
          setFocusedRawOffset(null);
          return;
        }
        lines.splice(block.startLine, 1, '---', '');
        onChangeContent(docId, lines.join('\n'));
        focusBlockAt(block.startLine + 1, 0);
        return;
      }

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

      if (e.key === 'Enter' && !e.shiftKey) {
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
        if (block.type === 'task') {
          nextLinePrefix = `${'  '.repeat(block.indent || 0)}- [ ] `;
        } else if (block.type === 'bullet') {
          nextLinePrefix = `${'  '.repeat(block.indent || 0)}- `;
        } else if (block.type === 'ordered') {
          const num = parseInt(block.orderedMarker || '1', 10) || 1;
          nextLinePrefix = `${'  '.repeat(block.indent || 0)}${num + 1}. `;
        } else if (block.type === 'blockquote') {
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

      // Only merge with previous line when at offset 0 of the line (not inside editable prefix)
      if (e.key === 'Backspace' && mdOffset === 0) {
        if (blockIdx > 0) {
          const prevBlock = blocks[blockIdx - 1];
          if (
            prevBlock &&
            prevBlock.type !== 'frontmatter' &&
            prevBlock.type !== 'code' &&
            prevBlock.type !== 'math-block' &&
            prevBlock.type !== 'table' &&
            prevBlock.type !== 'hr' &&
            prevBlock.type !== 'image'
          ) {
            e.preventDefault();
            const prevRawLen = prevBlock.raw.length;
            const merged = `${prevBlock.raw}${curText}`;
            const lines = docContent.split('\n');
            lines.splice(prevBlock.startLine, 2, merged);
            onChangeContent(docId, lines.join('\n'));
            focusBlockAt(prevBlock.startLine, prevRawLen);
          }
        }
        return;
      }

      if (e.key === 'ArrowUp' && mdOffset === 0 && blockIdx > 0) {
        const prev = blocks[blockIdx - 1];
        if (prev && (lineElementsRef.current.has(prev.startLine) || prev.type === 'hr')) {
          e.preventDefault();
          focusBlockAt(prev.startLine, prev.raw.length);
        }
      } else if (e.key === 'ArrowDown') {
        if (mdOffset >= curText.length && blockIdx < blocks.length - 1) {
          const next = blocks[blockIdx + 1];
          if (next && (lineElementsRef.current.has(next.startLine) || next.type === 'hr')) {
            e.preventDefault();
            focusBlockAt(next.startLine, next.prefix?.length || 0);
          }
        }
      }
    },
    [
      blocks,
      docContent,
      docId,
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

      const sel = window.getSelection();
      const container = blocksContainerRef.current;
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !container) return;

      const range = sel.getRangeAt(0);
      if (
        !container.contains(range.startContainer) &&
        !container.contains(range.endContainer)
      ) {
        return;
      }

      const isDelete = e.key === 'Backspace' || e.key === 'Delete';
      const isCut =
        (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'x';
      const isPrintable = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;

      if (!isDelete && !isCut && !isPrintable) return;
      e.preventDefault();

      if (isCut) {
        void navigator.clipboard?.writeText(sel.toString());
      }

      const insertChar = isPrintable ? e.key : '';
      const startWrap = (
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement
      )?.closest('[data-block-start]') as HTMLElement | null;
      const endWrap = (
        range.endContainer.nodeType === Node.ELEMENT_NODE
          ? (range.endContainer as HTMLElement)
          : range.endContainer.parentElement
      )?.closest('[data-block-start]') as HTMLElement | null;

      if (!startWrap || !endWrap) {
        onChangeContent(docId, insertChar);
        focusBlockAt(0, insertChar.length);
        return;
      }

      const sLine = Number(startWrap.getAttribute('data-block-start'));
      const eEndLine = Number(endWrap.getAttribute('data-block-end'));
      const startBlock = blocks.find((b) => b.startLine === sLine);
      const endBlock = blocks.find((b) => b.endLine === eEndLine);

      if (!startBlock || !endBlock) {
        onChangeContent(docId, insertChar);
        focusBlockAt(0, insertChar.length);
        return;
      }

      const startInlineEl = lineElementsRef.current.get(startBlock.startLine);
      const endInlineEl = lineElementsRef.current.get(endBlock.startLine);

      let beforeText = '';
      if (startInlineEl && startInlineEl.contains(range.startContainer)) {
        const { mdOffset } = getMarkdownOffsetAtPoint(
          startInlineEl,
          range.startContainer,
          range.startOffset
        );
        beforeText = startBlock.content.slice(0, mdOffset);
      }

      let afterText = '';
      if (endInlineEl && endInlineEl.contains(range.endContainer)) {
        const { mdOffset } = getMarkdownOffsetAtPoint(
          endInlineEl,
          range.endContainer,
          range.endOffset
        );
        afterText = endBlock.content.slice(mdOffset);
      }

      const prefix = startBlock.prefix || '';
      const replacementRaw = `${prefix}${beforeText}${insertChar}${afterText}`;
      const lines = docContent.split('\n');
      lines.splice(
        startBlock.startLine,
        endBlock.endLine - startBlock.startLine + 1,
        replacementRaw
      );
      onChangeContent(docId, lines.join('\n'));
      sel.removeAllRanges();
      focusBlockAt(startBlock.startLine, prefix.length + beforeText.length + insertChar.length);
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
