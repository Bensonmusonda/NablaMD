import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Lightbulb, Sigma, X } from 'lucide-react';
import { findTokenIndexAtMarkdownOffset, tokenizeInlineMarkdown } from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { getLatexHints, LatexCatalogItem, renderMathHtml } from '../../lib/mathRender';
import { EditorMode } from '../../types/folio';
import { LatexPicker } from '../LatexPicker';
import { reconstructRawLine } from './editorUtils';
import { ActiveInlineMathState, CompiledInlinePlugins } from './types';

interface UseInlineMathAssistantOptions {
  blocks: MarkdownBlock[];
  editorMode: EditorMode;
  focusedLine: number | null;
  focusedRawOffset: number | null;
  inlinePlugins: CompiledInlinePlugins;
  replaceLines: (startLine: number, endLine: number, replacementText: string) => void;
  focusBlockAt: (line: number, rawOffset: number) => void;
}

export function useInlineMathAssistant({
  blocks,
  editorMode,
  focusedLine,
  focusedRawOffset,
  inlinePlugins,
  replaceLines,
  focusBlockAt,
}: UseInlineMathAssistantOptions) {
  const [showInlineMathPicker, setShowInlineMathPicker] = useState<boolean>(true);
  const [inlineAssistantDismissedKey, setInlineAssistantDismissedKey] = useState<string | null>(
    null
  );

  const activeInlineMath = useMemo<ActiveInlineMathState | null>(() => {
    if (editorMode !== 'live' || focusedLine === null || focusedRawOffset === null) {
      return null;
    }
    const block = blocks.find((b) => b.startLine === focusedLine);
    if (!block) return null;
    const prefixLen = block.prefix?.length || 0;
    const inlineOffset = focusedRawOffset - prefixLen;
    if (inlineOffset < 0) return null;

    const tokens = tokenizeInlineMarkdown(block.content, inlinePlugins);
    const tokenIdx = findTokenIndexAtMarkdownOffset(tokens, inlineOffset, true, true);
    if (tokenIdx === null) return null;

    const token = tokens[tokenIdx];
    if (!token || token.kind !== 'plugin' || token.plugin?.templateType !== 'math') {
      return null;
    }

    let tokenStartInContent = 0;
    for (let i = 0; i < tokenIdx; i++) {
      tokenStartInContent += tokens[i].raw.length;
    }
    const innerStartInContent = tokenStartInContent + token.prefix.length;
    const innerEndInContent = tokenStartInContent + token.raw.length - token.suffix.length;
    const caretInInner = Math.max(
      0,
      Math.min(token.inner.length, inlineOffset - innerStartInContent)
    );

    return {
      key: `${block.startLine}:${tokenIdx}`,
      block,
      prefixLen,
      inner: token.inner,
      prefix: token.prefix,
      suffix: token.suffix,
      innerStartInContent,
      innerEndInContent,
      caretInInner,
    };
  }, [blocks, editorMode, focusedLine, focusedRawOffset, inlinePlugins]);

  useEffect(() => {
    if (!activeInlineMath) {
      setInlineAssistantDismissedKey(null);
    } else if (
      inlineAssistantDismissedKey &&
      inlineAssistantDismissedKey !== activeInlineMath.key
    ) {
      setInlineAssistantDismissedKey(null);
    }
  }, [activeInlineMath, inlineAssistantDismissedKey]);

  const applyInlineMathEdit = useCallback(
    (nextInner: string, nextCaretOffsetInInner: number) => {
      if (!activeInlineMath) return;
      const { block, prefixLen, innerStartInContent, innerEndInContent } = activeInlineMath;
      const nextContent =
        block.content.slice(0, innerStartInContent) +
        nextInner +
        block.content.slice(innerEndInContent);
      const nextRaw = reconstructRawLine(block, nextContent);
      replaceLines(block.startLine, block.endLine, nextRaw);
      const nextRawOffset =
        prefixLen +
        innerStartInContent +
        Math.max(0, Math.min(nextInner.length, nextCaretOffsetInInner));
      focusBlockAt(block.startLine, nextRawOffset);
    },
    [activeInlineMath, focusBlockAt, replaceLines]
  );

  const handlePickInlineMathItem = useCallback(
    (item: LatexCatalogItem) => {
      if (!activeInlineMath) return;
      const { inner, caretInInner } = activeInlineMath;
      const nextInner =
        inner.slice(0, caretInInner) + item.snippet + inner.slice(caretInInner);
      const nextCaret = item.selectionRange
        ? caretInInner + item.selectionRange[1]
        : caretInInner + item.snippet.length;
      applyInlineMathEdit(nextInner, nextCaret);
    },
    [activeInlineMath, applyInlineMathEdit]
  );

  const inlineMathPreview = useMemo(() => {
    if (!activeInlineMath) return null;
    return {
      rendered: renderMathHtml(activeInlineMath.inner, false),
      hints: getLatexHints(activeInlineMath.inner, false),
    };
  }, [activeInlineMath]);

  const isVisible =
    editorMode === 'live' &&
    Boolean(activeInlineMath) &&
    Boolean(inlineMathPreview) &&
    inlineAssistantDismissedKey !== activeInlineMath?.key;

  return {
    activeInlineMath,
    inlineMathPreview,
    isVisible,
    showInlineMathPicker,
    togglePicker: () => setShowInlineMathPicker((v) => !v),
    dismiss: () => {
      if (activeInlineMath) {
        setInlineAssistantDismissedKey(activeInlineMath.key);
      }
    },
    applyInlineMathEdit,
    handlePickInlineMathItem,
  };
}

