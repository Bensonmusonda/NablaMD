import React from 'react';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { compileActivePlugins } from '../../lib/pluginEngine';
import {
  EditorMode,
  MarkdownDocument,
  ProseFont,
  SyncStatus,
  SyntaxPlugin,
} from '../../types/folio';

export type CompiledInlinePlugins = ReturnType<typeof compileActivePlugins>['inlinePlugins'];

export interface EditorSelectionSnapshot {
  docId: string;
  text: string;
  mode: EditorMode;
  rawRange?: { start: number; end: number };
  liveLine?: {
    startLine: number;
    startMdOffset: number;
    endMdOffset: number;
    hasDomPrefix: boolean;
    fullLineDomMd: string;
  };
}

export interface LiveMarkdownEditorHandle {
  insertSnippet: (prefix: string, suffix?: string, placeholder?: string) => void;
  insertMarkdown: (markdown: string) => void;
  replaceSelection: (replacement: string, snapshot?: EditorSelectionSnapshot | null) => boolean;
  getSelectionSnapshot: () => EditorSelectionSnapshot | null;
  insertTable: () => void;
  insertMathBlock: () => void;
  insertSmartMath: () => void;
  insertImage: () => void;
  insertProperties: () => void;
  focusEnd: () => void;
  selectAll: () => void;
}

export interface LiveMarkdownEditorProps {
  document: MarkdownDocument;
  plugins: SyntaxPlugin[];
  proseFont: ProseFont;
  editorMode: EditorMode;
  syncStatus: SyncStatus;
  isCloudSignedIn: boolean;
  showNoteMeta: boolean;
  showShareButton?: boolean;
  onOpenShare?: () => void;
  onToggleNoteMeta: () => void;
  onChangeContent: (docId: string, content: string) => void;
  onRenameTitle: (docId: string, title: string) => void;
  onWikiLinkClick: (target: string) => void;
  availableTags?: string[];
  onTagClick?: (tag: string) => void;
  onShowToast?: (msg: string) => void;
  onAskAiSelection?: (snapshot: EditorSelectionSnapshot) => void;
}

export interface SingleLineSelectionInfo {
  fullLineDomMd: string;
  hasDomPrefix: boolean;
  startMdOffset: number;
  endMdOffset: number;
  text: string;
}

export interface LiveCutRange {
  startLine: number;
  endLine: number;
  beforeRaw: string;
  afterRaw: string;
}

export type LivePasteTarget =
  | {
      kind: 'range';
      startLine: number;
      endLine: number;
      beforeRaw: string;
      afterRaw: string;
      canDropEmptyPrefix: boolean;
      fallbackFocusLine: number;
      fallbackFocusOffset: number;
    }
  | {
      kind: 'after-block';
      line: number;
    }
  | {
      kind: 'canvas-end';
    };

export type ContextMenuLinkTarget =
  | { kind: 'wikilink'; target: string }
  | { kind: 'url'; href: string; label: string };

export type EditorContextMenuState =
  | {
      kind: 'canvas';
      position: { x: number; y: number };
      selectedText?: string;
      pasteTarget?: LivePasteTarget;
      cutRange?: LiveCutRange | null;
    }
  | {
      kind: 'block';
      blockStartLine: number;
      position: { x: number; y: number };
      selectedText?: string;
      singleLineSelection?: SingleLineSelectionInfo | null;
      linkTarget?: ContextMenuLinkTarget | null;
      pasteTarget?: LivePasteTarget;
      cutRange?: LiveCutRange | null;
    };

export interface ActiveInlineMathState {
  key: string;
  block: MarkdownBlock;
  prefixLen: number;
  inner: string;
  prefix: string;
  suffix: string;
  innerStartInContent: number;
  innerEndInContent: number;
  caretInInner: number;
}

