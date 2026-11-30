import { useCallback, useEffect, useRef } from 'react';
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

export interface AutoSnapshotCaptureResult {
  ok: boolean;
  skipped?: boolean;
  warning?: string;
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
 * Automatically creates a server-side 'auto' version snapshot when a note's content
 * changes meaningfully (>= 40 changed chars or >= 2 line delta) and typing pauses for 4s.
 * The first meaningful edit in a session snapshots after 4s idle; subsequent auto
 * snapshots for the same note are throttled to at most once every 10 minutes.
 *
 * Also returns `captureAutoSnapshotNow` for explicit pre-AI-edit snapshots (bypassing the
 * 10-minute throttle for that call only, while remaining evictable, unpinned, and hash-deduped).
 */
export function useAutoVersionSnapshot(params: {
  enabled: boolean;
  docId: string | undefined;
  content: string | undefined;
  flushDocumentNow: (docId: string) => Promise<void>;
  baselineResetTick?: number;
}): {
  captureAutoSnapshotNow: (targetDocId: string) => Promise<AutoSnapshotCaptureResult>;
} {
  const { enabled, docId, content, flushDocumentNow, baselineResetTick = 0 } = params;
  const stateByDocRef = useRef<Map<string, DocAutoState>>(new Map());
  const lastResetTickRef = useRef<number>(baselineResetTick);
  const timerRef = useRef<number | null>(null);
  const latestDocRef = useRef<{ docId: string | undefined; content: string | undefined }>({
    docId,
    content,
  });
  latestDocRef.current = { docId, content };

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

    if (baselineResetTick !== lastResetTickRef.current) {
      lastResetTickRef.current = baselineResetTick;
      if (docState) {
        docState.baselineContent = content;
        return;
      }
    }

    if (!docState) {
      docState = {
        baselineContent: content,
        lastSnapshotAt: 0,
        inFlight: false,
      };
      stateByDocRef.current.set(docId, docState);
      return;
    }

    if (!isMeaningfulContentChange(docState.baselineContent, content)) {
      return;
    }

    const elapsed = docState.lastSnapshotAt === 0 ? AUTO_SNAPSHOT_INTERVAL_MS : now - docState.lastSnapshotAt;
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
  }, [baselineResetTick, content, docId, enabled, flushDocumentNow]);

  const captureAutoSnapshotNow = useCallback(
    async (targetDocId: string): Promise<AutoSnapshotCaptureResult> => {
      if (!targetDocId) {
        return { ok: false, warning: 'Could not save a version snapshot before applying.' };
      }
      if (!enabled || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return {
          ok: false,
          warning: 'Offline — backup version skipped before applying edit.',
        };
      }

      let docState = stateByDocRef.current.get(targetDocId);
      if (!docState) {
        docState = {
          baselineContent:
            latestDocRef.current.docId === targetDocId ? (latestDocRef.current.content ?? '') : '',
          lastSnapshotAt: 0,
          inFlight: false,
        };
        stateByDocRef.current.set(targetDocId, docState);
      }

      const snapshotContent =
        latestDocRef.current.docId === targetDocId
          ? (latestDocRef.current.content ?? docState.baselineContent)
          : docState.baselineContent;

      docState.inFlight = true;
      try {
        await flushDocumentNow(targetDocId);
        const res = await createNoteVersionSnapshot(targetDocId, 'auto');
        docState.baselineContent = snapshotContent;
        docState.lastSnapshotAt = Date.now();
        return { ok: true, skipped: res.skipped };
      } catch {
        return {
          ok: false,
          warning: 'Could not save a backup version before applying — edit still allowed.',
        };
      } finally {
        docState.inFlight = false;
      }
    },
    [enabled, flushDocumentNow]
  );

  return { captureAutoSnapshotNow };
}
