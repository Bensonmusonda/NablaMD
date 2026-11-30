import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bold,
  CheckSquare,
  ClipboardPaste,
  Code,
  Code2,
  Copy,
  ExternalLink,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Layers,
  Lightbulb,
  Link2Off,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Plus,
  Quote,
  Scissors,
  Sigma,
  SlidersHorizontal,
  Table2,
  Trash2,
  Type,
} from 'lucide-react';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { sanitizeHref } from '../../lib/pluginEngine';
import { EditorMode } from '../../types/folio';
import { AiAssistantIcon } from '../AiAssistantIcon';
import { ContextMenuItem } from '../ContextMenu';
import {
  EditorContextMenuState,
  EditorSelectionSnapshot,
  LiveCutRange,
  LivePasteTarget,
} from './types';

interface UseEditorContextMenuOptions {
  docId: string;
  docContent: string;
  blocks: MarkdownBlock[];
  editorMode: EditorMode;
  editorContextMenu: EditorContextMenuState | null;
  onChangeContent: (docId: string, content: string) => void;
  replaceLines: (startLine: number, endLine: number, replacementText: string) => void;
  focusBlockAt: (line: number, rawOffset: number) => void;
  handleCommitInlineText: (block: MarkdownBlock, nextText: string, isFullRawLine?: boolean) => void;
  duplicateBlock: (block: MarkdownBlock) => void;
  deleteBlock: (block: MarkdownBlock) => void;
  moveBlock: (blockIdx: number, delta: -1 | 1) => void;
  insertCodeBlockAtEnd: () => void;
  insertTableAtEnd: () => void;
  insertMathAtEnd: () => void;
  insertDividerAtEnd: () => void;
  onOpenInsertImage: () => void;
  onCutSelection?: (markdown: string, cutRange: LiveCutRange) => void;
  onPasteFromContextMenu?: (target: LivePasteTarget) => void;
  onWikiLinkClick: (target: string) => void;
  onShowToast?: (msg: string) => void;
  onAskAiSelection?: (snapshot: EditorSelectionSnapshot) => void;
}

