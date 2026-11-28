import React, { useCallback } from 'react';
import {
  findTokenIndexAtMarkdownOffset,
  getMarkdownCaretInfo,
  serializeInlineDomToMarkdown,
  tokenizeInlineMarkdown,
} from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { EditorMode } from '../../types/folio';
import { CompiledInlinePlugins, EditorSelectionSnapshot } from './types';

interface UseEditorCommandsOptions {
  docId: string;
  docContent: string;
  blocks: MarkdownBlock[];
  editorMode: EditorMode;
  inlinePlugins: CompiledInlinePlugins;
  focusedLine: number | null;
  setFocusedLine: React.Dispatch<React.SetStateAction<number | null>>;
  setFocusedRawOffset: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingCodeLine: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingMathLine: React.Dispatch<React.SetStateAction<number | null>>;
  blocksContainerRef: React.RefObject<HTMLDivElement | null>;
  lineElementsRef: React.RefObject<Map<number, HTMLDivElement>>;
  rawTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onChangeContent: (docId: string, content: string) => void;
  replaceLines: (startLine: number, endLine: number, replacementText: string) => void;
  focusBlockAt: (line: number, rawOffset: number) => void;
  handleCommitInlineText: (block: MarkdownBlock, nextText: string, isFullRawLine?: boolean) => void;
  getCurrentSelectionSnapshot: () => EditorSelectionSnapshot | null;
  onOpenInlineMath: (line: number, tokenIdx: number, autoFocusVisual?: boolean) => void;
}

