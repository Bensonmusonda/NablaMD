import { useEffect, useRef } from 'react';
import { createNoteVersionSnapshot } from '../lib/noteVersions';

const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000; // At most once per 10 minutes of editing
const AUTO_SNAPSHOT_IDLE_MS = 4_000; // Wait 4s after last keystroke before flushing & saving
const MIN_MEANINGFUL_CHAR_DELTA = 40;
const MIN_MEANINGFUL_LINE_DELTA = 2;

interface DocAutoState {
  baselineContent: string;
  lastSnapshotAt: number;
  inFlight: boolean;
}

function isMeaningfulContentChange(previous: string, current: string): boolean {
  if (previous === current) return false;

  const lengthDelta = Math.abs(current.length - previous.length);
  if (lengthDelta >= MIN_MEANINGFUL_CHAR_DELTA) return true;

  const prevLines = previous.split('\n').length;
  const currLines = current.split('\n').length;
  if (Math.abs(currLines - prevLines) >= MIN_MEANINGFUL_LINE_DELTA) return true;

  // Measure actual changed span via shared prefix + suffix so edits that replace text
  // without changing overall length still count as meaningful.
  const minLen = Math.min(previous.length, current.length);
  let prefix = 0;
  while (prefix < minLen && previous.charCodeAt(prefix) === current.charCodeAt(prefix)) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    previous.charCodeAt(previous.length - 1 - suffix) ===
      current.charCodeAt(current.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const changedChars = Math.max(previous.length, current.length) - prefix - suffix;
  return changedChars >= MIN_MEANINGFUL_CHAR_DELTA;
}

/**
 * Automatically creates a server-side 'auto' version snapshot at most once per
 * 10 minutes of active editing when a note's content has changed meaningfully.
 */
export function useAutoVersionSnapshot(params: {
  enabled: boolean;
  docId: string | undefined;
  content: string | undefined;
  flushDocumentNow: (docId: string) => Promise<void>;
}): void {
  const { enabled, docId, content, flushDocumentNow } = params;
  const stateByDocRef = useRef<Map<string, DocAutoState>>(new Map());
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (!enabled || !docId || typeof content !== 'string') {
      return;
    }

    const now = Date.now();
    let docState = stateByDocRef.current.get(docId);
    if (!docState) {
      docState = {
        baselineContent: content,
        lastSnapshotAt: now,
        inFlight: false,
      };
      stateByDocRef.current.set(docId, docState);
      return;
    }

    if (!isMeaningfulContentChange(docState.baselineContent, content)) {
      return;
    }

    const elapsed = now - docState.lastSnapshotAt;
    const waitMs =
      elapsed >= AUTO_SNAPSHOT_INTERVAL_MS
        ? AUTO_SNAPSHOT_IDLE_MS
        : Math.max(AUTO_SNAPSHOT_IDLE_MS, AUTO_SNAPSHOT_INTERVAL_MS - elapsed);

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const latestState = stateByDocRef.current.get(docId);
      if (!latestState || latestState.inFlight) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      latestState.inFlight = true;
      void (async () => {
        try {
          await flushDocumentNow(docId);
          await createNoteVersionSnapshot(docId, 'auto');
          latestState.baselineContent = content;
          latestState.lastSnapshotAt = Date.now();
        } catch {
          // Auto-snapshots are silent background helpers; update timestamp to avoid hot-looping
          // when offline, rate-limited, or at a pinned-only cap.
          latestState.lastSnapshotAt = Date.now();
        } finally {
          latestState.inFlight = false;
        }
      })();
    }, waitMs);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [content, docId, enabled, flushDocumentNow]);
}