export function useEditorContextMenu({
  docId,
  docContent,
  blocks,
  editorMode,
  editorContextMenu,
  onChangeContent,
  replaceLines,
  focusBlockAt,
  handleCommitInlineText,
  duplicateBlock,
  deleteBlock,
  moveBlock,
  insertCodeBlockAtEnd,
  insertTableAtEnd,
  insertMathAtEnd,
  insertDividerAtEnd,
  onOpenInsertImage,
  onCutSelection,
  onPasteFromContextMenu,
  onWikiLinkClick,
  onShowToast,
  onAskAiSelection,
}: UseEditorContextMenuOptions): ContextMenuItem[] {
  return useMemo(() => {
    if (!editorContextMenu) return [];

    if (editorContextMenu.kind === 'canvas') {
      if (editorMode !== 'live') return [];
      const items: ContextMenuItem[] = [];

      if (editorContextMenu.selectedText) {
        if (editorContextMenu.cutRange && onCutSelection) {
          const cutText = editorContextMenu.selectedText;
          const cutRange = editorContextMenu.cutRange;
          items.push({
            id: 'canvas-cut',
            label: 'Cut Selection',
            icon: <Scissors className="w-3.5 h-3.5" />,
            onSelect: () => onCutSelection(cutText, cutRange),
          });
        }
        items.push({
          id: 'canvas-copy',
          label: 'Copy Selection',
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => {
            void navigator.clipboard?.writeText(editorContextMenu.selectedText || '');
            onShowToast?.('Selection copied');
          },
        });
      }

      if (onPasteFromContextMenu) {
        const target = editorContextMenu.pasteTarget ?? { kind: 'canvas-end' };
        items.push({
          id: 'canvas-paste',
          label: 'Paste',
          icon: <ClipboardPaste className="w-3.5 h-3.5" />,
          onSelect: () => onPasteFromContextMenu(target),
        });
      }

      items.push(
        {
          id: 'canvas-image',
          label: 'Insert Image',
          icon: <ImagePlus className="w-3.5 h-3.5" />,
          separatorBefore: items.length > 0,
          onSelect: onOpenInsertImage,
        },
        {
          id: 'canvas-table',
          label: 'Insert Table',
          icon: <Table2 className="w-3.5 h-3.5" />,
          onSelect: insertTableAtEnd,
        },
        {
          id: 'canvas-math',
          label: 'Insert Math Block',
          icon: <Sigma className="w-3.5 h-3.5" />,
          onSelect: insertMathAtEnd,
        },
        {
          id: 'canvas-code',
          label: 'Insert Code Block',
          icon: <Code2 className="w-3.5 h-3.5" />,
          onSelect: insertCodeBlockAtEnd,
        },
        {
          id: 'canvas-divider',
          label: 'Insert Divider',
          icon: <Minus className="w-3.5 h-3.5" />,
          onSelect: insertDividerAtEnd,
        }
      );
      if (blocks[0]?.type !== 'frontmatter') {
        items.push({
          id: 'canvas-properties',
          label: 'Add Properties',
          icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: () => {
            const next = docContent.trim() === '' ? '---\n---\n' : `---\n---\n${docContent}`;
            onChangeContent(docId, next);
          },
        });
      }
      return items;
    }

    const blockIdx = blocks.findIndex((b) => b.startLine === editorContextMenu.blockStartLine);
    const block = blockIdx >= 0 ? blocks[blockIdx] : undefined;
    if (!block) return [];

    const items: ContextMenuItem[] = [];
    const isLive = editorMode === 'live';

    // Link / Wiki-link actions when right-clicking a link chip
    if (editorContextMenu.linkTarget) {
      const lt = editorContextMenu.linkTarget;
      if (lt.kind === 'wikilink') {
        items.push(
          {
            id: 'link-open-wiki',
            label: `Open "${lt.target}"`,
            icon: <ExternalLink className="w-3.5 h-3.5" />,
            onSelect: () => onWikiLinkClick(lt.target),
          },
          {
            id: 'link-copy-wiki',
            label: 'Copy Wiki-Link',
            icon: <Copy className="w-3.5 h-3.5" />,
            onSelect: () => {
              void navigator.clipboard?.writeText(`[[${lt.target}]]`);
              onShowToast?.('Wiki-link copied');
            },
          }
        );
        if (isLive) {
          items.push({
            id: 'link-unlink-wiki',
            label: 'Unlink to Plain Text',
            icon: <Link2Off className="w-3.5 h-3.5" />,
            onSelect: () => {
              const escaped = lt.target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const re = new RegExp(`\\[\\[${escaped}(?:\\|([^\\]]+))?\\]\\]`);
              const nextContent = block.content.replace(re, (_, alias) =>
                alias ? alias.trim() : lt.target
              );
              if (nextContent !== block.content) {
                handleCommitInlineText(block, nextContent, false);
              }
            },
          });
        }
      } else {
        items.push(
          {
            id: 'link-open-url',
            label: 'Open Link',
            icon: <ExternalLink className="w-3.5 h-3.5" />,
            onSelect: () => {
              const safeUrl = sanitizeHref(lt.href);
              if (safeUrl) {
                window.open(safeUrl, '_blank', 'noopener,noreferrer');
              }
            },
          },
          {
            id: 'link-copy-url',
            label: 'Copy URL',
            icon: <Copy className="w-3.5 h-3.5" />,
            onSelect: () => {
              void navigator.clipboard?.writeText(lt.href);
              onShowToast?.('URL copied');
            },
          }
        );
        if (isLive) {
          items.push({
            id: 'link-unlink-url',
            label: 'Unlink to Plain Text',
            icon: <Link2Off className="w-3.5 h-3.5" />,
            onSelect: () => {
              const escapedHref = lt.href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const mdLinkRe = new RegExp(`\\[([^\\]]+)\\]\\(${escapedHref}\\)`);
              const nextContent = mdLinkRe.test(block.content)
                ? block.content.replace(mdLinkRe, '$1')
                : block.content.replace(lt.href, lt.label);
              if (nextContent !== block.content) {
                handleCommitInlineText(block, nextContent, false);
              }
            },
          });
        }
      }
    }

    // Selection actions (Ask Assistant + copy + inline formatting when single-line live selection)
    if (editorContextMenu.selectedText) {
      if (onAskAiSelection) {
        items.push({
          id: 'sel-ask-ai',
          label: 'Ask Assistant',
          icon: <AiAssistantIcon className="w-3.5 h-3.5" />,
          separatorBefore: items.length > 0,
          onSelect: () => {
            const singleSel = editorContextMenu.singleLineSelection;
            onAskAiSelection({
              docId,
              text: editorContextMenu.selectedText || '',
              mode: editorMode,
              liveLine: singleSel
                ? {
                    startLine: block.startLine,
                    startMdOffset: singleSel.startMdOffset,
                    endMdOffset: singleSel.endMdOffset,
                    hasDomPrefix: singleSel.hasDomPrefix,
                    fullLineDomMd: singleSel.fullLineDomMd,
                  }
                : undefined,
            });
          },
        });
      }

      if (isLive && editorContextMenu.cutRange && onCutSelection) {
        const cutText = editorContextMenu.selectedText;
        const cutRange = editorContextMenu.cutRange;
        items.push({
          id: 'sel-cut',
          label: 'Cut Selection',
          icon: <Scissors className="w-3.5 h-3.5" />,
          separatorBefore: !onAskAiSelection && items.length > 0,
          onSelect: () => onCutSelection(cutText, cutRange),
        });
      }

      items.push({
        id: 'sel-copy',
        label: 'Copy Selection',
        icon: <Copy className="w-3.5 h-3.5" />,
        separatorBefore:
          !onAskAiSelection &&
          !(isLive && editorContextMenu.cutRange && onCutSelection) &&
          items.length > 0,
        onSelect: () => {
          void navigator.clipboard?.writeText(editorContextMenu.selectedText || '');
          onShowToast?.('Selection copied');
        },
      });

      if (isLive && editorContextMenu.pasteTarget && onPasteFromContextMenu) {
        const target = editorContextMenu.pasteTarget;
        items.push({
          id: 'sel-paste',
          label: 'Paste',
          icon: <ClipboardPaste className="w-3.5 h-3.5" />,
          onSelect: () => onPasteFromContextMenu(target),
        });
      }

      const singleSel = editorContextMenu.singleLineSelection;
      if (isLive && singleSel) {
        const wrapSelection = (prefix: string, suffix: string) => {
          const inner = singleSel.fullLineDomMd.slice(
            singleSel.startMdOffset,
            singleSel.endMdOffset
          );
          const nextDomMd =
            singleSel.fullLineDomMd.slice(0, singleSel.startMdOffset) +
            prefix +
            inner +
            suffix +
            singleSel.fullLineDomMd.slice(singleSel.endMdOffset);
          handleCommitInlineText(block, nextDomMd, singleSel.hasDomPrefix);
          window.getSelection()?.removeAllRanges();
        };

        items.push({
          id: 'sel-format-submenu',
          label: 'Format Selection',
          icon: <Type className="w-3.5 h-3.5" />,
          children: [
            {
              id: 'fmt-bold',
              label: 'Bold',
              icon: <Bold className="w-3.5 h-3.5" />,
              onSelect: () => wrapSelection('**', '**'),
            },
            {
              id: 'fmt-italic',
              label: 'Italic',
              icon: <Italic className="w-3.5 h-3.5" />,
              onSelect: () => wrapSelection('*', '*'),
            },
            {
              id: 'fmt-highlight',
              label: 'Highlight',
              icon: <Highlighter className="w-3.5 h-3.5" />,
              onSelect: () => wrapSelection('==', '=='),
            },
            {
              id: 'fmt-code',
              label: 'Inline Code',
              icon: <Code className="w-3.5 h-3.5" />,
              onSelect: () => wrapSelection('`', '`'),
            },
            {
              id: 'fmt-math',
              label: 'Inline Math',
              icon: <Sigma className="w-3.5 h-3.5" />,
              onSelect: () => wrapSelection('$', '$'),
            },
            {
              id: 'fmt-wikilink',
              label: 'Turn into Wiki-Link',
              icon: <ExternalLink className="w-3.5 h-3.5" />,
              onSelect: () => wrapSelection('[[', ']]'),
            },
          ],
        });
      }
    } else if (isLive && editorContextMenu.pasteTarget && onPasteFromContextMenu) {
      const target = editorContextMenu.pasteTarget;
      items.push({
        id: 'block-paste',
        label: 'Paste',
        icon: <ClipboardPaste className="w-3.5 h-3.5" />,
        separatorBefore: items.length > 0,
        onSelect: () => onPasteFromContextMenu(target),
      });
    }

    if (block.type === 'hr') {
      if (isLive) {
        items.push(
          {
            id: 'hr-insert-above',
            label: 'Insert Line Above',
            icon: <Plus className="w-3.5 h-3.5" />,
            separatorBefore: items.length > 0,
            onSelect: () => {
              const lines = docContent.split('\n');
              lines.splice(block.startLine, 0, '');
              onChangeContent(docId, lines.join('\n'));
              focusBlockAt(block.startLine, 0);
            },
          },
          {
            id: 'hr-insert-below',
            label: 'Insert Line Below',
            icon: <Plus className="w-3.5 h-3.5" />,
            onSelect: () => {
              const lines = docContent.split('\n');
              lines.splice(block.endLine + 1, 0, '');
              onChangeContent(docId, lines.join('\n'));
              focusBlockAt(block.endLine + 1, 0);
            },
          },
          {
            id: 'hr-duplicate',
            label: 'Duplicate Divider',
            icon: <Layers className="w-3.5 h-3.5" />,
            separatorBefore: true,
            onSelect: () => duplicateBlock(block),
          },
          {
            id: 'hr-delete',
            label: 'Delete Divider',
            icon: <Trash2 className="w-3.5 h-3.5" />,
            destructive: true,
            separatorBefore: true,
            onSelect: () => deleteBlock(block),
          }
        );
      }
      return items;
    }

    // Turn Into submenu for editable text-based blocks
    const isConvertible =
      block.type === 'paragraph' ||
      block.type === 'empty' ||
      block.type === 'heading' ||
      block.type === 'task' ||
      block.type === 'bullet' ||
      block.type === 'ordered' ||
      block.type === 'blockquote' ||
      block.type === 'plugin-block';

    if (isLive && isConvertible) {
      const convertTo = (prefix: string) => {
        const nextRaw = `${prefix}${block.content}`;
        replaceLines(block.startLine, block.endLine, nextRaw);
        focusBlockAt(block.startLine, prefix.length + block.content.length);
      };

      items.push({
        id: 'block-turn-into',
        label: 'Turn into',
        icon: <Pilcrow className="w-3.5 h-3.5" />,
        separatorBefore: items.length > 0,
        children: [
          {
            id: 'turn-paragraph',
            label: 'Body Text',
            icon: <Pilcrow className="w-3.5 h-3.5" />,
            active: block.type === 'paragraph' || block.type === 'empty',
            onSelect: () => convertTo(''),
          },
          {
            id: 'turn-h1',
            label: 'Heading 1',
            icon: <Heading1 className="w-3.5 h-3.5" />,
            active: block.type === 'heading' && block.level === 1,
            onSelect: () => convertTo('# '),
          },
          {
            id: 'turn-h2',
            label: 'Heading 2',
            icon: <Heading2 className="w-3.5 h-3.5" />,
            active: block.type === 'heading' && block.level === 2,
            onSelect: () => convertTo('## '),
          },
          {
            id: 'turn-h3',
            label: 'Heading 3',
            icon: <Heading3 className="w-3.5 h-3.5" />,
            active: block.type === 'heading' && block.level === 3,
            onSelect: () => convertTo('### '),
          },
          {
            id: 'turn-task',
            label: 'Task Checkbox',
            icon: <CheckSquare className="w-3.5 h-3.5" />,
            active: block.type === 'task',
            separatorBefore: true,
            onSelect: () => convertTo('- [ ] '),
          },
          {
            id: 'turn-bullet',
            label: 'Bullet List',
            icon: <List className="w-3.5 h-3.5" />,
            active: block.type === 'bullet',
            onSelect: () => convertTo('- '),
          },
          {
            id: 'turn-ordered',
            label: 'Numbered List',
            icon: <ListOrdered className="w-3.5 h-3.5" />,
            active: block.type === 'ordered',
            onSelect: () => convertTo('1. '),
          },
          {
            id: 'turn-quote',
            label: 'Blockquote',
            icon: <Quote className="w-3.5 h-3.5" />,
            active: block.type === 'blockquote',
            separatorBefore: true,
            onSelect: () => convertTo('> '),
          },
          {
            id: 'turn-callout-note',
            label: 'Note Callout',
            icon: <Lightbulb className="w-3.5 h-3.5" />,
            onSelect: () => convertTo('> [!NOTE] '),
          },
          {
            id: 'turn-callout-tip',
            label: 'Tip Callout',
            icon: <Lightbulb className="w-3.5 h-3.5" />,
            onSelect: () => convertTo('> [!TIP] '),
          },
          {
            id: 'turn-callout-warn',
            label: 'Warning Callout',
            icon: <AlertCircle className="w-3.5 h-3.5" />,
            onSelect: () => convertTo('> [!WARN] '),
          },
          {
            id: 'turn-callout-idea',
            label: 'Idea Callout',
            icon: <Lightbulb className="w-3.5 h-3.5" />,
            onSelect: () => convertTo('> [!IDEA] '),
          },
        ],
      });
    }

    items.push({
      id: 'block-copy-md',
      label: 'Copy Block Markdown',
      icon: <Copy className="w-3.5 h-3.5" />,
      separatorBefore: items.length > 0 && !(isLive && isConvertible),
      onSelect: () => {
        void navigator.clipboard?.writeText(block.raw);
        onShowToast?.('Block copied');
      },
    });

    if (isLive) {
      const prevIsFrontmatter = blockIdx > 0 && blocks[blockIdx - 1]?.type === 'frontmatter';
      items.push(
        {
          id: 'block-move-up',
          label: 'Move Up',
          icon: <ArrowUp className="w-3.5 h-3.5" />,
          separatorBefore: true,
          disabled: blockIdx <= 0 || prevIsFrontmatter,
          onSelect: () => moveBlock(blockIdx, -1),
        },
        {
          id: 'block-move-down',
          label: 'Move Down',
          icon: <ArrowDown className="w-3.5 h-3.5" />,
          disabled: blockIdx >= blocks.length - 1,
          onSelect: () => moveBlock(blockIdx, 1),
        },
        {
          id: 'block-duplicate',
          label: 'Duplicate Block',
          icon: <Layers className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: () => duplicateBlock(block),
        },
        {
          id: 'block-delete',
          label: 'Delete Block',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: () => deleteBlock(block),
        }
      );
    }

    return items;
  }, [
    blocks,
    deleteBlock,
    docContent,
    docId,
    duplicateBlock,
    editorContextMenu,
    editorMode,
    focusBlockAt,
    handleCommitInlineText,
    insertCodeBlockAtEnd,
    insertDividerAtEnd,
    insertMathAtEnd,
    insertTableAtEnd,
    moveBlock,
    onAskAiSelection,
    onChangeContent,
    onCutSelection,
    onOpenInsertImage,
    onPasteFromContextMenu,
    onShowToast,
    onWikiLinkClick,
    replaceLines,
  ]);
}