export interface RichInlineLineProps {
  block: MarkdownBlock;
  blockIndex: number;
  isBlockFocused: boolean;
  showEditablePrefix: boolean;
  pendingCaretRawOffset: number | null;
  onClearPendingCaret: () => void;
  className: string;
  placeholder?: string;
  inlinePlugins: CompiledInlinePlugins;
  onFocusBlock: (line: number) => void;
  onFocusBlockAt: (line: number, rawOffset: number) => void;
  onBlurBlock: (line: number) => void;
  onCaretOffsetChange: (line: number, rawOffset: number) => void;
  onCommitInlineText: (block: MarkdownBlock, nextText: string, isFullRawLine?: boolean) => void;
  onConvertToMathBlock?: (block: MarkdownBlock) => void;
  onOpenInlineMath?: (line: number, tokenIdx: number) => void;
  onKeyDownBlock: (
    e: React.KeyboardEvent<HTMLDivElement>,
    block: MarkdownBlock,
    idx: number,
    showEditablePrefix: boolean
  ) => void;
  onWikiLinkClick: (target: string) => void;
  onTagClick?: (tag: string) => void;
  registerElement: (line: number, el: HTMLDivElement | null) => void;
}

export interface LongPressHandlers<T> {
  onTouchStart: (e: React.TouchEvent, payload: T) => void;
  onTouchMove: (e: React.TouchEvent) => void;
  onTouchEnd: () => void;
  onTouchCancel: () => void;
}

/**
 * Shared render context passed to every registered block renderer.
 * New rich block types (charts, function plots, diagrams, audio embeds)
 * plug directly into `BLOCK_RENDERERS` using this stable boundary.
 */
export interface BlockRendererContext {
  docId: string;
  docContent: string;
  editorMode: EditorMode;
  isCloudSignedIn: boolean;
  fontBodyClass: string;
  inlinePlugins: CompiledInlinePlugins;
  focusedLine: number | null;
  focusedRawOffset: number | null;
  pendingCaret: { line: number; rawOffset: number } | null;
  editingCodeLine: number | null;
  editingMathLine: number | null;
  setFocusedLine: React.Dispatch<React.SetStateAction<number | null>>;
  setPendingCaret: React.Dispatch<React.SetStateAction<{ line: number; rawOffset: number } | null>>;
  setEditingCodeLine: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingMathLine: React.Dispatch<React.SetStateAction<number | null>>;
  onChangeContent: (docId: string, content: string) => void;
  replaceLines: (startLine: number, endLine: number, replacementText: string) => void;
  focusBlockAt: (line: number, rawOffset: number) => void;
  handleBlurBlock: (line: number) => void;
  handleCaretOffsetChange: (line: number, rawOffset: number) => void;
  handleCommitInlineText: (block: MarkdownBlock, nextText: string, isFullRawLine?: boolean) => void;
  convertLineToMathBlock: (block: MarkdownBlock) => void;
  onOpenInlineMath: (line: number, tokenIdx: number) => void;
  onConvertMathBlockToInline: (block: MarkdownBlock) => void;
  handleKeyDownBlock: (
    e: React.KeyboardEvent<HTMLDivElement>,
    block: MarkdownBlock,
    idx: number,
    showEditablePrefix: boolean
  ) => void;
  toggleCheckbox: (block: MarkdownBlock) => void;
  duplicateBlock: (block: MarkdownBlock) => void;
  deleteBlock: (block: MarkdownBlock) => void;
  selectAll: () => void;
  openBlockContextMenu: (
    targetEl: HTMLElement | null,
    block: MarkdownBlock,
    position: { x: number; y: number }
  ) => void;
  hrLongPress: LongPressHandlers<MarkdownBlock>;
  onWikiLinkClick: (target: string) => void;
  availableTags?: string[];
  onTagClick?: (tag: string) => void;
  onShowToast?: (msg: string) => void;
  registerElement: (line: number, el: HTMLDivElement | null) => void;
}

export type BlockRenderer = (
  block: MarkdownBlock,
  idx: number,
  ctx: BlockRendererContext
) => React.ReactNode;
