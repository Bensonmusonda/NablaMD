import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLongPressContextMenu } from '../hooks/useLongPressContextMenu';
import { getMarkdownOffsetAtPoint, serializeInlineDomToMarkdown } from '../lib/inlineDom';
import { countWords, MarkdownBlock, parseMarkdownBlocks } from '../lib/markdownEngine';
import { saveNoteImage } from '../lib/mediaStorage';
import { compileActivePlugins } from '../lib/pluginEngine';
import { computeSmartAutoClose } from '../lib/smartAutoClose';
import { ContextMenu } from './ContextMenu';
import { renderEditorBlock } from './editor/blockRegistry';
import { DocumentHeader } from './editor/DocumentHeader';
import {
  buildBlockContextMenuState,
  captureSelectionSnapshot,
  getFontBodyClass,
  getSyncLabel,
  reconstructRawLine,
} from './editor/editorUtils';
import { InlineMathAssistantBar, useInlineMathAssistant } from './editor/InlineMathAssistant';
import { InsertImageModal } from './editor/InsertImageModal';
import {
  BlockRendererContext,
  EditorContextMenuState,
  EditorSelectionSnapshot,
  LiveMarkdownEditorHandle,
  LiveMarkdownEditorProps,
} from './editor/types';
import { useEditorCommands } from './editor/useEditorCommands';
import { useEditorContextMenu } from './editor/useEditorContextMenu';
import { useLiveBlockInteraction } from './editor/useLiveBlockKeyboard';

export type { EditorSelectionSnapshot, LiveMarkdownEditorHandle } from './editor/types';