export function useEditorCommands({
  docId,
  docContent,
  blocks,
  editorMode,
  inlinePlugins,
  focusedLine,
  setFocusedLine,
  setFocusedRawOffset,
  setEditingCodeLine,
  setEditingMathLine,
  blocksContainerRef,
  lineElementsRef,
  rawTextareaRef,
  onChangeContent,
  replaceLines,
  focusBlockAt,
  handleCommitInlineText,
  getCurrentSelectionSnapshot,
  onOpenInlineMath,
}: UseEditorCommandsOptions) {
  const selectAll = useCallback(() => {
    if (editorMode === 'raw') {
      const ta = rawTextareaRef.current;
      if (ta) {
        ta.focus();
        ta.select();
      }
      return;
    }

    setFocusedLine(null);
    setFocusedRawOffset(null);
    setEditingCodeLine(null);

    const container = blocksContainerRef.current;
    if (!container) return;

    const active = document.activeElement as HTMLElement | null;
    if (active && active !== container && container.contains(active)) {
      active.blur();
    }
    container.focus({ preventScroll: true });

    requestAnimationFrame(() => {
      const blockNodes = container.querySelectorAll('[data-block-start]');
      if (blockNodes.length === 0) return;
      const first = blockNodes[0];
      const last = blockNodes[blockNodes.length - 1];
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.childNodes.length);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });
  }, [blocksContainerRef, editorMode, rawTextareaRef, setEditingCodeLine, setFocusedLine, setFocusedRawOffset]);

  const focusEnd = useCallback(() => {
    if (editorMode === 'raw') {
      rawTextareaRef.current?.focus();
      return;
    }
    setEditingCodeLine(null);
    setEditingMathLine(null);
    const last = blocks[blocks.length - 1];
    if (!last) {
      focusBlockAt(0, 0);
      return;
    }
    if (last.type === 'paragraph' || last.type === 'empty') {
      focusBlockAt(last.startLine, last.raw.length);
    } else {
      const nextContent = `${docContent}\n`;
      const nextIdx = nextContent.split('\n').length - 1;
      onChangeContent(docId, nextContent);
      focusBlockAt(nextIdx, 0);
    }
  }, [
    blocks,
    docContent,
    docId,
    editorMode,
    focusBlockAt,
    onChangeContent,
    rawTextareaRef,
    setEditingCodeLine,
    setEditingMathLine,
  ]);

  const duplicateBlock = useCallback(
    (block: MarkdownBlock) => {
      const lines = docContent.split('\n');
      const slice = lines.slice(block.startLine, block.endLine + 1);
      lines.splice(block.endLine + 1, 0, ...slice);
      onChangeContent(docId, lines.join('\n'));
    },
    [docContent, docId, onChangeContent]
  );

  const deleteBlock = useCallback(
    (block: MarkdownBlock) => {
      const lines = docContent.split('\n');
      lines.splice(block.startLine, block.endLine - block.startLine + 1);
      if (lines.length === 0) lines.push('');
      onChangeContent(docId, lines.join('\n'));
      setFocusedLine(null);
      setFocusedRawOffset(null);
      setEditingCodeLine(null);
      setEditingMathLine(null);
    },
    [docContent, docId, onChangeContent, setEditingCodeLine, setEditingMathLine, setFocusedLine, setFocusedRawOffset]
  );

  const moveBlock = useCallback(
    (blockIdx: number, delta: -1 | 1) => {
      const targetIdx = blockIdx + delta;
      if (targetIdx < 0 || targetIdx >= blocks.length) return;
      const current = blocks[blockIdx];
      const neighbor = blocks[targetIdx];
      if (!current || !neighbor) return;
      if (current.type === 'frontmatter' || neighbor.type === 'frontmatter') return;

      const lines = docContent.split('\n');
      const first = delta < 0 ? neighbor : current;
      const second = delta < 0 ? current : neighbor;
      const firstLines = lines.slice(first.startLine, first.endLine + 1);
      const secondLines = lines.slice(second.startLine, second.endLine + 1);
      lines.splice(
        first.startLine,
        second.endLine - first.startLine + 1,
        ...secondLines,
        ...firstLines
      );
      onChangeContent(docId, lines.join('\n'));
      setFocusedLine(null);
      setFocusedRawOffset(null);
    },
    [blocks, docContent, docId, onChangeContent, setFocusedLine, setFocusedRawOffset]
  );

  const insertCodeBlockAtEnd = useCallback(() => {
    if (editorMode === 'read') return;
    const template = '```\n\n```';
    const lines = docContent.split('\n');
    const last = blocks[blocks.length - 1];
    let insertAt = 0;
    if (!last) {
      onChangeContent(docId, `${template}\n`);
      setEditingCodeLine(0);
      return;
    }
    if (last.type === 'empty' || (last.type === 'paragraph' && !last.content.trim())) {
      insertAt = last.startLine;
      lines.splice(insertAt, 1, ...template.split('\n'), '');
    } else {
      insertAt = last.endLine + 1;
      lines.splice(insertAt, 0, ...template.split('\n'));
    }
    onChangeContent(docId, lines.join('\n'));
    setFocusedLine(null);
    setFocusedRawOffset(null);
    setEditingCodeLine(insertAt);
  }, [blocks, docContent, docId, editorMode, onChangeContent, setEditingCodeLine, setFocusedLine, setFocusedRawOffset]);

  const insertTableAtEnd = useCallback(() => {
    if (editorMode === 'read') return;
    const template = '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |';
    const lines = docContent.split('\n');
    const last = blocks[blocks.length - 1];
    if (!last) {
      onChangeContent(docId, `${template}\n`);
      return;
    }
    if (last.type === 'empty' || (last.type === 'paragraph' && !last.content.trim())) {
      lines.splice(last.startLine, 1, ...template.split('\n'), '');
    } else {
      lines.splice(last.endLine + 1, 0, ...template.split('\n'));
    }
    onChangeContent(docId, lines.join('\n'));
    setFocusedLine(null);
    setFocusedRawOffset(null);
  }, [blocks, docContent, docId, editorMode, onChangeContent, setFocusedLine, setFocusedRawOffset]);

  const insertMathAtEnd = useCallback(() => {
    if (editorMode === 'read') return;
    const template = '$$\n\n$$';
    const lines = docContent.split('\n');
    const last = blocks[blocks.length - 1];
    let insertAt = 0;
    if (!last) {
      onChangeContent(docId, `${template}\n`);
      setEditingMathLine(0);
      return;
    }
    if (last.type === 'empty' || (last.type === 'paragraph' && !last.content.trim())) {
      insertAt = last.startLine;
      lines.splice(insertAt, 1, ...template.split('\n'), '');
    } else {
      insertAt = last.endLine + 1;
      lines.splice(insertAt, 0, ...template.split('\n'));
    }
    onChangeContent(docId, lines.join('\n'));
    setFocusedLine(null);
    setFocusedRawOffset(null);
    setEditingMathLine(insertAt);
  }, [blocks, docContent, docId, editorMode, onChangeContent, setEditingMathLine, setFocusedLine, setFocusedRawOffset]);

  const insertDividerAtEnd = useCallback(() => {
    if (editorMode === 'read') return;
    const lines = docContent.split('\n');
    const last = blocks[blocks.length - 1];
    if (!last) {
      onChangeContent(docId, '---\n');
      focusBlockAt(1, 0);
      return;
    }
    if (last.type === 'empty' || (last.type === 'paragraph' && !last.content.trim())) {
      lines.splice(last.startLine, 1, '---', '');
      onChangeContent(docId, lines.join('\n'));
      focusBlockAt(last.startLine + 1, 0);
    } else {
      lines.splice(last.endLine + 1, 0, '---', '');
      onChangeContent(docId, lines.join('\n'));
      focusBlockAt(last.endLine + 2, 0);
    }
  }, [blocks, docContent, docId, editorMode, focusBlockAt, onChangeContent]);

  const insertMarkdown = useCallback(
    (markdown: string) => {
      if (editorMode === 'read') return;
      const trimmed = markdown.replace(/^\n+|\n+$/g, '');
      if (!trimmed) return;

      if (editorMode === 'raw' && rawTextareaRef.current) {
        const el = rawTextareaRef.current;
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const needsLeadNl =
          start > 0 && el.value[start - 1] !== '\n'
            ? '\n\n'
            : start > 1 && el.value[start - 2] !== '\n'
              ? '\n'
              : '';
        const needsTrailNl =
          end < el.value.length && el.value[end] !== '\n' ? '\n\n' : '';
        const inserted = `${needsLeadNl}${trimmed}${needsTrailNl}`;
        const next = el.value.slice(0, start) + inserted + el.value.slice(end);
        onChangeContent(docId, next);
        requestAnimationFrame(() => {
          el.focus();
          const caret = start + inserted.length;
          el.setSelectionRange(caret, caret);
        });
        return;
      }

      const targetLine = focusedLine;
      const targetBlock =
        targetLine !== null ? blocks.find((b) => b.startLine === targetLine) : undefined;
      const lines = docContent.split('\n');
      const mdLines = trimmed.split('\n');

      if (targetBlock) {
        if (
          targetBlock.type === 'empty' ||
          (targetBlock.type === 'paragraph' && !targetBlock.content.trim())
        ) {
          lines.splice(targetBlock.startLine, 1, ...mdLines);
        } else {
          lines.splice(targetBlock.endLine + 1, 0, '', ...mdLines);
        }
        onChangeContent(docId, lines.join('\n'));
      } else {
        const base = docContent.replace(/\n+$/g, '');
        const next = base ? `${base}\n\n${trimmed}\n` : `${trimmed}\n`;
        onChangeContent(docId, next);
      }
      setFocusedLine(null);
      setFocusedRawOffset(null);
    },
    [blocks, docContent, docId, editorMode, focusedLine, onChangeContent, rawTextareaRef, setFocusedLine, setFocusedRawOffset]
  );

  const replaceSelection = useCallback(
    (replacement: string, snapshot?: EditorSelectionSnapshot | null) => {
      if (editorMode === 'read') return false;
      const snap = snapshot ?? getCurrentSelectionSnapshot();
      if (!snap || snap.docId !== docId) return false;

      if (snap.rawRange) {
        const { start, end } = snap.rawRange;
        if (
          start >= 0 &&
          end <= docContent.length &&
          docContent.slice(start, end) === snap.text
        ) {
          const next = docContent.slice(0, start) + replacement + docContent.slice(end);
          onChangeContent(docId, next);
          return true;
        }
      }

      if (snap.liveLine) {
        const targetBlock = blocks.find((b) => b.startLine === snap.liveLine!.startLine);
        if (targetBlock) {
          const { startMdOffset, endMdOffset, hasDomPrefix, fullLineDomMd } = snap.liveLine;
          const nextDomMd =
            fullLineDomMd.slice(0, startMdOffset) +
            replacement +
            fullLineDomMd.slice(endMdOffset);
          handleCommitInlineText(targetBlock, nextDomMd, hasDomPrefix);
          window.getSelection()?.removeAllRanges();
          return true;
        }
      }

      const exactIdx = docContent.indexOf(snap.text);
      if (exactIdx !== -1) {
        const next =
          docContent.slice(0, exactIdx) +
          replacement +
          docContent.slice(exactIdx + snap.text.length);
        onChangeContent(docId, next);
        window.getSelection()?.removeAllRanges();
        return true;
      }

      return false;
    },
    [blocks, docContent, docId, editorMode, getCurrentSelectionSnapshot, handleCommitInlineText, onChangeContent]
  );

  const insertTable = useCallback(() => {
    if (editorMode === 'read') return;
    const template = '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |';

    if (editorMode === 'raw' && rawTextareaRef.current) {
      const el = rawTextareaRef.current;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const needsLeadNl = start > 0 && el.value[start - 1] !== '\n' ? '\n\n' : '';
      const needsTrailNl = end < el.value.length && el.value[end] !== '\n' ? '\n' : '';
      const inserted = `${needsLeadNl}${template}${needsTrailNl}`;
      const next = el.value.slice(0, start) + inserted + el.value.slice(end);
      onChangeContent(docId, next);
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + needsLeadNl.length + 2;
        el.setSelectionRange(caret, caret + 8);
      });
      return;
    }

    const targetLine = focusedLine ?? blocks[blocks.length - 1]?.startLine ?? 0;
    const targetBlock =
      blocks.find((b) => b.startLine === targetLine) || blocks[blocks.length - 1];
    const lines = docContent.split('\n');

    if (!targetBlock) {
      onChangeContent(docId, `${template}\n`);
      return;
    }

    if (
      targetBlock.type === 'empty' ||
      (targetBlock.type === 'paragraph' && !targetBlock.content.trim())
    ) {
      const replacement = template.split('\n');
      if (targetBlock.endLine === lines.length - 1) replacement.push('');
      lines.splice(targetBlock.startLine, 1, ...replacement);
    } else {
      lines.splice(targetBlock.endLine + 1, 0, ...template.split('\n'));
    }
    onChangeContent(docId, lines.join('\n'));
    setFocusedLine(null);
    setFocusedRawOffset(null);
  }, [blocks, docContent, docId, editorMode, focusedLine, onChangeContent, rawTextareaRef, setFocusedLine, setFocusedRawOffset]);

  const insertMathBlock = useCallback(() => {
    if (editorMode === 'read') return;
    const template = '$$\n\n$$';

    if (editorMode === 'raw' && rawTextareaRef.current) {
      const el = rawTextareaRef.current;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const needsLeadNl = start > 0 && el.value[start - 1] !== '\n' ? '\n\n' : '';
      const needsTrailNl = end < el.value.length && el.value[end] !== '\n' ? '\n' : '';
      const inserted = `${needsLeadNl}${template}${needsTrailNl}`;
      const next = el.value.slice(0, start) + inserted + el.value.slice(end);
      onChangeContent(docId, next);
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + needsLeadNl.length + 3;
        el.setSelectionRange(caret, caret);
      });
      return;
    }

    const targetLine = focusedLine ?? blocks[blocks.length - 1]?.startLine ?? 0;
    const targetBlock =
      blocks.find((b) => b.startLine === targetLine) || blocks[blocks.length - 1];
    const lines = docContent.split('\n');
    let insertAt = 0;

    if (!targetBlock) {
      onChangeContent(docId, `${template}\n`);
      setEditingMathLine(0);
      return;
    }

    if (
      targetBlock.type === 'empty' ||
      (targetBlock.type === 'paragraph' && !targetBlock.content.trim())
    ) {
      insertAt = targetBlock.startLine;
      const replacement = template.split('\n');
      if (targetBlock.endLine === lines.length - 1) replacement.push('');
      lines.splice(insertAt, 1, ...replacement);
    } else {
      insertAt = targetBlock.endLine + 1;
      lines.splice(insertAt, 0, ...template.split('\n'));
    }
    onChangeContent(docId, lines.join('\n'));
    setFocusedLine(null);
    setFocusedRawOffset(null);
    setEditingMathLine(insertAt);
  }, [blocks, docContent, docId, editorMode, focusedLine, onChangeContent, rawTextareaRef, setEditingMathLine, setFocusedLine, setFocusedRawOffset]);

  const insertProperties = useCallback(() => {
    if (editorMode === 'read') return;
    if (blocks[0]?.type === 'frontmatter') return;
    const next = docContent.trim() === '' ? '---\n---\n' : `---\n---\n${docContent}`;
    onChangeContent(docId, next);
    setFocusedLine(null);
    setFocusedRawOffset(null);
  }, [blocks, docContent, docId, editorMode, onChangeContent, setFocusedLine, setFocusedRawOffset]);

  const insertSnippet = useCallback(
    (prefix: string, suffix = '', placeholder = '') => {
      if (editorMode === 'read') return;

      if (editorMode === 'raw' && rawTextareaRef.current) {
        const el = rawTextareaRef.current;
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const selected = el.value.slice(start, end) || placeholder;
        const next = el.value.slice(0, start) + prefix + selected + suffix + el.value.slice(end);
        onChangeContent(docId, next);
        requestAnimationFrame(() => {
          el.focus();
          const caret = start + prefix.length + selected.length;
          el.setSelectionRange(caret, caret);
        });
        return;
      }

      const targetLine = focusedLine ?? blocks[blocks.length - 1]?.startLine ?? 0;
      const targetBlock =
        blocks.find((b) => b.startLine === targetLine) || blocks[blocks.length - 1];

      if (targetBlock && (prefix === '## ' || prefix === '- [ ] ' || prefix === '> ')) {
        const newRaw = `${prefix}${targetBlock.content}`;
        replaceLines(targetBlock.startLine, targetBlock.endLine, newRaw);
        focusBlockAt(targetBlock.startLine, newRaw.length);
        return;
      }

      const el = targetBlock ? lineElementsRef.current.get(targetBlock.startLine) : null;
      if (el && targetBlock) {
        const sel = window.getSelection();
        const selectedText =
          sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel.toString() : '';
        const { mdOffset } = getMarkdownCaretInfo(el);
        const hasPrefixInDom = el.querySelector('[data-block-prefix]') !== null;
        const inner = selectedText || placeholder;
        const tokenMd = `${prefix}${inner}${suffix}`;
        const cur = serializeInlineDomToMarkdown(el);
        const before = cur.slice(0, mdOffset);
        const after = cur.slice(mdOffset + selectedText.length);
        const nextText = `${before}${tokenMd}${after}`;
        handleCommitInlineText(targetBlock, nextText, hasPrefixInDom);
        const rawTargetOffset =
          (hasPrefixInDom ? 0 : targetBlock.prefix?.length || 0) +
          mdOffset +
          prefix.length +
          inner.length;
        focusBlockAt(targetBlock.startLine, rawTargetOffset);
      }
    },
    [
      blocks,
      docId,
      editorMode,
      focusBlockAt,
      focusedLine,
      handleCommitInlineText,
      lineElementsRef,
      onChangeContent,
      rawTextareaRef,
      replaceLines,
    ]
  );

  const insertSmartMath = useCallback(() => {
    if (editorMode === 'read') return;

    if (editorMode === 'raw' && rawTextareaRef.current) {
      const el = rawTextareaRef.current;
      const val = el.value;
      const start = el.selectionStart ?? val.length;
      const end = el.selectionEnd ?? val.length;
      const lineStart = val.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const nextNl = val.indexOf('\n', end);
      const lineEnd = nextNl === -1 ? val.length : nextNl;
      const currentLineText = val.slice(lineStart, lineEnd);

      // On an empty line in raw mode, insert a $$ block; mid-line, insert inline $...$
      if (start === end && currentLineText.trim() === '') {
        insertMathBlock();
        return;
      }

      const selected = val.slice(start, end);
      const next = `${val.slice(0, start)}$${selected}$${val.slice(end)}`;
      onChangeContent(docId, next);
      requestAnimationFrame(() => {
        el.focus();
        const caret = start + 1 + selected.length;
        el.setSelectionRange(caret, caret);
      });
      return;
    }

    const targetBlock =
      focusedLine !== null
        ? blocks.find((b) => b.startLine === focusedLine) ?? null
        : blocks[blocks.length - 1] ?? null;

    // On an empty line or when no editable text line is active, insert a centered $$ math block
    const isEmptyOrNonInlineBlock =
      !targetBlock ||
      targetBlock.type === 'empty' ||
      (targetBlock.type === 'paragraph' && targetBlock.content.trim() === '') ||
      targetBlock.type === 'math-block' ||
      targetBlock.type === 'code' ||
      targetBlock.type === 'table' ||
      targetBlock.type === 'image' ||
      targetBlock.type === 'hr' ||
      targetBlock.type === 'frontmatter' ||
      targetBlock.type === 'plugin-block';

    if (isEmptyOrNonInlineBlock) {
      insertMathBlock();
      return;
    }

    const el = lineElementsRef.current.get(targetBlock.startLine);
    const hasPrefixInDom = el ? el.querySelector('[data-block-prefix]') !== null : false;
    const prefixLen = targetBlock.prefix?.length || 0;

    let selectedText = '';
    let mdOffset = targetBlock.content.length;
    let cur = targetBlock.content;

    if (el) {
      const sel = window.getSelection();
      selectedText =
        sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel.toString() : '';
      const caretInfo = getMarkdownCaretInfo(el);
      cur = serializeInlineDomToMarkdown(el);
      mdOffset = caretInfo.mdOffset;
    }

    const sanitizedSelected = selectedText.replace(/\r?\n+/g, ' ').replace(/\$/g, '').trim();
    const inner = sanitizedSelected.length > 0 ? sanitizedSelected : ' ';
    const tokenMd = `$${inner}$`;
    const before = cur.slice(0, mdOffset);
    const after = cur.slice(mdOffset + selectedText.length);
    const nextText = `${before}${tokenMd}${after}`;

    handleCommitInlineText(targetBlock, nextText, hasPrefixInDom);

    // Compute the exact token index of the inserted inline math inside block.content
    const nextContent = hasPrefixInDom ? nextText.slice(prefixLen) : nextText;
    const tokenStartInContent = Math.max(0, mdOffset - (hasPrefixInDom ? prefixLen : 0));
    const tokens = tokenizeInlineMarkdown(nextContent, inlinePlugins);
    const insertedTokenIdx = findTokenIndexAtMarkdownOffset(
      tokens,
      tokenStartInContent + 1,
      true,
      true
    );

    setFocusedLine(null);
    setFocusedRawOffset(null);
    if (insertedTokenIdx !== null) {
      onOpenInlineMath(targetBlock.startLine, insertedTokenIdx, true);
    }
  }, [
    blocks,
    docId,
    editorMode,
    focusedLine,
    handleCommitInlineText,
    inlinePlugins,
    insertMathBlock,
    lineElementsRef,
    onChangeContent,
    onOpenInlineMath,
    rawTextareaRef,
    setFocusedLine,
    setFocusedRawOffset,
  ]);

  return {
    selectAll,
    focusEnd,
    duplicateBlock,
    deleteBlock,
    moveBlock,
    insertCodeBlockAtEnd,
    insertTableAtEnd,
    insertMathAtEnd,
    insertDividerAtEnd,
    insertMarkdown,
    replaceSelection,
    insertTable,
    insertMathBlock,
    insertSmartMath,
    insertProperties,
    insertSnippet,
  };
}
