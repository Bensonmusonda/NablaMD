import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { MathfieldElement } from 'mathlive';
import {
  classifyTabularEnv,
  MatrixEnvName,
  StructureCommand,
  TabularEnvName,
  VisualStructureContext,
} from '../lib/mathStructure';

// Configure MathLive globally once: reuse already-loaded KaTeX fonts & stay silent offline
let mathliveConfigured = false;
function ensureMathliveConfigured() {
  if (mathliveConfigured) return;
  mathliveConfigured = true;
  MathfieldElement.fontsDirectory = null;
  MathfieldElement.soundsDirectory = null;
}

interface InternalArrayAtom {
  type?: string;
  environmentName?: string;
  rowCount?: number;
  colCount?: number;
  rows?: unknown[][];
  getCell?: (row: number, col: number) => unknown[] | undefined;
}

interface InternalMathModel {
  position: number;
  parentEnvironment?: InternalArrayAtom;
  parentCell?: [number, number];
  offsetOf?: (atom: unknown) => number;
  setPositionHandlingPlaceholder?: (pos: number) => void;
}

function getInternalModel(mf: MathfieldElement): InternalMathModel | null {
  try {
    const internal = (mf as unknown as { _mathfield?: { model?: InternalMathModel } })._mathfield;
    return internal?.model ?? null;
  } catch {
    return null;
  }
}

function readActiveStructure(mf: MathfieldElement): VisualStructureContext | null {
  if (!mf.isConnected) return null;
  const model = getInternalModel(mf);
  const parentEnv = model?.parentEnvironment;
  if (!parentEnv || !parentEnv.environmentName) return null;

  const kind = classifyTabularEnv(parentEnv.environmentName);
  if (!kind) return null;

  const rawRows =
    typeof parentEnv.rowCount === 'number'
      ? parentEnv.rowCount
      : Array.isArray(parentEnv.rows)
        ? parentEnv.rows.length
        : 1;
  const rawCols =
    typeof parentEnv.colCount === 'number'
      ? parentEnv.colCount
      : Array.isArray(parentEnv.rows)
        ? parentEnv.rows.reduce((max, r) => Math.max(max, Array.isArray(r) ? r.length : 1), 1)
        : 1;

  return {
    envName: parentEnv.environmentName as TabularEnvName,
    kind,
    rowCount: Math.max(1, rawRows),
    colCount: kind === 'cases' ? 2 : Math.max(1, rawCols),
    supportsColumns: kind === 'matrix' || kind === 'array',
  };
}

function getStructureKey(ctx: VisualStructureContext | null): string {
  if (!ctx) return 'none';
  return `${ctx.envName}:${ctx.rowCount}:${ctx.colCount}`;
}

/**
 * MathLive's built-in addColumnAfter / addColumnBefore creates empty cells without
 * placeholder boxes (unlike addRowAfter). Populate each empty cell in the newly added
 * column with a real \placeholder{} atom and select the active row's box.
 */
function populateAddedColumnPlaceholders(mf: MathfieldElement): void {
  try {
    const model = getInternalModel(mf);
    const arrayAtom = model?.parentEnvironment;
    const cellPos = model?.parentCell;
    if (
      !model ||
      !arrayAtom ||
      !cellPos ||
      typeof arrayAtom.getCell !== 'function' ||
      typeof model.offsetOf !== 'function'
    ) {
      return;
    }

    const [activeRow, newCol] = cellPos;
    const rowCount =
      typeof arrayAtom.rowCount === 'number'
        ? arrayAtom.rowCount
        : Array.isArray(arrayAtom.rows)
          ? arrayAtom.rows.length
          : 0;

    for (let r = 0; r < rowCount; r++) {
      const cell = arrayAtom.getCell(r, newCol);
      // An untouched empty cell contains only the leading `first` atom (length === 1)
      if (cell && cell.length === 1) {
        const offset = model.offsetOf(cell[0]);
        if (typeof offset === 'number' && offset >= 0) {
          model.position = offset;
          mf.insert('\\placeholder{}', {
            format: 'latex',
            silenceNotifications: true,
          });
        }
      }
    }

    // Focus/select the placeholder box in the user's current row of the new column
    const targetCell = arrayAtom.getCell(activeRow, newCol);
    if (targetCell && targetCell.length > 0) {
      const endOffset = model.offsetOf(targetCell[targetCell.length - 1]);
      if (typeof endOffset === 'number' && endOffset >= 0) {
        if (typeof model.setPositionHandlingPlaceholder === 'function') {
          model.setPositionHandlingPlaceholder(endOffset);
        } else {
          model.position = endOffset;
        }
      }
    }
  } catch {
    // Graceful no-op if MathLive internal model layout differs
  }
}