export const LiveMarkdownEditor = forwardRef<LiveMarkdownEditorHandle, LiveMarkdownEditorProps>(
  (
    {
      document: activeDoc,
      plugins,
      proseFont,
      editorMode,
      syncStatus,
      isCloudSignedIn,
      showNoteMeta,
      showShareButton,
      onOpenShare,
      onToggleNoteMeta,
      onChangeContent,
      onRenameTitle,
      onWikiLinkClick,
      onShowToast,
      onAskAiSelection,
    },
    ref
  ) => {
    const [focusedLine, setFocusedLine] = useState<number | null>(null);
    const [focusedRawOffset, setFocusedRawOffset] = useState<number | null>(null);
    const [pendingCaret, setPendingCaret] = useState<{ line: number; rawOffset: number } | null>(
      null
    );
    const [editingCodeLine, setEditingCodeLine] = useState<number | null>(null);
    const [editingMathLine, setEditingMathLine] = useState<number | null>(null);
    const [editorContextMenu, setEditorContextMenu] = useState<EditorContextMenuState | null>(null);
    const [insertImageModalOpen, setInsertImageModalOpen] = useState(false);
    const [isDragOverImage, setIsDragOverImage] = useState(false);
    const [titleDraft, setTitleDraft] = useState(activeDoc.title);

    const lineElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const blocksContainerRef = useRef<HTMLDivElement | null>(null);
    const rawTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const prevDocIdRef = useRef<string>(activeDoc.id);
    const dragDepthRef = useRef<number>(0);

    useEffect(() => {
      if (prevDocIdRef.current !== activeDoc.id) {
        prevDocIdRef.current = activeDoc.id;
        setFocusedLine(null);
        setFocusedRawOffset(null);
        setEditingCodeLine(null);
        setEditingMathLine(null);
        setPendingCaret(null);
        setTitleDraft(activeDoc.title);
      } else {
        setTitleDraft(activeDoc.title);
      }
    }, [activeDoc.id, activeDoc.title]);

    const syncRawTextareaHeight = useCallback(() => {
      const ta = rawTextareaRef.current;
      if (!ta || editorMode !== 'raw') return;
      const scroller = ta.closest('main');
      const prevScrollTop = scroller ? scroller.scrollTop : 0;
      ta.style.height = 'auto';
      ta.style.height = `${ta.scrollHeight}px`;
      if (scroller) {
        scroller.scrollTop = prevScrollTop;
      }
    }, [editorMode]);

    useEffect(() => {
      if (editorMode !== 'raw') return;
      syncRawTextareaHeight();
      window.addEventListener('resize', syncRawTextareaHeight);
      return () => window.removeEventListener('resize', syncRawTextareaHeight);
    }, [activeDoc.content, activeDoc.id, editorMode, syncRawTextareaHeight]);

    const { inlinePlugins, blockPlugins } = useMemo(
      () => compileActivePlugins(plugins),
      [plugins]
    );

    const blocks = useMemo(
      () => parseMarkdownBlocks(activeDoc.content, blockPlugins),
      [activeDoc.content, blockPlugins]
    );

    const wordCount = useMemo(() => countWords(activeDoc.content), [activeDoc.content]);
    const readMinutes = Math.max(1, Math.ceil(wordCount / 220));
    const fontBodyClass = getFontBodyClass(proseFont);
    const syncLabel = getSyncLabel(syncStatus, isCloudSignedIn);

    const registerElement = useCallback((line: number, el: HTMLDivElement | null) => {
      if (el) lineElementsRef.current.set(line, el);
      else lineElementsRef.current.delete(line);
    }, []);

    const focusBlockAt = useCallback((line: number, rawOffset: number) => {
      setFocusedLine(line);
      setFocusedRawOffset(rawOffset);
      setPendingCaret({ line, rawOffset });
    }, []);

    const replaceLines = useCallback(
      (startLine: number, endLine: number, replacementText: string) => {
        const lines = activeDoc.content.split('\n');
        const nextLines = replacementText.split('\n');
        lines.splice(startLine, endLine - startLine + 1, ...nextLines);
        onChangeContent(activeDoc.id, lines.join('\n'));
      },
      [activeDoc.content, activeDoc.id, onChangeContent]
    );

    const handleCommitInlineText = useCallback(
      (block: MarkdownBlock, nextText: string, isFullRawLine = false) => {
        const nextLine = isFullRawLine ? nextText : reconstructRawLine(block, nextText);
        replaceLines(block.startLine, block.endLine, nextLine);
        if (isFullRawLine && block.type === 'paragraph' && nextText !== block.raw) {
          const parsedNext = parseMarkdownBlocks(nextText, blockPlugins)[0];
          const targetRawOffset = parsedNext?.prefix ? parsedNext.prefix.length : nextText.length;
          setPendingCaret({ line: block.startLine, rawOffset: targetRawOffset });
        }
      },
      [blockPlugins, replaceLines]
    );

    const convertLineToMathBlock = useCallback(
      (block: MarkdownBlock) => {
        const lines = activeDoc.content.split('\n');
        const replacement = ['$$', '', '$$'];
        if (block.endLine === lines.length - 1) replacement.push('');
        lines.splice(block.startLine, block.endLine - block.startLine + 1, ...replacement);
        onChangeContent(activeDoc.id, lines.join('\n'));
        setFocusedLine(null);
        setFocusedRawOffset(null);
        setEditingCodeLine(null);
        setEditingMathLine(block.startLine);
      },
      [activeDoc.content, activeDoc.id, onChangeContent]
    );

    const insertEmptyLineAt = useCallback(
      (lineIdx: number) => {
        const lines = activeDoc.content.split('\n');
        const clamped = Math.max(0, Math.min(lineIdx, lines.length));
        lines.splice(clamped, 0, '');
        onChangeContent(activeDoc.id, lines.join('\n'));
        setEditingCodeLine(null);
        setEditingMathLine(null);
        focusBlockAt(clamped, 0);
      },
      [activeDoc.content, activeDoc.id, focusBlockAt, onChangeContent]
    );

    const handleRawKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          (e.key !== '*' &&
            e.key !== '$' &&
            e.key !== '`' &&
            e.key !== '~' &&
            e.key !== '=' &&
            e.key !== 'Backspace')
        ) {
          return;
        }
        const ta = e.currentTarget;
        const val = ta.value;
        const selStart = ta.selectionStart ?? 0;
        const selEnd = ta.selectionEnd ?? 0;

        const lineStart = val.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
        const rawLineEnd = val.indexOf('\n', selEnd);
        const lineEnd = rawLineEnd === -1 ? val.length : rawLineEnd;
        const lineText = val.slice(lineStart, lineEnd);

        const smart = computeSmartAutoClose({
          key: e.key,
          lineText,
          selStart: selStart - lineStart,
          selEnd: selEnd - lineStart,
          isLiveMode: false,
          allowBlockMathPromotion: true,
        });

        if (!smart || smart.kind !== 'edit') return;

        e.preventDefault();
        const nextFull = val.slice(0, lineStart) + smart.nextText + val.slice(lineEnd);
        const nextCaret = lineStart + smart.nextCaret;
        if (nextFull !== val) {
          onChangeContent(activeDoc.id, nextFull);
        }
        requestAnimationFrame(() => {
          const el = rawTextareaRef.current;
          if (!el) return;
          el.focus({ preventScroll: true });
          el.setSelectionRange(nextCaret, nextCaret);
        });
      },
      [activeDoc.id, onChangeContent]
    );

    const toggleCheckbox = useCallback(
      (block: MarkdownBlock) => {
        const lines = activeDoc.content.split('\n');
        const line = lines[block.startLine];
        if (line === undefined) return;
        lines[block.startLine] = line.replace(
          /^(\s*[-*+]\s+\[)([ xX])(\])/,
          (_, pre, state, post) => `${pre}${state.toLowerCase() === 'x' ? ' ' : 'x'}${post}`
        );
        onChangeContent(activeDoc.id, lines.join('\n'));
      },
      [activeDoc.content, activeDoc.id, onChangeContent]
    );

    const handleBlurBlock = useCallback(
      (line: number) => {
        setFocusedLine((curr) => (curr === line ? null : curr));
        setFocusedRawOffset((curr) => (focusedLine === line ? null : curr));
      },
      [focusedLine]
    );

    const handleCaretOffsetChange = useCallback((line: number, rawOffset: number) => {
      setFocusedLine(line);
      setFocusedRawOffset(rawOffset);
    }, []);

    const getCurrentSelectionSnapshot = useCallback(
      (): EditorSelectionSnapshot | null =>
        captureSelectionSnapshot(
          activeDoc.id,
          editorMode,
          blocksContainerRef.current,
          lineElementsRef.current,
          rawTextareaRef.current
        ),
      [activeDoc.id, editorMode]
    );

    const inlineMath = useInlineMathAssistant({
      blocks,
      editorMode,
      focusedLine,
      focusedRawOffset,
      inlinePlugins,
      replaceLines,
      focusBlockAt,
      setFocusedLine,
      setFocusedRawOffset,
      setEditingMathLine,
    });

    const handleConvertMathBlockToInline = useCallback(
      (block: MarkdownBlock) => {
        const flattened = block.content.replace(/\r?\n+/g, ' ').replace(/\$/g, '').trim();
        const inner = flattened.length > 0 ? flattened : ' ';
        replaceLines(block.startLine, block.endLine, `$${inner}$`);
        setEditingMathLine(null);
        setFocusedLine(null);
        setFocusedRawOffset(null);
        inlineMath.openPinnedInlineMath(block.startLine, 0, true);
      },
      [inlineMath, replaceLines]
    );

    const commands = useEditorCommands({
      docId: activeDoc.id,
      docContent: activeDoc.content,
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
      onOpenInlineMath: inlineMath.openPinnedInlineMath,
    });

    const openInsertImageModal = useCallback(() => {
      if (editorMode === 'read') return;
      setInsertImageModalOpen(true);
    }, [editorMode]);

    const handleInsertImageMarkdown = useCallback(
      (alt: string, src: string, syncedToCloud?: boolean) => {
        commands.insertMarkdown(`![${alt}](${src})`);
        if (src.startsWith('./assets/')) {
          onShowToast?.(syncedToCloud ? 'Image saved & synced' : 'Image saved locally');
        } else {
          onShowToast?.('Image inserted');
        }
      },
      [commands, onShowToast]
    );

    const handleImageFiles = useCallback(
      async (files: File[]) => {
        if (editorMode === 'read' || files.length === 0) return;
        const batch = files.slice(0, 5);
        const insertedLines: string[] = [];
        let syncedCount = 0;
        let firstError: string | null = null;

        for (const file of batch) {
          try {
            const saved = await saveNoteImage(file);
            insertedLines.push(`![${saved.altSuggestion}](${saved.markdownUrl})`);
            if (saved.syncedToCloud) syncedCount += 1;
          } catch (err) {
            if (!firstError) {
              firstError = err instanceof Error ? err.message : 'Could not save image.';
            }
          }
        }

        if (insertedLines.length > 0) {
          commands.insertMarkdown(insertedLines.join('\n\n'));
          if (syncedCount === insertedLines.length) {
            onShowToast?.(
              insertedLines.length === 1
                ? 'Image saved & synced'
                : `${insertedLines.length} images saved & synced`
            );
          } else {
            onShowToast?.(
              insertedLines.length === 1
                ? 'Image saved locally'
                : `${insertedLines.length} images saved locally`
            );
          }
        } else if (firstError) {
          onShowToast?.(firstError);
        }
      },
      [commands, editorMode, onShowToast]
    );

    const applyLiveTextPaste = useCallback(
      (
        startLine: number,
        endLine: number,
        beforeRaw: string,
        pastedText: string,
        afterRaw: string
      ) => {
        const combined = `${beforeRaw}${pastedText}${afterRaw}`;
        const lines = activeDoc.content.split('\n');
        const replacementLines = combined.split('\n');
        lines.splice(startLine, endLine - startLine + 1, ...replacementLines);
        const nextDocContent = lines.join('\n');
        onChangeContent(activeDoc.id, nextDocContent);

        const pastedLines = pastedText.split('\n');
        const targetLine = startLine + pastedLines.length - 1;
        const targetRawOffset =
          pastedLines.length === 1
            ? beforeRaw.length + pastedLines[0].length
            : pastedLines[pastedLines.length - 1].length;

        const nextBlocks = parseMarkdownBlocks(nextDocContent, blockPlugins);
        const targetBlock = nextBlocks.find(
          (b) => targetLine >= b.startLine && targetLine <= b.endLine
        );
        const isInlineTarget =
          targetBlock &&
          targetBlock.startLine === targetLine &&
          (targetBlock.type === 'paragraph' ||
            targetBlock.type === 'empty' ||
            targetBlock.type === 'heading' ||
            targetBlock.type === 'bullet' ||
            targetBlock.type === 'ordered' ||
            targetBlock.type === 'task' ||
            targetBlock.type === 'blockquote' ||
            targetBlock.type === 'plugin-block');

        if (isInlineTarget) {
          focusBlockAt(targetLine, targetRawOffset);
        } else {
          setFocusedLine(null);
          setFocusedRawOffset(null);
          setPendingCaret(null);
        }
      },
      [activeDoc.content, activeDoc.id, blockPlugins, focusBlockAt, onChangeContent]
    );

    const handleEditorPaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (editorMode === 'read') return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('[role="dialog"]')) return;

        const dt = e.clipboardData;
        if (!dt) return;

        const targetTag = target?.tagName?.toLowerCase();
        const isNativeFormControl =
          targetTag === 'input' ||
          targetTag === 'textarea' ||
          targetTag === 'select' ||
          targetTag === 'math-field' ||
          Boolean(target?.closest('math-field'));
        const isRawEditorTextarea = editorMode === 'raw' && target === rawTextareaRef.current;

        const imageFiles: File[] = [];
        if (!isNativeFormControl || isRawEditorTextarea) {
          if (dt.items && dt.items.length > 0) {
            for (let i = 0; i < dt.items.length; i += 1) {
              const item = dt.items[i];
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const f = item.getAsFile();
                if (f) imageFiles.push(f);
              }
            }
          } else if (dt.files && dt.files.length > 0) {
            for (let i = 0; i < dt.files.length; i += 1) {
              const f = dt.files[i];
              if (f.type.startsWith('image/')) imageFiles.push(f);
            }
          }

          if (imageFiles.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            void handleImageFiles(imageFiles);
            return;
          }
        }

        // In Live mode, intercept text pastes into Markdown blocks so newlines and block syntax
        // (headings, lists, code fences, tables, math blocks, paragraphs) are preserved instead of
        // being flattened onto a single contentEditable line.
        if (editorMode !== 'live' || isNativeFormControl) return;

        const rawPlain = dt.getData('text/plain');
        if (!rawPlain) return;
        const normalized = rawPlain.replace(/\r\n?/g, '\n');
        const firstPastedLine = normalized.split('\n')[0] || '';
        const startsWithBlockSyntax =
          /^(?:\s*[-*+]\s|\s*\d+\.\s|#{1,6}\s|>\s|```|\$\$|---\s*$|\*\*\*\s*$|___\s*$|\|.+|!\[[^\]]*\]\([^)]+\)\s*$)/.test(
            firstPastedLine
          );

        const container = blocksContainerRef.current;
        const sel = window.getSelection();

        // Case 1: Pasting inside a focused RichInlineLine
        if (focusedLine !== null) {
          const activeBlock = blocks.find((b) => b.startLine === focusedLine);
          const lineEl = lineElementsRef.current.get(focusedLine);
          if (activeBlock && lineEl && (!target || lineEl.contains(target))) {
            e.preventDefault();
            e.stopPropagation();

            const curText = serializeInlineDomToMarkdown(lineEl);
            const hasPrefixInDom = lineEl.querySelector('[data-block-prefix]') !== null;

            let selStart = curText.length;
            let selEnd = curText.length;
            if (sel && sel.rangeCount > 0) {
              const range = sel.getRangeAt(0);
              if (lineEl.contains(range.startContainer) && lineEl.contains(range.endContainer)) {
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
                selStart = Math.min(sOff, eOff);
                selEnd = Math.max(sOff, eOff);
              }
            }

            const beforeDom = curText.slice(0, selStart);
            const afterDom = curText.slice(selEnd);
            const dropEmptyBlockPrefix =
              !hasPrefixInDom &&
              Boolean(activeBlock.prefix) &&
              beforeDom === '' &&
              afterDom === '' &&
              startsWithBlockSyntax;

            const beforeRaw = hasPrefixInDom
              ? beforeDom
              : dropEmptyBlockPrefix
                ? ''
                : reconstructRawLine(activeBlock, beforeDom);
            const afterRaw = afterDom;

            applyLiveTextPaste(
              activeBlock.startLine,
              activeBlock.endLine,
              beforeRaw,
              normalized,
              afterRaw
            );
            return;
          }
        }

        // Case 2: Pasting over a cross-block selection (e.g. Ctrl/Cmd+A or drag selection)
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed && container) {
          const range = sel.getRangeAt(0);
          if (
            container.contains(range.startContainer) ||
            container.contains(range.endContainer)
          ) {
            e.preventDefault();
            e.stopPropagation();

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

            const startBlock = startWrap
              ? blocks.find((b) => b.startLine === Number(startWrap.getAttribute('data-block-start')))
              : undefined;
            const endBlock = endWrap
              ? blocks.find((b) => b.endLine === Number(endWrap.getAttribute('data-block-end')))
              : undefined;

            sel.removeAllRanges();

            if (!startBlock || !endBlock) {
              const lines = activeDoc.content.split('\n');
              applyLiveTextPaste(0, Math.max(0, lines.length - 1), '', normalized, '');
              return;
            }

            const startInlineEl = lineElementsRef.current.get(startBlock.startLine);
            const endInlineEl = lineElementsRef.current.get(endBlock.startLine);

            let beforeRaw = '';
            if (startInlineEl && startInlineEl.contains(range.startContainer)) {
              const { mdOffset } = getMarkdownOffsetAtPoint(
                startInlineEl,
                range.startContainer,
                range.startOffset
              );
              const beforeText = startBlock.content.slice(0, mdOffset);
              const keepPrefix =
                beforeText.length > 0 ||
                (startBlock.startLine === endBlock.startLine && !startsWithBlockSyntax);
              beforeRaw = keepPrefix ? reconstructRawLine(startBlock, beforeText) : '';
            }

            let afterRaw = '';
            if (endInlineEl && endInlineEl.contains(range.endContainer)) {
              const { mdOffset } = getMarkdownOffsetAtPoint(
                endInlineEl,
                range.endContainer,
                range.endOffset
              );
              afterRaw = endBlock.content.slice(mdOffset);
            }

            applyLiveTextPaste(
              startBlock.startLine,
              endBlock.endLine,
              beforeRaw,
              normalized,
              afterRaw
            );
            return;
          }
        }

        // Case 3: Paste triggered on the editor canvas with no focused line
        if (container && target && container.contains(target)) {
          e.preventDefault();
          e.stopPropagation();
          commands.insertMarkdown(normalized);
        }
      },
      [
        activeDoc.content,
        applyLiveTextPaste,
        blocks,
        commands,
        editorMode,
        focusedLine,
        handleImageFiles,
      ]
    );

    const handleEditorDragEnter = useCallback(
      (e: React.DragEvent<HTMLDivElement>) => {
        if (editorMode === 'read') return;
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragOverImage(true);
      },
      [editorMode]
    );

    const handleEditorDragOver = useCallback(
      (e: React.DragEvent<HTMLDivElement>) => {
        if (editorMode === 'read') return;
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      },
      [editorMode]
    );

    const handleEditorDragLeave = useCallback(() => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragOverImage(false);
      }
    }, []);

    const handleEditorDrop = useCallback(
      (e: React.DragEvent<HTMLDivElement>) => {
        dragDepthRef.current = 0;
        setIsDragOverImage(false);
        if (editorMode === 'read') return;
        const imageFiles = Array.from(e.dataTransfer.files || []).filter((f) =>
          f.type.startsWith('image/')
        );
        if (imageFiles.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          void handleImageFiles(imageFiles);
        }
      },
      [editorMode, handleImageFiles]
    );

    useImperativeHandle(
      ref,
      () => ({
        focusEnd: commands.focusEnd,
        selectAll: commands.selectAll,
        getSelectionSnapshot: getCurrentSelectionSnapshot,
        insertMarkdown: commands.insertMarkdown,
        replaceSelection: commands.replaceSelection,
        insertTable: commands.insertTable,
        insertMathBlock: commands.insertMathBlock,
        insertSmartMath: commands.insertSmartMath,
        insertImage: openInsertImageModal,
        insertProperties: commands.insertProperties,
        insertSnippet: commands.insertSnippet,
      }),
      [commands, getCurrentSelectionSnapshot, openInsertImageModal]
    );

    const {
      handleKeyDownBlock,
      handleContainerPointerDown,
      handleContainerPointerMove,
      handleContainerKeyDown,
    } = useLiveBlockInteraction({
      docId: activeDoc.id,
      docContent: activeDoc.content,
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
      selectAll: commands.selectAll,
    });

    const openBlockContextMenu = useCallback(
      (
        targetEl: HTMLElement | null,
        block: MarkdownBlock,
        position: { x: number; y: number }
      ) => {
        setEditorContextMenu(
          buildBlockContextMenuState(
            targetEl,
            block,
            position,
            blocksContainerRef.current,
            lineElementsRef.current
          )
        );
      },
      []
    );

    const hrLongPress = useLongPressContextMenu<MarkdownBlock>({
      onLongPress: (block, position, target) => {
        openBlockContextMenu(target, block, position);
      },
    });

    const canvasLongPress = useLongPressContextMenu<null>({
      onLongPress: (_payload, position) => {
        setEditorContextMenu({ kind: 'canvas', position });
      },
    });

    const editorContextMenuItems = useEditorContextMenu({
      docId: activeDoc.id,
      docContent: activeDoc.content,
      blocks,
      editorMode,
      editorContextMenu,
      onChangeContent,
      replaceLines,
      focusBlockAt,
      handleCommitInlineText,
      duplicateBlock: commands.duplicateBlock,
      deleteBlock: commands.deleteBlock,
      moveBlock: commands.moveBlock,
      insertCodeBlockAtEnd: commands.insertCodeBlockAtEnd,
      insertTableAtEnd: commands.insertTableAtEnd,
      insertMathAtEnd: commands.insertMathAtEnd,
      insertDividerAtEnd: commands.insertDividerAtEnd,
      onOpenInsertImage: openInsertImageModal,
      onWikiLinkClick,
      onShowToast,
      onAskAiSelection,
    });

    const blockRendererCtx: BlockRendererContext = {
      docId: activeDoc.id,
      docContent: activeDoc.content,
      editorMode,
      isCloudSignedIn,
      fontBodyClass,
      inlinePlugins,
      focusedLine,
      focusedRawOffset,
      pendingCaret,
      editingCodeLine,
      editingMathLine,
      setFocusedLine,
      setPendingCaret,
      setEditingCodeLine,
      setEditingMathLine,
      onChangeContent,
      replaceLines,
      focusBlockAt,
      handleBlurBlock,
      handleCaretOffsetChange,
      handleCommitInlineText,
      convertLineToMathBlock,
      onOpenInlineMath: inlineMath.openPinnedInlineMath,
      onConvertMathBlockToInline: handleConvertMathBlockToInline,
      handleKeyDownBlock,
      toggleCheckbox,
      duplicateBlock: commands.duplicateBlock,
      deleteBlock: commands.deleteBlock,
      selectAll: commands.selectAll,
      openBlockContextMenu,
      hrLongPress,
      onWikiLinkClick,
      onShowToast,
      registerElement,
    };

    return (
      <div
        onPaste={handleEditorPaste}
        onDragEnter={handleEditorDragEnter}
        onDragOver={handleEditorDragOver}
        onDragLeave={handleEditorDragLeave}
        onDrop={handleEditorDrop}
        className={`relative w-full max-w-[740px] mx-auto px-5 sm:px-8 pt-6 sm:pt-10 ${
          editorMode === 'raw' ? 'flex-1 shrink-0 flex flex-col pb-4' : 'shrink-0 pb-28'
        } ${fontBodyClass}`}
      >
        {isDragOverImage && (
          <div className="pointer-events-none fixed inset-4 z-40 rounded-2xl border-2 border-dashed border-[var(--folio-accent)] bg-[var(--folio-accent-soft)]/80 backdrop-blur-[1px] flex items-center justify-center">
            <div className="px-4 py-2 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] shadow-md text-xs font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
              Drop image to insert into note
            </div>
          </div>
        )}
        <DocumentHeader
          titleDraft={titleDraft}
          activeTitle={activeDoc.title}
          editorMode={editorMode}
          showNoteMeta={showNoteMeta}
          showShareButton={showShareButton}
          onOpenShare={onOpenShare}
          wordCount={wordCount}
          readMinutes={readMinutes}
          syncLabel={syncLabel}
          onChangeTitleDraft={setTitleDraft}
          onCommitTitle={() => {
            if (titleDraft.trim() && titleDraft.trim() !== activeDoc.title) {
              onRenameTitle(activeDoc.id, titleDraft);
            } else {
              setTitleDraft(activeDoc.title);
            }
          }}
          onToggleNoteMeta={onToggleNoteMeta}
        />

        {editorMode === 'raw' ? (
          <textarea
            ref={rawTextareaRef}
            value={activeDoc.content}
            onChange={(e) => onChangeContent(activeDoc.id, e.target.value)}
            onKeyDown={handleRawKeyDown}
            placeholder="Write markdown..."
            aria-label="Raw markdown source editor"
            className="flex-1 shrink-0 w-full min-h-[240px] pb-24 overflow-hidden bg-transparent font-mono text-sm leading-[1.7] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] resize-none focus:outline-none"
          />
        ) : (
          <div
            ref={blocksContainerRef}
            tabIndex={-1}
            onPointerDown={handleContainerPointerDown}
            onPointerMove={handleContainerPointerMove}
            onKeyDown={handleContainerKeyDown}
            className="space-y-0.5 outline-none"
          >
            {editorMode === 'live' &&
              blocks[0] &&
              (blocks[0].type === 'table' ||
                blocks[0].type === 'math-block' ||
                blocks[0].type === 'code' ||
                blocks[0].type === 'image' ||
                blocks[0].type === 'hr') && (
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    insertEmptyLineAt(0);
                  }}
                  title="Click to insert line above"
                  className="group h-3.5 -mt-1 flex items-center cursor-text select-none"
                >
                  <span className="h-[1.5px] w-full rounded-full bg-[var(--folio-accent)]/45 opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              )}
            {blocks.map((block, idx) => {
              const isStructured =
                block.type === 'table' ||
                block.type === 'math-block' ||
                block.type === 'code' ||
                block.type === 'image' ||
                block.type === 'frontmatter' ||
                block.type === 'hr';
              const nextBlock = blocks[idx + 1];
              const showAfterGap =
                editorMode === 'live' &&
                isStructured &&
                (!nextBlock || nextBlock.type !== 'empty');

              return (
                <React.Fragment key={block.id}>
                  {renderEditorBlock(block, idx, blockRendererCtx)}
                  {showAfterGap && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        insertEmptyLineAt(block.endLine + 1);
                      }}
                      title="Click to write a line below"
                      className="group h-3.5 -my-0.5 flex items-center cursor-text select-none"
                    >
                      <span className="h-[1.5px] w-full rounded-full bg-[var(--folio-accent)]/45 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
            {editorMode === 'live' && (
              <div
                onClick={() => {
                  if (canvasLongPress.suppressNextClickRef.current) return;
                  commands.focusEnd();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditorContextMenu({
                    kind: 'canvas',
                    position: { x: e.clientX, y: e.clientY },
                  });
                }}
                onTouchStart={(e) => canvasLongPress.onTouchStart(e, null)}
                onTouchMove={canvasLongPress.onTouchMove}
                onTouchEnd={canvasLongPress.onTouchEnd}
                onTouchCancel={canvasLongPress.onTouchCancel}
                className="min-h-[32vh] cursor-text pt-4 text-sm text-transparent select-none"
                aria-label="Continue writing"
              >
                Continue writing
              </div>
            )}
          </div>
        )}

        {inlineMath.isVisible && inlineMath.activeInlineMath && inlineMath.inlineMathPreview && (
          <InlineMathAssistantBar
            activeInlineMath={inlineMath.activeInlineMath}
            renderedHtml={inlineMath.inlineMathPreview.rendered.html}
            hints={inlineMath.inlineMathPreview.hints}
            isPinned={inlineMath.isPinned}
            autoFocusVisual={inlineMath.autoFocusVisual}
            showPicker={inlineMath.showInlineMathPicker}
            onTogglePicker={inlineMath.togglePicker}
            onPinSession={inlineMath.pinActiveInlineMath}
            onDone={inlineMath.doneEditing}
            onDismissOutside={inlineMath.dismissOutside}
            onUpdateLatex={inlineMath.updateInlineMathLatex}
            onConvertToBlock={inlineMath.convertToMathBlock}
          />
        )}

        <ContextMenu
          isOpen={Boolean(editorContextMenu)}
          position={editorContextMenu?.position}
          items={editorContextMenuItems}
          onClose={() => setEditorContextMenu(null)}
          ariaLabel={
            editorContextMenu?.kind === 'canvas' ? 'Insert block options' : 'Block options'
          }
        />

        <InsertImageModal
          isOpen={insertImageModalOpen}
          onClose={() => setInsertImageModalOpen(false)}
          onInsertImage={handleInsertImageMarkdown}
        />
      </div>
    );
  }
);

LiveMarkdownEditor.displayName = 'LiveMarkdownEditor';
