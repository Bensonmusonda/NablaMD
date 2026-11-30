import { CSSProperties, useEffect, useRef, useState } from 'react';

interface VisualViewportKeyboardState {
  isKeyboardOpen: boolean;
  shellStyle: CSSProperties | undefined;
}

const INITIAL_STATE: VisualViewportKeyboardState = {
  isKeyboardOpen: false,
  shellStyle: undefined,
};

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'MATH-FIELD') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest('[contenteditable="true"]'));
}

/**
 * Keeps the full-viewport editor shell, bottom quick-insert toolbar, and floating
 * controls flush above the on-screen software keyboard across mobile browsers:
 *
 * - On Android Chrome/Chromium with `interactive-widget=resizes-content`, the layout
 *   viewport itself resizes to sit above the keyboard (`shellStyle` stays undefined
 *   and `h-full` fills the resized viewport naturally).
 * - On iOS/iPadOS Safari (which ignores `interactive-widget=resizes-content` and
 *   shrinks only `window.visualViewport`), this pins `.nabla-app-shell` to the exact
 *   visual viewport rect (`top: offsetTop`, `height: visualViewport.height`) and
 *   publishes `--nabla-keyboard-offset` on `:root` for fixed overlays.
 */
export function useVisualViewportKeyboard(): VisualViewportKeyboardState {
  const [state, setState] = useState<VisualViewportKeyboardState>(INITIAL_STATE);
  const maxHeightRef = useRef<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const rootStyle = document.documentElement.style;
    let rafId: number | null = null;
    let delayedTimerId: number | null = null;

    const update = () => {
      const layoutWidth = window.innerWidth;
      const layoutHeight = window.innerHeight;

      // Reset baseline max height on orientation change / significant width change
      if (Math.abs(layoutWidth - maxHeightRef.current.width) > 40) {
        maxHeightRef.current = { width: layoutWidth, height: layoutHeight };
      } else if (layoutHeight > maxHeightRef.current.height) {
        maxHeightRef.current.height = layoutHeight;
      }

      const activeEditable = isEditableElement(document.activeElement);

      if (!vv) {
        const resizedByKeyboard =
          activeEditable && maxHeightRef.current.height - layoutHeight > 120;
        rootStyle.setProperty('--nabla-keyboard-offset', '0px');
        setState((prev) =>
          prev.isKeyboardOpen === resizedByKeyboard && prev.shellStyle === undefined
            ? prev
            : { isKeyboardOpen: resizedByKeyboard, shellStyle: undefined }
        );
        return;
      }

      // Ignore pinch-zoomed viewports so user zoom never distorts the app shell
      if (vv.scale > 1.02) {
        rootStyle.setProperty('--nabla-keyboard-offset', '0px');
        setState((prev) =>
          !prev.isKeyboardOpen && prev.shellStyle === undefined ? prev : INITIAL_STATE
        );
        return;
      }

      const vvHeight = Math.round(vv.height);
      const vvOffsetTop = Math.max(0, Math.round(vv.offsetTop));
      const heightDiff = Math.max(0, Math.round(layoutHeight - vvHeight));
      const bottomInset = Math.max(0, Math.round(layoutHeight - (vvOffsetTop + vvHeight)));

      // iOS / non-resizing layout viewport: visualViewport is smaller than layout viewport
      // or Safari scrolled the visual viewport vertically to keep the focused line visible
      const needsVisualViewportPin =
        heightDiff > 80 || (vvOffsetTop > 1 && activeEditable);

      // Android with interactive-widget=resizes-content shrinks window.innerHeight directly
      const layoutShrunkByKeyboard =
        activeEditable && maxHeightRef.current.height - vvHeight > 120;

      const isKeyboardOpen = needsVisualViewportPin || layoutShrunkByKeyboard;

      rootStyle.setProperty(
        '--nabla-keyboard-offset',
        needsVisualViewportPin ? `${bottomInset}px` : '0px'
      );

      setState((prev) => {
        if (!needsVisualViewportPin) {
          if (prev.isKeyboardOpen === isKeyboardOpen && prev.shellStyle === undefined) {
            return prev;
          }
          return { isKeyboardOpen, shellStyle: undefined };
        }

        const nextTop = `${vvOffsetTop}px`;
        const nextHeight = `${vvHeight}px`;
        if (
          prev.isKeyboardOpen === isKeyboardOpen &&
          prev.shellStyle?.position === 'fixed' &&
          prev.shellStyle?.top === nextTop &&
          prev.shellStyle?.height === nextHeight
        ) {
          return prev;
        }

        return {
          isKeyboardOpen,
          shellStyle: {
            position: 'fixed',
            top: nextTop,
            left: 0,
            right: 0,
            height: nextHeight,
          },
        };
      });
    };

    const scheduleUpdate = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        update();
      });
    };

    const handleFocusChange = () => {
      scheduleUpdate();
      if (delayedTimerId !== null) window.clearTimeout(delayedTimerId);
      delayedTimerId = window.setTimeout(() => {
        delayedTimerId = null;
        update();
      }, 150);
    };

    update();
    vv?.addEventListener('resize', scheduleUpdate);
    vv?.addEventListener('scroll', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('orientationchange', handleFocusChange);
    document.addEventListener('focusin', handleFocusChange);
    document.addEventListener('focusout', handleFocusChange);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (delayedTimerId !== null) window.clearTimeout(delayedTimerId);
      vv?.removeEventListener('resize', scheduleUpdate);
      vv?.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('orientationchange', handleFocusChange);
      document.removeEventListener('focusin', handleFocusChange);
      document.removeEventListener('focusout', handleFocusChange);
      rootStyle.removeProperty('--nabla-keyboard-offset');
    };
  }, []);

  return state;
}