export type VisualMathCommand =
  | 'deleteBackward'
  | 'deleteForward'
  | 'moveToPreviousChar'
  | 'moveToNextChar'
  | 'moveToNextPlaceholder'
  | 'moveToPreviousPlaceholder'
  | 'selectAll'
  | 'undo'
  | 'redo';

export interface VisualMathFieldHandle {
  focus: () => void;
  insertVisual: (template: string, hasPlaceholders: boolean) => void;
  executeCommand: (command: VisualMathCommand) => void;
  executeStructureCommand: (command: StructureCommand) => boolean;
  setEnvironment: (env: MatrixEnvName) => boolean;
  toggleVirtualKeyboard: () => boolean;
}

interface VisualMathFieldProps {
  value: string;
  onChange: (nextLatex: string) => void;
  onFocusField?: () => void;
  onCommitExit?: () => void;
  onVirtualKeyboardVisibilityChange?: (visible: boolean) => void;
  onStructureContextChange?: (context: VisualStructureContext | null) => void;
  autoFocus?: boolean;
  compact?: boolean;
  placeholder?: string;
}

const VisualMathField = forwardRef<VisualMathFieldHandle, VisualMathFieldProps>(
  (
    {
      value,
      onChange,
      onFocusField,
      onCommitExit,
      onVirtualKeyboardVisibilityChange,
      onStructureContextChange,
      autoFocus = false,
      compact = false,
      placeholder,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const mfRef = useRef<MathfieldElement | null>(null);
    const lastEmittedCleanRef = useRef<string>(value);
    const lastStructureKeyRef = useRef<string>('none');
    const onChangeRef = useRef(onChange);
    const onFocusFieldRef = useRef(onFocusField);
    const onCommitExitRef = useRef(onCommitExit);
    const onVirtualKeyboardVisibilityChangeRef = useRef(
      onVirtualKeyboardVisibilityChange
    );
    const onStructureContextChangeRef = useRef(onStructureContextChange);

    onChangeRef.current = onChange;
    onFocusFieldRef.current = onFocusField;
    onCommitExitRef.current = onCommitExit;
    onVirtualKeyboardVisibilityChangeRef.current =
      onVirtualKeyboardVisibilityChange;
    onStructureContextChangeRef.current = onStructureContextChange;

    const emitStructureContext = (mf: MathfieldElement | null) => {
      const nextCtx = mf ? readActiveStructure(mf) : null;
      const nextKey = getStructureKey(nextCtx);
      if (nextKey !== lastStructureKeyRef.current) {
        lastStructureKeyRef.current = nextKey;
        onStructureContextChangeRef.current?.(nextCtx);
      }
    };

    useEffect(() => {
      ensureMathliveConfigured();
      const host = hostRef.current;
      if (!host) return;

      const mf = new MathfieldElement();
      mf.className = compact ? 'nabla-math-field nabla-math-field-compact' : 'nabla-math-field';
      mf.setAttribute('aria-label', 'Visual interactive math editor');
      mf.setAttribute('math-virtual-keyboard-policy', 'manual');
      mf.setAttribute('tabindex', '0');
      if (placeholder) {
        mf.setAttribute('content-placeholder', placeholder);
      }

      // Mount into DOM first so MathfieldElement's connectedCallback initializes its internal mathfield
      host.replaceChildren(mf);
      mfRef.current = mf;

      // Style active placeholder boxes & selections inside MathLive's Shadow DOM so
      // clicking a box inside a formula gives crisp, unmistakable active feedback,
      // and ensure wide formulas never wrap and expand smoothly for horizontal scrolling.
      if (mf.shadowRoot && !mf.shadowRoot.querySelector('style[data-nabla-math-ui]')) {
        const styleEl = document.createElement('style');
        styleEl.setAttribute('data-nabla-math-ui', 'true');
        styleEl.textContent = `
          .ML__container {
            width: auto !important;
            min-width: 100%;
            justify-content: safe center !important;
          }
          .ML__content {
            overflow: visible !important;
            white-space: nowrap !important;
            width: auto !important;
            justify-content: safe center !important;
          }
          .ML__base {
            white-space: nowrap !important;
          }
          .ML__placeholder {
            display: inline-block;
            padding: 0 2px;
            border-radius: 4px;
            transition: background-color 120ms ease, box-shadow 120ms ease, color 120ms ease;
          }
          .ML__focused .ML__selected .ML__placeholder,
          .ML__focused .ML__placeholder.ML__selected {
            color: var(--folio-accent, #2563eb) !important;
            background-color: var(--selection-background-color, rgba(37, 99, 235, 0.24));
            box-shadow: 0 0 0 1.5px var(--folio-accent, #2563eb);
            border-radius: 4px;
            opacity: 1 !important;
          }
          .ML__focused .ML__selection {
            border-radius: 4px;
            box-shadow: inset 0 0 0 1px var(--folio-accent, #2563eb);
          }
          .ML__focused .ML__contains-highlight {
            border-radius: 4px;
          }
        `;
        mf.shadowRoot.appendChild(styleEl);
      }

      mf.mathVirtualKeyboardPolicy = 'manual';
      mf.environmentPopoverPolicy = 'off';
      mf.readOnly = false;
      mf.smartFence = true;
      mf.smartSuperscript = true;
      mf.removeExtraneousParentheses = false;
      mf.menuItems = [];
      mf.setValue(value, { silenceNotifications: true });
      lastEmittedCleanRef.current = value;

      const syncLatexOut = () => {
        if (!mf.isConnected) return;
        const cleanLatex = mf.getValue('latex-without-placeholders');
        if (cleanLatex !== lastEmittedCleanRef.current) {
          lastEmittedCleanRef.current = cleanLatex;
          onChangeRef.current(cleanLatex);
        }
      };

      // Enable native soft-keyboard input & reliable mobile Backspace on MathLive's hidden keyboard sink
      const keyboardSink = mf.shadowRoot?.querySelector<HTMLElement>(
        '[part="keyboard-sink"]'
      );
      const handleSinkBeforeInput = (ev: InputEvent) => {
        if (ev.inputType === 'deleteContentBackward') {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          mf.executeCommand('deleteBackward');
          syncLatexOut();
        } else if (ev.inputType === 'deleteContentForward') {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          mf.executeCommand('deleteForward');
          syncLatexOut();
        }
      };
      if (keyboardSink) {
        keyboardSink.setAttribute('inputmode', 'text');
        keyboardSink.addEventListener(
          'beforeinput',
          handleSinkBeforeInput as EventListener,
          { capture: true }
        );
      }

      const scrollCaretIntoView = () => {
        requestAnimationFrame(() => {
          if (!mf.isConnected || !mf.shadowRoot) return;
          const activeEl = mf.shadowRoot.querySelector<HTMLElement>(
            '.ML__caret, .ML__selected, .ML__selection'
          );
          activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
      };

      const handleInput = () => {
        if (!mf.isConnected) return;
        const cleanLatex = mf.getValue('latex-without-placeholders');
        lastEmittedCleanRef.current = cleanLatex;
        onChangeRef.current(cleanLatex);
        emitStructureContext(mf);
        scrollCaretIntoView();
      };

      const handleSelectionChange = () => {
        if (!mf.isConnected) return;
        emitStructureContext(mf);
        if (mf.hasFocus()) {
          scrollCaretIntoView();
        }
      };

      const handleFocus = () => {
        onFocusFieldRef.current?.();
        emitStructureContext(mf);
      };

      const handlePointerDown = () => {
        onFocusFieldRef.current?.();
        requestAnimationFrame(() => emitStructureContext(mf));
      };

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
          e.preventDefault();
          e.stopPropagation();
          onCommitExitRef.current?.();
          return;
        }
        // Shift+Enter adds a new row/case only when caret is inside a tabular environment
        if (e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          if (readActiveStructure(mf)) {
            let added = false;
            try {
              added = Boolean(mf.executeCommand('addRowAfter'));
            } catch {
              added = false;
            }
            if (added) {
              e.preventDefault();
              e.stopPropagation();
              syncLatexOut();
              emitStructureContext(mf);
              scrollCaretIntoView();
              return;
            }
          }
        }
        // Keep outer Markdown editor shortcuts (like Cmd/Ctrl+A, Cmd/Ctrl+Z, or container key handlers)
        // from stealing keystrokes while editing inside the visual math field.
        e.stopPropagation();
      };

      const handleVirtualKeyboardToggle = () => {
        const visible = Boolean(window.mathVirtualKeyboard?.visible);
        onVirtualKeyboardVisibilityChangeRef.current?.(visible);
      };

      mf.addEventListener('input', handleInput);
      mf.addEventListener('selection-change', handleSelectionChange);
      mf.addEventListener('focus', handleFocus);
      mf.addEventListener('focusin', handleFocus);
      mf.addEventListener('pointerdown', handlePointerDown);
      mf.addEventListener('keydown', handleKeyDown);
      window.mathVirtualKeyboard?.addEventListener(
        'geometrychange',
        handleVirtualKeyboardToggle
      );

      let autoFocusFrame: number | null = null;
      if (autoFocus) {
        autoFocusFrame = requestAnimationFrame(() => {
          autoFocusFrame = null;
          if (!mf.isConnected) return;
          const activeTag = document.activeElement?.tagName?.toLowerCase();
          if (activeTag === 'textarea' || activeTag === 'input') return;
          mf.focus();
          onFocusFieldRef.current?.();
        });
      }

      return () => {
        if (autoFocusFrame !== null) {
          cancelAnimationFrame(autoFocusFrame);
        }
        if (keyboardSink) {
          keyboardSink.removeEventListener(
            'beforeinput',
            handleSinkBeforeInput as EventListener,
            { capture: true }
          );
        }
        mf.removeEventListener('input', handleInput);
        mf.removeEventListener('selection-change', handleSelectionChange);
        mf.removeEventListener('focus', handleFocus);
        mf.removeEventListener('focusin', handleFocus);
        mf.removeEventListener('pointerdown', handlePointerDown);
        mf.removeEventListener('keydown', handleKeyDown);
        window.mathVirtualKeyboard?.removeEventListener(
          'geometrychange',
          handleVirtualKeyboardToggle
        );
        if (window.mathVirtualKeyboard?.visible) {
          window.mathVirtualKeyboard.hide();
          onVirtualKeyboardVisibilityChangeRef.current?.(false);
        }
        if (mfRef.current === mf) {
          mfRef.current = null;
        }
        lastStructureKeyRef.current = 'none';
        onStructureContextChangeRef.current?.(null);
        mf.remove();
      };
      // Mount once per editing session; value changes are synced in the effect below
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync external LaTeX edits (source textarea, quick fixes, undo/redo) into MathLive
    // without disturbing active placeholder boxes during visual editing
    useEffect(() => {
      const mf = mfRef.current;
      if (!mf || !mf.isConnected) return;
      if (value === lastEmittedCleanRef.current) return;
      lastEmittedCleanRef.current = value;
      mf.setValue(value, { silenceNotifications: true });
      emitStructureContext(mf);
    }, [value]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          const mf = mfRef.current;
          if (!mf || !mf.isConnected) return;
          mf.focus();
          onFocusFieldRef.current?.();
        },
        insertVisual: (template: string, hasPlaceholders: boolean) => {
          const mf = mfRef.current;
          if (!mf || !mf.isConnected) return;
          mf.focus();
          mf.insert(template, {
            format: 'latex',
            focus: true,
            selectionMode: hasPlaceholders ? 'placeholder' : 'after',
            scrollIntoView: true,
          });
          const cleanLatex = mf.getValue('latex-without-placeholders');
          lastEmittedCleanRef.current = cleanLatex;
          onChangeRef.current(cleanLatex);
          emitStructureContext(mf);
          onFocusFieldRef.current?.();
        },
        executeCommand: (command: VisualMathCommand) => {
          const mf = mfRef.current;
          if (!mf || !mf.isConnected) return;
          if (!mf.hasFocus()) {
            mf.focus();
          }
          try {
            mf.executeCommand(command);
          } catch {
            return;
          }
          const cleanLatex = mf.getValue('latex-without-placeholders');
          if (cleanLatex !== lastEmittedCleanRef.current) {
            lastEmittedCleanRef.current = cleanLatex;
            onChangeRef.current(cleanLatex);
          }
          emitStructureContext(mf);
          onFocusFieldRef.current?.();
        },
        executeStructureCommand: (command: StructureCommand) => {
          const mf = mfRef.current;
          if (!mf || !mf.isConnected) return false;
          if (!mf.hasFocus()) {
            mf.focus();
          }
          const ctx = readActiveStructure(mf);
          if (!ctx) {
            emitStructureContext(mf);
            return false;
          }
          if (command === 'removeRow' && ctx.rowCount <= 1) return false;
          if (
            (command === 'addColumnAfter' ||
              command === 'addColumnBefore' ||
              command === 'removeColumn') &&
            !ctx.supportsColumns
          ) {
            return false;
          }
          if (command === 'removeColumn' && ctx.colCount <= 1) return false;

          let handled = false;
          try {
            handled = Boolean(mf.executeCommand(command));
          } catch {
            return false;
          }
          if (!handled) {
            emitStructureContext(mf);
            return false;
          }

          if (command === 'addColumnAfter' || command === 'addColumnBefore') {
            populateAddedColumnPlaceholders(mf);
          }

          const cleanLatex = mf.getValue('latex-without-placeholders');
          if (cleanLatex !== lastEmittedCleanRef.current) {
            lastEmittedCleanRef.current = cleanLatex;
            onChangeRef.current(cleanLatex);
          }
          emitStructureContext(mf);
          onFocusFieldRef.current?.();
          requestAnimationFrame(() => {
            if (!mf.isConnected || !mf.shadowRoot) return;
            const activeEl = mf.shadowRoot.querySelector<HTMLElement>(
              '.ML__caret, .ML__selected, .ML__selection'
            );
            activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          });
          return true;
        },
        setEnvironment: (env: MatrixEnvName) => {
          const mf = mfRef.current;
          if (!mf || !mf.isConnected) return false;
          if (!mf.hasFocus()) {
            mf.focus();
          }
          const ctx = readActiveStructure(mf);
          if (!ctx || ctx.kind !== 'matrix') {
            emitStructureContext(mf);
            return false;
          }
          let handled = false;
          try {
            handled = Boolean(mf.executeCommand(['setEnvironment', env]));
          } catch {
            return false;
          }
          if (!handled) {
            emitStructureContext(mf);
            return false;
          }
          const cleanLatex = mf.getValue('latex-without-placeholders');
          if (cleanLatex !== lastEmittedCleanRef.current) {
            lastEmittedCleanRef.current = cleanLatex;
            onChangeRef.current(cleanLatex);
          }
          emitStructureContext(mf);
          onFocusFieldRef.current?.();
          return true;
        },
        toggleVirtualKeyboard: () => {
          const mf = mfRef.current;
          const vk = window.mathVirtualKeyboard;
          if (!mf || !mf.isConnected || !vk) return false;
          if (vk.visible) {
            vk.hide();
            onVirtualKeyboardVisibilityChangeRef.current?.(false);
            return false;
          }
          mf.focus();
          vk.show({ animate: true });
          onFocusFieldRef.current?.();
          onVirtualKeyboardVisibilityChangeRef.current?.(true);
          return true;
        },
      }),
      []
    );

    return (
      <div
        ref={hostRef}
        onPointerDown={(e) => {
          // Prevent LiveMarkdownEditor's container pointer-drag handler from hijacking math clicks
          e.stopPropagation();
        }}
        onMouseDown={(e) => {
          // Clicking the padding outside <math-field> should focus the math field directly
          // without moving focus to outer tabIndex=-1 containers during MathLive's focus settle window
          if (e.target === hostRef.current) {
            e.preventDefault();
            mfRef.current?.focus();
            onFocusFieldRef.current?.();
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.target === hostRef.current) {
            mfRef.current?.focus();
            onFocusFieldRef.current?.();
          }
        }}
        className={`w-max min-w-full flex items-center justify-center ${
          compact ? 'min-h-[44px]' : 'min-h-[54px]'
        } cursor-text`}
      />
    );
  }
);

VisualMathField.displayName = 'VisualMathField';

export default VisualMathField;
