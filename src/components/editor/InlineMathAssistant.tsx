import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Code2,
  CornerDownRight,
  Delete,
  Keyboard,
  Lightbulb,
  Sigma,
} from 'lucide-react';
import { findTokenIndexAtMarkdownOffset, tokenizeInlineMarkdown } from '../../lib/inlineDom';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { getLatexHints, LatexCatalogItem, renderMathHtml } from '../../lib/mathRender';
import {
  changeMatrixEnvironment,
  getTabularEnvironmentAtCursor,
  MatrixEnvName,
  mutateTabularEnvironment,
  StructureCommand,
  VisualStructureContext,
} from '../../lib/mathStructure';
import { EditorMode } from '../../types/folio';
import { LatexPicker } from '../LatexPicker';
import { MathStructureBar } from '../MathStructureBar';
import type { VisualMathCommand, VisualMathFieldHandle } from '../VisualMathField';
import { reconstructRawLine } from './editorUtils';
import { ActiveInlineMathState, CompiledInlinePlugins } from './types';

const VisualMathField = lazy(() => import('../VisualMathField'));

function isNodeInsideInlineMathUi(node: Node | null): boolean {
  if (!node) return false;
  let current: Node | null = node;
  while (current) {
    if (current instanceof HTMLElement) {
      if (
        current.hasAttribute('data-inline-math-sheet') ||
        current.classList.contains('ML__keyboard') ||
        current.id === 'mathlive-suggestion-popover' ||
        current.id === 'mathlive-environment-popover' ||
        current.tagName.toLowerCase().startsWith('math-')
      ) {
        return true;
      }
    }
    if (current instanceof ShadowRoot) {
      current = current.host;
    } else {
      current = current.parentNode;
    }
  }
  return false;
}

function sanitizeInlineLatex(raw: string): string {
  return raw.replace(/\r?\n+/g, ' ').replace(/\$/g, '');
}

interface PinnedInlineMathTarget {
  line: number;
  tokenIdx: number;
  autoFocusVisual: boolean;
}

interface UseInlineMathAssistantOptions {
  blocks: MarkdownBlock[];
  editorMode: EditorMode;
  focusedLine: number | null;
  focusedRawOffset: number | null;
  inlinePlugins: CompiledInlinePlugins;
  replaceLines: (startLine: number, endLine: number, replacementText: string) => void;
  focusBlockAt: (line: number, rawOffset: number) => void;
  setFocusedLine: React.Dispatch<React.SetStateAction<number | null>>;
  setFocusedRawOffset: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingMathLine: React.Dispatch<React.SetStateAction<number | null>>;
}

function buildActiveInlineMathState(
  block: MarkdownBlock,
  tokens: ReturnType<typeof tokenizeInlineMarkdown>,
  tokenIdx: number,
  caretInInner: number
): ActiveInlineMathState | null {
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
  const prefixLen = block.prefix?.length || 0;

  return {
    key: `${block.startLine}:${tokenIdx}`,
    block,
    prefixLen,
    inner: token.inner,
    prefix: token.prefix,
    suffix: token.suffix,
    innerStartInContent,
    innerEndInContent,
    caretInInner: Math.max(0, Math.min(token.inner.length, caretInInner)),
  };
}