interface InlineMathAssistantBarProps {
  activeInlineMath: ActiveInlineMathState;
  renderedHtml: string;
  hints: ReturnType<typeof getLatexHints>;
  showPicker: boolean;
  onTogglePicker: () => void;
  onDismiss: () => void;
  onApplyEdit: (nextInner: string, nextCaretOffset: number) => void;
  onPickItem: (item: LatexCatalogItem) => void;
}

export const InlineMathAssistantBar: React.FC<InlineMathAssistantBarProps> = ({
  activeInlineMath,
  renderedHtml,
  hints,
  showPicker,
  onTogglePicker,
  onDismiss,
  onApplyEdit,
  onPickItem,
}) => (
  <div
    onMouseDown={(e) => e.preventDefault()}
    className="fixed bottom-12 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-[680px] z-30 rounded-2xl bg-[#FFFFFF] sepia:bg-[#FAF5EB] dark:bg-[#16181D] border border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] shadow-xl overflow-hidden"
  >
    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F7F7F5] sepia:bg-[#EFE7D6] dark:bg-[#1B1E26] border-b border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932]">
      <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar">
        <span className="text-[11px] font-mono text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] shrink-0">
          LaTeX
        </span>
        {renderedHtml ? (
          <span
            className="text-sm text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] px-1"
            dangerouslySetInnerHTML={{
              __html: renderedHtml,
            }}
          />
        ) : (
          <span className="text-xs text-[#A3A3A3] dark:text-[#52525B]">
            Type or pick an item
          </span>
        )}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onTogglePicker}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
            showPicker
              ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
              : 'text-[#666666] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/5'
          }`}
        >
          <Sigma className="w-3 h-3" />
          <span>Items</span>
        </button>
        <button
          type="button"
          aria-label="Hide LaTeX assistant"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onDismiss}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-[#737373] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>

    {hints.length > 0 && (
      <div className="px-3 py-1.5 border-b border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] bg-amber-50/70 sepia:bg-amber-900/10 dark:bg-amber-950/25 space-y-1">
        {hints.map((hint, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-2 text-[11px] text-amber-800 sepia:text-amber-900 dark:text-amber-300"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              {hint.quickFix ? (
                <Lightbulb className="w-3 h-3 shrink-0" />
              ) : (
                <AlertCircle className="w-3 h-3 shrink-0" />
              )}
              <span className="truncate">{hint.message}</span>
            </span>
            {hint.quickFix && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const updated = hint.quickFix!.apply(activeInlineMath.inner);
                  onApplyEdit(updated, updated.length);
                }}
                className="shrink-0 px-1.5 py-0.5 rounded font-mono text-[10px] bg-amber-200/70 dark:bg-amber-500/25 cursor-pointer"
              >
                {hint.quickFix.label}
              </button>
            )}
          </div>
        ))}
      </div>
    )}

    {showPicker && (
      <div className="px-3 py-2">
        <LatexPicker compact onPickItem={onPickItem} />
      </div>
    )}
  </div>
);
