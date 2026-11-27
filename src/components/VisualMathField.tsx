import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { MathfieldElement } from 'mathlive';

// Configure MathLive globally once: reuse already-loaded KaTeX fonts & stay silent offline
let mathliveConfigured = false;
function ensureMathliveConfigured() {
  if (mathliveConfigured) return;
  mathliveConfigured = true;
  MathfieldElement.fontsDirectory = null;
  MathfieldElement.soundsDirectory = null;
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
  toggleVirtualKeyboard: () => boolean;
}

interface VisualMathFieldProps {
  value: string;
  onChange: (nextLatex: string) => void;
  onFocusField?: () => void;
  onCommitExit?: () => void;
  onVirtualKeyboardVisibilityChange?: (visible: boolean) => void;
  autoFocus?: boolean;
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
      autoFocus = false,
      placeholder,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const mfRef = useRef<MathfieldElement | null>(null);
    const lastEmittedCleanRef = useRef<string>(value);
    const onChangeRef = useRef(onChange);
    const onFocusFieldRef = useRef(onFocusField);
    const onCommitExitRef = useRef(onCommitExit);
    const onVirtualKeyboardVisibilityChangeRef = useRef(
      onVirtualKeyboardVisibilityChange
    );

    onChangeRef.current = onChange;
    onFocusFieldRef.current = onFocusField;
    onCommitExitRef.current = onCommitExit;
    onVirtualKeyboardVisibilityChangeRef.current =
      onVirtualKeyboardVisibilityChange;

    useEffect(() => {
      ensureMathliveConfigured();
      const host = hostRef.current;
      if (!host) return;

      const mf = new MathfieldElement();
      mf.className = 'nabla-math-field';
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
      // clicking a box inside a formula gives crisp, unmistakable active feedback.
      if (mf.shadowRoot && !mf.shadowRoot.querySelector('style[data-nabla-math-ui]')) {
        const styleEl = document.createElement('style');
        styleEl.setAttribute('data-nabla-math-ui', 'true');
        styleEl.textContent = `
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

      const handleInput = () => {
        if (!mf.isConnected) return;
        const cleanLatex = mf.getValue('latex-without-placeholders');
        lastEmittedCleanRef.current = cleanLatex;
        onChangeRef.current(cleanLatex);
      };

      const handleFocus = () => {
        onFocusFieldRef.current?.();
      };

      const handlePointerDown = () => {
        onFocusFieldRef.current?.();
      };

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
          e.preventDefault();
          e.stopPropagation();
          onCommitExitRef.current?.();
          return;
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
          onFocusFieldRef.current?.();
        },
        executeCommand: (command: VisualMathCommand) => {
          const mf = mfRef.current;
          if (!mf || !mf.isConnected) return;
          if (!mf.hasFocus()) {
            mf.focus();
          }
          mf.executeCommand(command);
          const cleanLatex = mf.getValue('latex-without-placeholders');
          if (cleanLatex !== lastEmittedCleanRef.current) {
            lastEmittedCleanRef.current = cleanLatex;
            onChangeRef.current(cleanLatex);
          }
          onFocusFieldRef.current?.();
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
        className="w-full flex items-center justify-center min-h-[54px] cursor-text"
      />
    );
  }
);

VisualMathField.displayName = 'VisualMathField';

export default VisualMathField;