export function useInlineMathAssistant({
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
}: UseInlineMathAssistantOptions) {
  const [showInlineMathPicker, setShowInlineMathPicker] = useState<boolean>(true);
  const [pinnedTarget, setPinnedTarget] = useState<PinnedInlineMathTarget | null>(null);
  const [inlineAssistantDismissedKey, setInlineAssistantDismissedKey] = useState<string | null>(
    null
  );

  // Clear pinned inline math when leaving Live mode
  useEffect(() => {
    if (editorMode !== 'live') {
      setPinnedTarget(null);
    }
  }, [editorMode]);

  const activeInlineMath = useMemo<ActiveInlineMathState | null>(() => {
    if (editorMode !== 'live') return null;

    if (pinnedTarget) {
      const block = blocks.find((b) => b.startLine === pinnedTarget.line);
      if (block) {
        const tokens = tokenizeInlineMarkdown(block.content, inlinePlugins);
        const state = buildActiveInlineMathState(
          block,
          tokens,
          pinnedTarget.tokenIdx,
          tokens[pinnedTarget.tokenIdx]?.inner.length ?? 0
        );
        if (state) return state;
      }
    }

    if (focusedLine === null || focusedRawOffset === null) {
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

    let tokenStartInContent = 0;
    for (let i = 0; i < tokenIdx; i++) {
      tokenStartInContent += tokens[i].raw.length;
    }
    const token = tokens[tokenIdx];
    const innerStartInContent = tokenStartInContent + (token?.prefix.length ?? 0);
    return buildActiveInlineMathState(block, tokens, tokenIdx, inlineOffset - innerStartInContent);
  }, [blocks, editorMode, focusedLine, focusedRawOffset, inlinePlugins, pinnedTarget]);

  // If pinnedTarget became invalid (e.g. via Undo or deletion), clear it cleanly
  useEffect(() => {
    if (pinnedTarget && !activeInlineMath) {
      setPinnedTarget(null);
    }
  }, [activeInlineMath, pinnedTarget]);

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

  const openPinnedInlineMath = useCallback(
    (line: number, tokenIdx: number, autoFocusVisual = true) => {
      setInlineAssistantDismissedKey(null);
      setEditingMathLine(null);
      setPinnedTarget({ line, tokenIdx, autoFocusVisual });
    },
    [setEditingMathLine]
  );

  const pinActiveInlineMath = useCallback(() => {
    if (!activeInlineMath) return;
    const parts = activeInlineMath.key.split(':');
    const line = Number(parts[0]);
    const tokenIdx = Number(parts[1]);
    if (Number.isNaN(line) || Number.isNaN(tokenIdx)) return;
    setPinnedTarget((prev) => {
      if (prev && prev.line === line && prev.tokenIdx === tokenIdx) return prev;
      return { line, tokenIdx, autoFocusVisual: false };
    });
  }, [activeInlineMath]);

  /** Updates the inline $...$ token directly without pulling focus away from the visual math sheet */
  const updateInlineMathLatex = useCallback(
    (nextRawLatex: string) => {
      if (!activeInlineMath) return;
      const sanitized = sanitizeInlineLatex(nextRawLatex);
      // Keep at least a single space inside $ $ while editing so the inline token stays valid
      const storedInner = sanitized.length > 0 ? sanitized : ' ';
      if (storedInner === activeInlineMath.inner) return;

      const { block, innerStartInContent, innerEndInContent } = activeInlineMath;
      const nextContent =
        block.content.slice(0, innerStartInContent) +
        storedInner +
        block.content.slice(innerEndInContent);
      const nextRaw = reconstructRawLine(block, nextContent);
      replaceLines(block.startLine, block.endLine, nextRaw);
    },
    [activeInlineMath, replaceLines]
  );

  const finishInlineMathEditing = useCallback(
    (returnFocusToLine: boolean) => {
      if (!activeInlineMath) {
        setPinnedTarget(null);
        return;
      }

      const { block, prefixLen, inner, prefix, suffix, innerStartInContent, innerEndInContent } =
        activeInlineMath;
      const tokenStart = innerStartInContent - prefix.length;
      const tokenEnd = innerEndInContent + suffix.length;
      const trimmed = inner.trim();

      if (!trimmed) {
        // Remove empty $ $ placeholder cleanly so no stray dollar delimiters are left behind
        const nextContent =
          block.content.slice(0, tokenStart) + block.content.slice(tokenEnd);
        const nextRaw = reconstructRawLine(block, nextContent);
        replaceLines(block.startLine, block.endLine, nextRaw);
        setPinnedTarget(null);
        if (returnFocusToLine) {
          focusBlockAt(block.startLine, prefixLen + tokenStart);
        }
        return;
      }

      let nextTokenEnd = tokenEnd;
      if (trimmed !== inner) {
        const nextContent =
          block.content.slice(0, innerStartInContent) +
          trimmed +
          block.content.slice(innerEndInContent);
        const nextRaw = reconstructRawLine(block, nextContent);
        replaceLines(block.startLine, block.endLine, nextRaw);
        nextTokenEnd = innerStartInContent + trimmed.length + suffix.length;
      }

      setPinnedTarget(null);
      if (returnFocusToLine) {
        setInlineAssistantDismissedKey(activeInlineMath.key);
        focusBlockAt(block.startLine, prefixLen + nextTokenEnd);
      } else {
        setInlineAssistantDismissedKey(activeInlineMath.key);
      }
    },
    [activeInlineMath, focusBlockAt, replaceLines]
  );

  const convertToMathBlock = useCallback(() => {
    if (!activeInlineMath) return;
    const { block, inner, prefix, suffix, innerStartInContent, innerEndInContent } =
      activeInlineMath;
    const tokenStart = innerStartInContent - prefix.length;
    const tokenEnd = innerEndInContent + suffix.length;
    const before = block.content.slice(0, tokenStart).trimEnd();
    const after = block.content.slice(tokenEnd).trimStart();
    const mathBody = inner.trim();

    const replacementLines: string[] = [];
    let mathBlockStartLine = block.startLine;

    if (before.length > 0) {
      replacementLines.push(reconstructRawLine(block, before));
      mathBlockStartLine = block.startLine + 1;
    }

    replacementLines.push('$$', mathBody, '$$');

    if (after.length > 0) {
      replacementLines.push(after);
    }

    replaceLines(block.startLine, block.endLine, replacementLines.join('\n'));
    setPinnedTarget(null);
    setFocusedLine(null);
    setFocusedRawOffset(null);
    setEditingMathLine(mathBlockStartLine);
  }, [
    activeInlineMath,
    replaceLines,
    setEditingMathLine,
    setFocusedLine,
    setFocusedRawOffset,
  ]);

  const inlineMathPreview = useMemo(() => {
    if (!activeInlineMath) return null;
    const displayLatex = activeInlineMath.inner.trim();
    return {
      rendered: renderMathHtml(displayLatex, false),
      hints: getLatexHints(displayLatex, false),
    };
  }, [activeInlineMath]);

  const isVisible =
    editorMode === 'live' &&
    Boolean(activeInlineMath) &&
    Boolean(inlineMathPreview) &&
    (Boolean(pinnedTarget) || inlineAssistantDismissedKey !== activeInlineMath?.key);

  return {
    activeInlineMath,
    inlineMathPreview,
    isVisible,
    isPinned: Boolean(pinnedTarget),
    autoFocusVisual: Boolean(pinnedTarget?.autoFocusVisual),
    showInlineMathPicker,
    togglePicker: () => setShowInlineMathPicker((v) => !v),
    openPinnedInlineMath,
    pinActiveInlineMath,
    updateInlineMathLatex,
    doneEditing: () => finishInlineMathEditing(true),
    dismissOutside: () => finishInlineMathEditing(false),
    convertToMathBlock,
  };
}

interface InlineMathAssistantBarProps {
  activeInlineMath: ActiveInlineMathState;
  renderedHtml: string;
  hints: ReturnType<typeof getLatexHints>;
  isPinned: boolean;
  autoFocusVisual: boolean;
  showPicker: boolean;
  onTogglePicker: () => void;
  onPinSession: () => void;
  onDone: () => void;
  onDismissOutside: () => void;
  onUpdateLatex: (nextLatex: string) => void;
  onConvertToBlock: () => void;
}

export const InlineMathAssistantBar: React.FC<InlineMathAssistantBarProps> = ({
  activeInlineMath,
  renderedHtml,
  hints,
  isPinned,
  autoFocusVisual,
  showPicker,
  onTogglePicker,
  onPinSession,
  onDone,
  onDismissOutside,
  onUpdateLatex,
  onConvertToBlock,
}) => {
  const [showSource, setShowSource] = useState(false);
  const [activeSurface, setActiveSurface] = useState<'visual' | 'source'>('visual');
  const [sourceCursorOffset, setSourceCursorOffset] = useState<number | null>(null);
  const [visualStructure, setVisualStructure] = useState<VisualStructureContext | null>(null);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const visualFieldRef = useRef<VisualMathFieldHandle | null>(null);
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const activeSurfaceRef = useRef<'visual' | 'source'>('visual');
  const onDismissOutsideRef = useRef(onDismissOutside);
  onDismissOutsideRef.current = onDismissOutside;

  const visualValue = activeInlineMath.inner === ' ' ? '' : activeInlineMath.inner;

  const setSurface = (surface: 'visual' | 'source') => {
    activeSurfaceRef.current = surface;
    setActiveSurface(surface);
  };

  // Focus the visual math field when opened via tapping an inline chip or Quick Insert Σ
  useEffect(() => {
    if (!autoFocusVisual) return;
    setSurface('visual');
    const frame = requestAnimationFrame(() => {
      visualFieldRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [activeInlineMath.key, autoFocusVisual]);

  // Dismiss pinned sheet cleanly when clicking anywhere outside the sheet or virtual keyboard
  useEffect(() => {
    if (!isPinned) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      if (window.mathVirtualKeyboard?.visible && isNodeInsideInlineMathUi(e.target as Node | null)) {
        return;
      }
      if (isNodeInsideInlineMathUi(e.target as Node | null)) return;
      onDismissOutsideRef.current();
    };
    document.addEventListener('pointerdown', handlePointerDownOutside, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside, true);
    };
  }, [isPinned]);

  const activeStructure = useMemo<VisualStructureContext | null>(() => {
    if (activeSurface === 'visual' || !showSource) {
      return visualStructure;
    }
    return getTabularEnvironmentAtCursor(visualValue, sourceCursorOffset);
  }, [activeSurface, showSource, sourceCursorOffset, visualStructure, visualValue]);

  const runCursorAction = (command: VisualMathCommand) => {
    onPinSession();
    if ((activeSurfaceRef.current === 'visual' || !showSource) && visualFieldRef.current) {
      visualFieldRef.current.executeCommand(command);
      return;
    }

    const input = sourceInputRef.current;
    if (!input) return;
    const val = input.value;
    const start = input.selectionStart ?? val.length;
    const end = input.selectionEnd ?? val.length;

    if (command === 'deleteBackward') {
      if (start !== end) {
        onUpdateLatex(val.slice(0, start) + val.slice(end));
        requestAnimationFrame(() => {
          input.focus({ preventScroll: true });
          input.setSelectionRange(start, start);
          setSourceCursorOffset(start);
        });
      } else if (start > 0) {
        onUpdateLatex(val.slice(0, start - 1) + val.slice(end));
        requestAnimationFrame(() => {
          input.focus({ preventScroll: true });
          input.setSelectionRange(start - 1, start - 1);
          setSourceCursorOffset(start - 1);
        });
      }
      return;
    }

    if (command === 'moveToPreviousChar') {
      const nextPos = Math.max(0, start - 1);
      input.focus({ preventScroll: true });
      input.setSelectionRange(nextPos, nextPos);
      setSourceCursorOffset(nextPos);
      return;
    }

    if (command === 'moveToNextChar') {
      const nextPos = Math.min(val.length, end + 1);
      input.focus({ preventScroll: true });
      input.setSelectionRange(nextPos, nextPos);
      setSourceCursorOffset(nextPos);
      return;
    }

    if (command === 'moveToNextPlaceholder') {
      const rest = val.slice(end);
      const braceIdx = rest.indexOf('{');
      if (braceIdx !== -1) {
        const closeIdx = rest.indexOf('}', braceIdx + 1);
        const selStart = end + braceIdx + 1;
        const selEnd = closeIdx !== -1 ? end + closeIdx : selStart;
        input.focus({ preventScroll: true });
        input.setSelectionRange(selStart, selEnd);
        setSourceCursorOffset(selStart);
      }
    }
  };

  const handlePickItem = (item: LatexCatalogItem) => {
    onPinSession();
    if ((activeSurfaceRef.current === 'visual' || !showSource) && visualFieldRef.current) {
      setSurface('visual');
      const template = item.visualSnippet ?? item.snippet;
      const hasPlaceholders = template.includes('#?') || template.includes('#@');
      visualFieldRef.current.insertVisual(template, hasPlaceholders);
      return;
    }

    const input = sourceInputRef.current;
    const current = visualValue;
    const start = input ? (input.selectionStart ?? current.length) : current.length;
    const end = input ? (input.selectionEnd ?? current.length) : current.length;
    const next = current.slice(0, start) + item.snippet + current.slice(end);
    onUpdateLatex(next);

    requestAnimationFrame(() => {
      const el = sourceInputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      if (item.selectionRange) {
        el.setSelectionRange(
          start + item.selectionRange[0],
          start + item.selectionRange[1]
        );
      } else {
        const pos = start + item.snippet.length;
        el.setSelectionRange(pos, pos);
      }
      setSourceCursorOffset(el.selectionStart ?? null);
    });
  };

  const runStructureAction = (command: StructureCommand) => {
    onPinSession();
    if (activeSurfaceRef.current === 'visual' || !showSource) {
      visualFieldRef.current?.executeStructureCommand(command);
      return;
    }

    const input = sourceInputRef.current;
    const cursor = input ? (input.selectionStart ?? sourceCursorOffset) : sourceCursorOffset;
    if (cursor === null) return;
    const mutated = mutateTabularEnvironment(visualValue, command, cursor);
    if (!mutated) return;

    onUpdateLatex(mutated.latex);
    if (input) {
      requestAnimationFrame(() => {
        const el = sourceInputRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(mutated.caretOffset, mutated.caretOffset);
        setSourceCursorOffset(mutated.caretOffset);
      });
    }
  };

  const handleChangeMatrixStyle = (nextEnv: MatrixEnvName) => {
    onPinSession();
    if (activeSurfaceRef.current === 'visual' || !showSource) {
      visualFieldRef.current?.setEnvironment(nextEnv);
      return;
    }

    const input = sourceInputRef.current;
    const cursor = input ? (input.selectionStart ?? sourceCursorOffset) : sourceCursorOffset;
    if (cursor === null) return;
    const mutated = changeMatrixEnvironment(visualValue, nextEnv, cursor);
    if (!mutated) return;

    onUpdateLatex(mutated.latex);
    if (input) {
      requestAnimationFrame(() => {
        const el = sourceInputRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(mutated.caretOffset, mutated.caretOffset);
        setSourceCursorOffset(mutated.caretOffset);
      });
    }
  };

  const handleSourceKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      onDone();
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey) {
      const input = e.currentTarget;
      const val = input.value;
      const end = input.selectionEnd ?? 0;
      const rest = val.slice(end);
      const braceIdx = rest.indexOf('{');
      if (braceIdx !== -1) {
        e.preventDefault();
        e.stopPropagation();
        const closeIdx = rest.indexOf('}', braceIdx + 1);
        const selStart = end + braceIdx + 1;
        const selEnd = closeIdx !== -1 ? end + closeIdx : selStart;
        input.setSelectionRange(selStart, selEnd);
        setSourceCursorOffset(selStart);
      }
    }
  };

  return (
    <div
      data-inline-math-sheet="true"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed bottom-[calc(3rem+var(--nabla-keyboard-offset,0px))] left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-[680px] z-30 rounded-2xl bg-[#FFFFFF] sepia:bg-[#FAF5EB] dark:bg-[#16181D] border border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] ring-1 ring-[var(--folio-accent)]/35 shadow-xl overflow-hidden"
    >
      {/* Header Bar */}
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#F4F4F1] sepia:bg-[#EFE7D6] dark:bg-[#1B1E26] border-b border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono shrink-0">$ Inline</span>
          <button
            type="button"
            title="Convert to centered $$ math block"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onConvertToBlock();
            }}
            className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#666666] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            Block $$
          </button>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onPinSession();
              setShowSource((v) => {
                const next = !v;
                if (next) {
                  setSurface('source');
                  requestAnimationFrame(() => sourceInputRef.current?.focus({ preventScroll: true }));
                } else {
                  setSurface('visual');
                  visualFieldRef.current?.focus();
                }
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              showSource
                ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                : 'hover:bg-black/5 sepia:hover:bg-[#DFD4BF] dark:hover:bg-white/5'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Source</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePicker();
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              showPicker
                ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                : 'hover:bg-black/5 sepia:hover:bg-[#DFD4BF] dark:hover:bg-white/5'
            }`}
          >
            <Sigma className="w-3.5 h-3.5" />
            <span>Items</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onDone();
            }}
            className="px-2 py-1 rounded-md text-[11px] font-medium text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      {/* Interactive Clickable Visual Math Editor */}
      <div
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            onPinSession();
            setSurface('visual');
            visualFieldRef.current?.focus();
          }
        }}
        className={`relative border-b border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#242832] border-l-2 transition-colors ${
          activeSurface === 'visual'
            ? 'border-l-[var(--folio-accent)] bg-white/95 sepia:bg-[#FCF8F0] dark:bg-[#131722]'
            : 'border-l-transparent bg-white/60 sepia:bg-[#FAF5EB]/70 dark:bg-[#111318]/50'
        }`}
      >
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              onPinSession();
              setSurface('visual');
              visualFieldRef.current?.focus();
            }
          }}
          className="w-full px-3 pt-2 pb-1 overflow-x-auto min-h-[50px]"
        >
          <Suspense
            fallback={
              renderedHtml ? (
                <div
                  className="katex-display-wrap text-sm text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]"
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              ) : (
                <div className="min-h-[44px] flex items-center justify-center">
                  <span className="text-xs text-[#A3A3A3] dark:text-[#52525B]">
                    Loading math editor…
                  </span>
                </div>
              )
            }
          >
            <VisualMathField
              key={activeInlineMath.key}
              ref={visualFieldRef}
              value={visualValue}
              compact
              autoFocus={autoFocusVisual}
              onChange={onUpdateLatex}
              onFocusField={() => {
                onPinSession();
                setSurface('visual');
              }}
              onCommitExit={onDone}
              onVirtualKeyboardVisibilityChange={setKeypadOpen}
              onStructureContextChange={setVisualStructure}
              placeholder="\text{Type or pick a symbol below…}"
            />
          </Suspense>
        </div>

        {/* Strictly Cursor-Aware Structure Bar (only when cursor is inside matrix/cases/aligned) */}
        {activeStructure && (
          <MathStructureBar
            structure={activeStructure}
            onRunCommand={runStructureAction}
            onChangeMatrixStyle={handleChangeMatrixStyle}
          />
        )}

        {/* Compact Cursor & Touch Editing Strip */}
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="flex items-center justify-between gap-2 px-3 pb-1.5 pt-0.5 text-[11px] text-[#737373] sepia:text-[#7A6855] dark:text-[#8E8E98] select-none"
        >
          <span
            className={`inline-flex items-center gap-1.5 truncate ${
              activeSurface === 'visual'
                ? 'text-[var(--folio-accent-fg)] font-medium'
                : 'opacity-75'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                activeSurface === 'visual'
                  ? 'bg-[var(--folio-accent)]'
                  : 'bg-[#A3A3A3]/60 dark:bg-[#52525B]'
              }`}
            />
            <span className="truncate">
              {activeSurface === 'visual' ? 'Tap any box or symbol to edit' : 'Visual preview'}
            </span>
          </span>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              title="Move cursor left"
              aria-label="Move cursor left"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                runCursorAction('moveToPreviousChar');
              }}
              className="p-1.5 rounded-md hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Move cursor right"
              aria-label="Move cursor right"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                runCursorAction('moveToNextChar');
              }}
              className="p-1.5 rounded-md hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Jump to next placeholder box (Tab)"
              aria-label="Jump to next placeholder box"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                runCursorAction('moveToNextPlaceholder');
              }}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            >
              <CornerDownRight className="w-3 h-3" />
              <span>Next</span>
            </button>
            <button
              type="button"
              title="Backspace at cursor"
              aria-label="Backspace at cursor"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                runCursorAction('deleteBackward');
              }}
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 text-[#404040] sepia:text-[#3A2D20] dark:text-[#D4D4D8] active:scale-95 transition-all cursor-pointer"
            >
              <Delete className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={keypadOpen ? 'Hide math keypad' : 'Open math keypad'}
              aria-label={keypadOpen ? 'Hide math keypad' : 'Open math keypad'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onPinSession();
                setSurface('visual');
                const nextOpen = visualFieldRef.current?.toggleVirtualKeyboard() ?? false;
                setKeypadOpen(nextOpen);
              }}
              className={`p-1.5 rounded-md transition-all active:scale-95 cursor-pointer ${
                keypadOpen
                  ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                  : 'hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Optional Single-Line Raw LaTeX Source Input */}
      {showSource && (
        <div
          className={`border-b border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#242832] border-l-2 transition-colors ${
            activeSurface === 'source'
              ? 'border-l-[var(--folio-accent)] bg-white/70 sepia:bg-[#F8F2E4] dark:bg-[#171B26]'
              : 'border-l-transparent bg-transparent'
          }`}
        >
          <input
            ref={sourceInputRef}
            type="text"
            value={visualValue}
            onFocus={(e) => {
              onPinSession();
              setSurface('source');
              setSourceCursorOffset(e.currentTarget.selectionStart ?? null);
            }}
            onChange={(e) => {
              setSourceCursorOffset(e.currentTarget.selectionStart ?? null);
              onUpdateLatex(e.target.value);
            }}
            onClick={(e) => setSourceCursorOffset(e.currentTarget.selectionStart ?? null)}
            onKeyUp={(e) => setSourceCursorOffset(e.currentTarget.selectionStart ?? null)}
            onSelect={(e) => setSourceCursorOffset(e.currentTarget.selectionStart ?? null)}
            onKeyDown={handleSourceKeyDown}
            placeholder="Raw inline LaTeX (e.g. \frac{a}{b})"
            aria-label="Inline LaTeX source editor"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="w-full px-3 py-2 bg-transparent font-mono text-[12.5px] text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] focus:outline-none"
          />
        </div>
      )}

      {/* Friendly Syntax Hints & Quick Fixes */}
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
                    onPinSession();
                    const updated = hint.quickFix!.apply(visualValue);
                    onUpdateLatex(updated);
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

      {/* Compact Symbol Picker */}
      {showPicker && (
        <div className="px-3 py-2">
          <LatexPicker compact onPickItem={handlePickItem} />
        </div>
      )}
    </div>
  );
};
