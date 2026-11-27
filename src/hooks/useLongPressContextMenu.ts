import React, { useCallback, useEffect, useRef } from 'react';

interface UseLongPressOptions<T> {
  delay?: number;
  moveThreshold?: number;
  shouldIgnore?: (e: React.TouchEvent) => boolean;
  onLongPress: (payload: T, position: { x: number; y: number }, target: HTMLElement | null) => void;
}

export function useLongPressContextMenu<T>({
  delay = 420,
  moveThreshold = 8,
  shouldIgnore,
  onLongPress,
}: UseLongPressOptions<T>) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const onTouchStart = useCallback(
    (e: React.TouchEvent, payload: T) => {
      if (e.touches.length !== 1) return;
      if (shouldIgnore && shouldIgnore(e)) return;

      const touch = e.touches[0];
      const target = e.currentTarget as HTMLElement | null;
      const pos = { x: touch.clientX, y: touch.clientY };

      clearTimer();
      startPosRef.current = pos;

      timerRef.current = window.setTimeout(() => {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 420);

        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(12);
        }

        onLongPress(payload, pos, target);
        clearTimer();
      }, delay);
    },
    [clearTimer, delay, onLongPress, shouldIgnore]
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!startPosRef.current || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startPosRef.current.x;
      const dy = touch.clientY - startPosRef.current.y;
      if (dx * dx + dy * dy > moveThreshold * moveThreshold) {
        clearTimer();
      }
    },
    [clearTimer, moveThreshold]
  );

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: clearTimer,
    onTouchCancel: clearTimer,
    clearTimer,
    suppressNextClickRef,
  };
}
