import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  CornerDownRight,
  Delete,
  Keyboard,
  Layers,
  Lightbulb,
  Pencil,
  Pilcrow,
  Sigma,
  Trash2,
} from 'lucide-react';
import { useLongPressContextMenu } from '../hooks/useLongPressContextMenu';
import { MarkdownBlock } from '../lib/markdownEngine';
import {
  getLatexHints,
  LatexCatalogItem,
  renderMathHtml,
} from '../lib/mathRender';
import {
  changeMatrixEnvironment,
  getTabularEnvironmentAtCursor,
  MatrixEnvName,
  mutateTabularEnvironment,
  StructureCommand,
  VisualStructureContext,
} from '../lib/mathStructure';
import { ContextMenu, ContextMenuItem } from './ContextMenu';
import { LatexPicker } from './LatexPicker';
import { MathStructureBar } from './MathStructureBar';
import type { VisualMathCommand, VisualMathFieldHandle } from './VisualMathField';

const VisualMathField = lazy(() => import('./VisualMathField'));

function isNodeInsideMathVirtualKeyboard(node: Node | null): boolean {
  if (!node) return false;
  let current: Node | null = node;
  while (current) {
    if (current instanceof HTMLElement) {
      if (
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

function isNodeInsideContainer(container: HTMLElement | null, node: Node | null): boolean {
  if (!container || !node) return false;
  if (container.contains(node)) return true;
  if (isNodeInsideMathVirtualKeyboard(node)) return true;
  const root = node.getRootNode();
  if (root instanceof ShadowRoot && root.host) {
    return container.contains(root.host) || isNodeInsideMathVirtualKeyboard(root.host);
  }
  return false;
}

interface MathBlockProps {
  block: MarkdownBlock;
  isLiveMode: boolean;
  isEditing: boolean;
  onStartEditing: () => void;
  onStopEditing: () => void;
  onUpdateMath: (content: string) => void;
  onUnwrapBlock: () => void;
  onConvertToInline?: () => void;
  onDuplicateBlock?: () => void;
  onDeleteBlock?: () => void;
  onSelectAll: () => void;
  onShowToast?: (msg: string) => void;
}

export const MathBlock: React.FC<MathBlockProps> = ({
  block,
  isLiveMode,
  isEditing,
  onStartEditing,
  onStopEditing,
  onUpdateMath,
  onUnwrapBlock,
  onConvertToInline,
  onDuplicateBlock,
  onDeleteBlock,
  onSelectAll,
  onShowToast,
}) => {
  const [showPicker, setShowPicker] = useState(true);
  const [showSource, setShowSource] = useState(true);
  const [activeSurface, setActiveSurface] = useState<'visual' | 'source'>('visual');
  const [sourceCursorOffset, setSourceCursorOffset] = useState<number | null>(null);
  const [visualStructure, setVisualStructure] = useState<VisualStructureContext | null>(null);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const visualFieldRef = useRef<VisualMathFieldHandle | null>(null);
  const activeSurfaceRef = useRef<'visual' | 'source'>('visual');
  const blurCheckFrameRef = useRef<number | null>(null);
  const wasEditingRef = useRef(false);

  const rendered = useMemo(
    () => renderMathHtml(block.content, true),
    [block.content]
  );

  const hints = useMemo(
    () => (isEditing ? getLatexHints(block.content, true) : []),
    [block.content, isEditing]
  );

  const activeStructure = useMemo<VisualStructureContext | null>(() => {
    if (!isEditing) return null;
    if (activeSurface === 'visual' || !showSource) {
      return visualStructure;
    }
    return getTabularEnvironmentAtCursor(block.content, sourceCursorOffset);
  }, [activeSurface, block.content, isEditing, showSource, sourceCursorOffset, visualStructure]);

  const setSurface = (surface: 'visual' | 'source') => {
    activeSurfaceRef.current = surface;
    setActiveSurface(surface);
  };

  useEffect(() => {
    if (isEditing && !wasEditingRef.current) {
      setSurface('visual');
      if (visualFieldRef.current) {
        const frame = requestAnimationFrame(() => {
          visualFieldRef.current?.focus();
        });
        wasEditingRef.current = true;
        return () => cancelAnimationFrame(frame);
      }
      wasEditingRef.current = true;
      return;
    }
    if (!isEditing) {
      setKeypadOpen(false);
      setVisualStructure(null);
    }
    wasEditingRef.current = isEditing;
  }, [isEditing]);

  useEffect(() => {
    return () => {
      if (blurCheckFrameRef.current !== null) {
        cancelAnimationFrame(blurCheckFrameRef.current);
      }
    };
  }, []);

  const longPress = useLongPressContextMenu<null>({
    shouldIgnore: (e) => {
      const target = e.target as HTMLElement | null;
      if (isEditing && target?.closest('textarea, button, math-field')) return true;
      return Boolean(target?.closest('button'));
    },
    onLongPress: (_payload, pos) => {
      setMenuPosition(pos);
    },
  });

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    const items: ContextMenuItem[] = [];

    if (isLiveMode) {
      items.push(
        isEditing
          ? {
              id: 'math-done',
              label: 'Done Editing',
              icon: <Check className="w-3.5 h-3.5" />,
              onSelect: onStopEditing,
            }
          : {
              id: 'math-edit',
              label: 'Edit Equation',
              icon: <Pencil className="w-3.5 h-3.5" />,
              onSelect: onStartEditing,
            },
        {
          id: 'math-picker',
          label: isEditing && showPicker ? 'Hide Symbol Picker' : 'Open Symbol Picker',
          icon: <Sigma className="w-3.5 h-3.5" />,
          onSelect: () => {
            if (!isEditing) {
              setShowPicker(true);
              onStartEditing();
            } else {
              setShowPicker((v) => !v);
            }
          },
        }
      );
    }

    items.push({
      id: 'math-copy',
      label: 'Copy LaTeX',
      icon: <Copy className="w-3.5 h-3.5" />,
      separatorBefore: isLiveMode,
      onSelect: () => {
        void navigator.clipboard?.writeText(block.content);
        onShowToast?.('LaTeX copied');
      },
    });

    if (isLiveMode) {
      if (onDuplicateBlock) {
        items.push({
          id: 'math-duplicate',
          label: 'Duplicate Block',
          icon: <Layers className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: onDuplicateBlock,
        });
      }
      items.push({
        id: 'math-unwrap',
        label: 'Unwrap to Plain Text',
        icon: <Pilcrow className="w-3.5 h-3.5" />,
        separatorBefore: !onDuplicateBlock,
        onSelect: onUnwrapBlock,
      });
      if (onDeleteBlock) {
        items.push({
          id: 'math-delete',
          label: 'Delete Math Block',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: onDeleteBlock,
        });
      }
    }

    return items;
  }, [
    block.content,
    isEditing,
    isLiveMode,
    onDeleteBlock,
    onDuplicateBlock,
    onShowToast,
    onStartEditing,
    onStopEditing,
    onUnwrapBlock,
    showPicker,
  ]);

  const handleContainerBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!isEditing) return;
    if (window.mathVirtualKeyboard?.visible) return;
    const nextTarget = e.relatedTarget as Node | null;
    if (isNodeInsideContainer(containerRef.current, nextTarget)) {
      return;
    }
    if (blurCheckFrameRef.current !== null) {
      cancelAnimationFrame(blurCheckFrameRef.current);
    }
    blurCheckFrameRef.current = requestAnimationFrame(() => {
      blurCheckFrameRef.current = null;
      if (window.mathVirtualKeyboard?.visible) return;
      if (isNodeInsideContainer(containerRef.current, document.activeElement)) {
        return;
      }
      onStopEditing();
    });
  };

  const runCursorAction = (command: VisualMathCommand) => {
    if ((activeSurfaceRef.current === 'visual' || !showSource) && visualFieldRef.current) {
      visualFieldRef.current.executeCommand(command);
      return;
    }

    const ta = textareaRef.current;
    if (!ta) return;
    const val = ta.value;
    const start = ta.selectionStart ?? val.length;
    const end = ta.selectionEnd ?? val.length;

    if (command === 'deleteBackward') {
      if (start !== end) {
        onUpdateMath(val.slice(0, start) + val.slice(end));
        requestAnimationFrame(() => {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(start, start);
        });
      } else if (start > 0) {
        onUpdateMath(val.slice(0, start - 1) + val.slice(end));
        requestAnimationFrame(() => {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(start - 1, start - 1);
        });
      }
      return;
    }

    if (command === 'moveToPreviousChar') {
      const nextPos = Math.max(0, start - 1);
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(nextPos, nextPos);
      return;
    }

    if (command === 'moveToNextChar') {
      const nextPos = Math.min(val.length, end + 1);
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(nextPos, nextPos);
      return;
    }

    if (command === 'moveToNextPlaceholder') {
      const rest = val.slice(end);
      const braceIdx = rest.indexOf('{');
      if (braceIdx !== -1) {
        const closeIdx = rest.indexOf('}', braceIdx + 1);
        const selStart = end + braceIdx + 1;
        const selEnd = closeIdx !== -1 ? end + closeIdx : selStart;
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(selStart, selEnd);
      }
    }
  };

  const insertSnippet = (item: LatexCatalogItem) => {
    if ((activeSurfaceRef.current === 'visual' || !showSource) && visualFieldRef.current) {
      const template = item.visualSnippet ?? item.snippet;
      const hasPlaceholders = template.includes('#?') || template.includes('#@');
      visualFieldRef.current.insertVisual(template, hasPlaceholders);
      return;
    }

    const ta = textareaRef.current;
    const current = block.content;
    const start = ta ? (ta.selectionStart ?? current.length) : current.length;
    const end = ta ? (ta.selectionEnd ?? current.length) : current.length;

    const next = current.slice(0, start) + item.snippet + current.slice(end);
    onUpdateMath(next);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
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
    if (activeSurfaceRef.current === 'visual' || !showSource) {
      visualFieldRef.current?.executeStructureCommand(command);
      return;
    }

    const ta = textareaRef.current;
    const cursor = ta ? (ta.selectionStart ?? sourceCursorOffset) : sourceCursorOffset;
    if (cursor === null) return;
    const mutated = mutateTabularEnvironment(block.content, command, cursor);
    if (!mutated) return;

    onUpdateMath(mutated.latex);

    if (ta) {
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(mutated.caretOffset, mutated.caretOffset);
        setSourceCursorOffset(mutated.caretOffset);
      });
    }
  };

  const handleChangeMatrixStyle = (nextEnv: MatrixEnvName) => {
    if (activeSurfaceRef.current === 'visual' || !showSource) {
      visualFieldRef.current?.setEnvironment(nextEnv);
      return;
    }

    const ta = textareaRef.current;
    const cursor = ta ? (ta.selectionStart ?? sourceCursorOffset) : sourceCursorOffset;
    if (cursor === null) return;
    const mutated = changeMatrixEnvironment(block.content, nextEnv, cursor);
    if (!mutated) return;

    onUpdateMath(mutated.latex);

    if (ta) {
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(mutated.caretOffset, mutated.caretOffset);
        setSourceCursorOffset(mutated.caretOffset);
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const val = ta.value;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;

    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      if (start === 0 && end === val.length) {
        e.preventDefault();
        e.stopPropagation();
        onSelectAll();
      }
      return;
    }

    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
      e.preventDefault();
      e.stopPropagation();
      onStopEditing();
      return;
    }

    if (e.key === 'Backspace' && val === '' && start === 0 && end === 0) {
      e.preventDefault();
      e.stopPropagation();
      onUnwrapBlock();
      return;
    }

    // Tab jumps between { ... } placeholders inside LaTeX or indents if none ahead
    if (e.key === 'Tab' && !e.shiftKey) {
      const rest = val.slice(end);
      const braceIdx = rest.indexOf('{');
      if (braceIdx !== -1) {
        e.preventDefault();
        e.stopPropagation();
        const closeIdx = rest.indexOf('}', braceIdx + 1);
        const selStart = end + braceIdx + 1;
        const selEnd = closeIdx !== -1 ? end + closeIdx : selStart;
        ta.setSelectionRange(selStart, selEnd);
        return;
      }
    }
  };

  if (!isEditing) {
    return (
      <>
        <div
          ref={containerRef}
          data-block-start={block.startLine}
          data-block-end={block.endLine}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenuPosition({ x: e.clientX, y: e.clientY });
          }}
          onTouchStart={(e) => longPress.onTouchStart(e, null)}
          onTouchMove={longPress.onTouchMove}
          onTouchEnd={longPress.onTouchEnd}
          onTouchCancel={longPress.onTouchCancel}
          onClick={() => {
            if (longPress.suppressNextClickRef.current) return;
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().length > 0) return;
            if (isLiveMode) {
              onStartEditing();
            }
          }}
          title={isLiveMode ? 'Tap to edit LaTeX equation' : undefined}
          className={`my-2.5 rounded-xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] px-4 py-3.5 text-center text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] overflow-x-auto transition-colors ${
            isLiveMode
              ? 'cursor-text hover:bg-[#EAEAE6] sepia:hover:bg-[#E5DBC7] dark:hover:bg-[#1A1D24]'
              : ''
          }`}
        >
          {rendered.html ? (
            <div
              className="katex-display-wrap text-[1.05rem]"
              dangerouslySetInnerHTML={{ __html: rendered.html }}
            />
          ) : (
            <span className="text-xs font-mono text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]">
              Tap to write LaTeX equation…
            </span>
          )}
        </div>

        <ContextMenu
          isOpen={Boolean(menuPosition)}
          position={menuPosition}
          items={contextMenuItems}
          onClose={() => setMenuPosition(null)}
          ariaLabel="Math block options"
        />
      </>
    );
  }

  return (
    <div
      ref={containerRef}
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      onBlur={handleContainerBlur}
      className="my-2.5 rounded-xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] ring-1 ring-[var(--folio-accent)]/40 overflow-hidden outline-none"
    >
      <div
        onMouseDown={(e) => e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuPosition({ x: e.clientX, y: e.clientY });
        }}
        onTouchStart={(e) => longPress.onTouchStart(e, null)}
        onTouchMove={longPress.onTouchMove}
        onTouchEnd={longPress.onTouchEnd}
        onTouchCancel={longPress.onTouchCancel}
        className="flex items-center justify-between gap-2 px-3.5 py-1.5 bg-[#EAEAE6]/75 sepia:bg-[#E2D8C4] dark:bg-[#1B1E25] text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono shrink-0">$$ Block</span>
          {onConvertToInline && (
            <button
              type="button"
              title="Convert to inline $ formula"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onConvertToInline();
              }}
              className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#666666] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#D7CCB5] dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              Inline $
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              setShowSource((v) => {
                const next = !v;
                if (!next) {
                  setSurface('visual');
                  visualFieldRef.current?.focus();
                }
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              showSource
                ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                : 'hover:bg-black/5 sepia:hover:bg-[#D7CCB5] dark:hover:bg-white/5'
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
              setShowPicker((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              showPicker
                ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                : 'hover:bg-black/5 sepia:hover:bg-[#D7CCB5] dark:hover:bg-white/5'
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
              onStopEditing();
            }}
            className="px-2 py-1 rounded-md text-xs font-medium text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      {/* Interactive Clickable Visual Math Editor (2-way synced with LaTeX source) */}
      <div
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setSurface('visual');
            visualFieldRef.current?.focus();
          }
        }}
        className={`relative border-b border-[#E2E2DD] sepia:border-[#DDD2BE] dark:border-[#242832] border-l-2 transition-colors ${
          activeSurface === 'visual'
            ? 'border-l-[var(--folio-accent)] bg-white/85 sepia:bg-[#FCF8F0] dark:bg-[#131722] shadow-[inset_0_0_0_1px_var(--folio-accent-soft)]'
            : 'border-l-transparent bg-white/45 sepia:bg-[#FAF5EB]/55 dark:bg-[#111318]/45'
        }`}
      >
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              setSurface('visual');
              visualFieldRef.current?.focus();
            }
          }}
          className="w-full px-4 pt-3 pb-2 overflow-x-auto min-h-[64px]"
        >
          <Suspense
            fallback={
              rendered.html ? (
                <div
                  className="katex-display-wrap text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]"
                  dangerouslySetInnerHTML={{ __html: rendered.html }}
                />
              ) : (
                <div className="min-h-[54px] flex items-center justify-center">
                  <span className="text-xs text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#52525B]">
                    Loading interactive math editor…
                  </span>
                </div>
              )
            }
          >
            <VisualMathField
              ref={visualFieldRef}
              value={block.content}
              autoFocus
              onChange={onUpdateMath}
              onFocusField={() => setSurface('visual')}
              onCommitExit={onStopEditing}
              onVirtualKeyboardVisibilityChange={setKeypadOpen}
              onStructureContextChange={setVisualStructure}
              placeholder="\text{Type or pick a symbol below…}"
            />
          </Suspense>
        </div>

        {/* Contextual Matrix / Cases / Aligned Structure Controls (only when cursor is inside) */}
        {activeStructure && (
          <MathStructureBar
            structure={activeStructure}
            onRunCommand={runStructureAction}
            onChangeMatrixStyle={handleChangeMatrixStyle}
          />
        )}

        {/* Direct Cursor & Touch Editing Strip */}
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="flex items-center justify-between gap-2 px-3 pb-2 pt-0.5 text-[11px] text-[#737373] sepia:text-[#7A6855] dark:text-[#8E8E98] select-none"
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
              {activeSurface === 'visual'
                ? 'Visual active · tap any box or symbol to edit'
                : 'Visual preview'}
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

      {/* Typeable LaTeX Source */}
      {showSource && (
        <div
          className={`border-l-2 transition-colors ${
            activeSurface === 'source'
              ? 'border-l-[var(--folio-accent)] bg-white/50 sepia:bg-[#F8F2E4] dark:bg-[#171B26] shadow-[inset_0_0_0_1px_var(--folio-accent-soft)]'
              : 'border-l-transparent bg-transparent'
          }`}
        >
          <textarea
            ref={textareaRef}
            rows={Math.max(2, block.content.split('\n').length)}
            value={block.content}
            onFocus={(e) => {
              setSurface('source');
              setSourceCursorOffset(e.currentTarget.selectionStart ?? null);
            }}
            onChange={(e) => {
              setSourceCursorOffset(e.currentTarget.selectionStart ?? null);
              onUpdateMath(e.target.value);
            }}
            onClick={(e) => setSourceCursorOffset(e.currentTarget.selectionStart ?? null)}
            onKeyUp={(e) => setSourceCursorOffset(e.currentTarget.selectionStart ?? null)}
            onSelect={(e) => setSourceCursorOffset(e.currentTarget.selectionStart ?? null)}
            onKeyDown={handleKeyDown}
            placeholder="Type LaTeX (e.g. \frac{a}{b}) or pick an item below…"
            aria-label="LaTeX math block editor"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="w-full p-3.5 bg-transparent font-mono text-[13px] leading-relaxed text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] resize-y focus:outline-none"
          />
        </div>
      )}

      {/* Friendly Syntax Hints & Quick Fixes */}
      {hints.length > 0 && (
        <div className="px-3.5 py-2 border-t border-[#E2E2DD] sepia:border-[#DDD2BE] dark:border-[#242832] space-y-1.5 bg-amber-50/60 sepia:bg-amber-900/10 dark:bg-amber-950/20">
          {hints.map((hint, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-2 text-xs text-amber-800 sepia:text-amber-900 dark:text-amber-300"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                {hint.quickFix ? (
                  <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{hint.message}</span>
              </span>
              {hint.quickFix && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateMath(hint.quickFix!.apply(block.content));
                  }}
                  className="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-mono font-medium bg-amber-200/70 dark:bg-amber-500/25 hover:opacity-85 cursor-pointer"
                >
                  {hint.quickFix.label}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Pickable LaTeX Items */}
      {showPicker && (
        <div className="px-3.5 py-2.5 border-t border-[#E2E2DD] sepia:border-[#DDD2BE] dark:border-[#242832]">
          <LatexPicker onPickItem={insertSnippet} />
        </div>
      )}

      <ContextMenu
        isOpen={Boolean(menuPosition)}
        position={menuPosition}
        items={contextMenuItems}
        onClose={() => setMenuPosition(null)}
        ariaLabel="Math block options"
      />
    </div>
  );
};
