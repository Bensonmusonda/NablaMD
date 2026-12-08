import type { EditorSelectionSnapshot } from '../components/editor/types';
import {
  ALLOWED_EDIT_ACTION_TYPES,
  applyEditToText,
  containsTargetText,
  findContainingBlockBounds,
  findExactOnce,
  findTargetOnce,
  MULTIPLE_MATCHES_ERROR_MESSAGE,
  NOTE_CHANGED_ERROR_MESSAGE,
  OUTSIDE_SELECTION_ERROR_MESSAGE,
  parseMarkdownBlockSpans,
  TARGET_NOT_FOUND_DROP_REASON,
  validateEditResult,
  type AiEditActionType,
  type AiEditProposalPayload,
  type AiNoteEdit,
  type AppendEdit,
  type ApplyEditFailureReason,
  type ApplyEditResult,
  type ContainingBlockBounds,
  type ContainingBlockOptions,
  type DroppedEditDetail,
  type ExactOnceMatchResult,
  type InsertAfterEdit,
  type InsertBeforeEdit,
  type MarkdownBlockKind,
  type ParsedBlockSpan,
  type ReplaceTextEdit,
  type TextRange,
  type ValidateEditResultOutcome,
} from '../../shared/aiEdits';

export {
  ALLOWED_EDIT_ACTION_TYPES,
  applyEditToText,
  containsTargetText,
  findContainingBlockBounds,
  findExactOnce,
  findTargetOnce,
  MULTIPLE_MATCHES_ERROR_MESSAGE,
  NOTE_CHANGED_ERROR_MESSAGE,
  OUTSIDE_SELECTION_ERROR_MESSAGE,
  parseMarkdownBlockSpans,
  TARGET_NOT_FOUND_DROP_REASON,
  validateEditResult,
  type AiEditActionType,
  type AiEditProposalPayload,
  type AiNoteEdit,
  type AppendEdit,
  type ApplyEditFailureReason,
  type ApplyEditResult,
  type ContainingBlockBounds,
  type ContainingBlockOptions,
  type DroppedEditDetail,
  type ExactOnceMatchResult,
  type InsertAfterEdit,
  type InsertBeforeEdit,
  type MarkdownBlockKind,
  type ParsedBlockSpan,
  type ReplaceTextEdit,
  type TextRange,
  type ValidateEditResultOutcome,
};

/**
 * Resolves a pinned editor selection snapshot into an exact character range
 * `[start, end)` within `content` so selection-scoped AI edits can verify
 * at accept time that changes stay strictly inside the originally pinned range.
 */
export function resolvePinnedSelectionRange(
  content: string,
  snapshot: EditorSelectionSnapshot | null
): TextRange | null {
  if (!snapshot || !snapshot.text) return null;

  if (snapshot.rawRange) {
    const { start, end } = snapshot.rawRange;
    if (
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      end >= start &&
      end <= content.length &&
      content.slice(start, end) === snapshot.text
    ) {
      return { start, end };
    }
  }

  if (snapshot.liveLine) {
    const lines = content.split('\n');
    const targetLineIdx = snapshot.liveLine.startLine;
    if (targetLineIdx >= 0 && targetLineIdx < lines.length) {
      let lineStartOffset = 0;
      for (let i = 0; i < targetLineIdx; i += 1) {
        lineStartOffset += lines[i].length + 1;
      }
      const rawLine = lines[targetLineIdx];
      const prefixLen = snapshot.liveLine.hasDomPrefix
        ? 0
        : Math.max(0, rawLine.length - snapshot.liveLine.fullLineDomMd.length);
      const candidateStart = lineStartOffset + prefixLen + snapshot.liveLine.startMdOffset;
      const candidateEnd = candidateStart + snapshot.text.length;
      if (
        candidateStart >= lineStartOffset &&
        candidateEnd <= lineStartOffset + rawLine.length &&
        content.slice(candidateStart, candidateEnd) === snapshot.text
      ) {
        return { start: candidateStart, end: candidateEnd };
      }

      const lineMatch = findExactOnce(rawLine, snapshot.text);
      if (lineMatch.ok) {
        return {
          start: lineStartOffset + lineMatch.start,
          end: lineStartOffset + lineMatch.end,
        };
      }
    }
  }

  const unique = findExactOnce(content, snapshot.text);
  if (unique.ok) {
    return { start: unique.start, end: unique.end };
  }

  return null;
}

export interface InlineDiffSegment {
  type: 'equal' | 'delete' | 'insert';
  text: string;
}

function tokenizeForDiff(text: string): string[] {
  // Split into word, whitespace, and punctuation tokens without RegExp on user input
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n') {
      tokens.push('\n');
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      let j = i + 1;
      while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j += 1;
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }
    const isWordChar = (c: string) =>
      (c >= 'a' && c <= 'z') ||
      (c >= 'A' && c <= 'Z') ||
      (c >= '0' && c <= '9') ||
      c === '_' ||
      c.charCodeAt(0) > 127;

    if (isWordChar(ch)) {
      let j = i + 1;
      while (j < text.length && isWordChar(text[j])) j += 1;
      tokens.push(text.slice(i, j));
      i = j;
      continue;
    }

    tokens.push(ch);
    i += 1;
  }
  return tokens;
}

function coalesceSegments(segments: InlineDiffSegment[]): InlineDiffSegment[] {
  const merged: InlineDiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

/**
 * Computes a clean token-level inline diff between `before` and `after` for diff cards.
 * Bounded in O(N*M) memory/time with a fast prefix/suffix fallback for very large blocks.
 */
export function computeInlineDiff(before: string, after: string): InlineDiffSegment[] {
  if (before === after) {
    return before ? [{ type: 'equal', text: before }] : [];
  }
  if (!before) {
    return [{ type: 'insert', text: after }];
  }
  if (!after) {
    return [{ type: 'delete', text: before }];
  }

  const a = tokenizeForDiff(before);
  const b = tokenizeForDiff(after);

  // Strip common prefix and suffix tokens first to shrink DP table
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  const prefixText = a.slice(0, prefix).join('');
  const suffixText = suffix > 0 ? a.slice(a.length - suffix).join('') : '';

  const segments: InlineDiffSegment[] = [];
  if (prefixText) segments.push({ type: 'equal', text: prefixText });

  const MAX_DP_CELLS = 40_000;
  if (aMid.length === 0) {
    if (bMid.length > 0) segments.push({ type: 'insert', text: bMid.join('') });
  } else if (bMid.length === 0) {
    segments.push({ type: 'delete', text: aMid.join('') });
  } else if (aMid.length * bMid.length > MAX_DP_CELLS) {
    segments.push({ type: 'delete', text: aMid.join('') });
    segments.push({ type: 'insert', text: bMid.join('') });
  } else {
    const m = aMid.length;
    const n = bMid.length;
    const cols = n + 1;
    const dp = new Uint16Array((m + 1) * cols);

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (aMid[i] === bMid[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * cols + j];
          const right = dp[i * cols + (j + 1)];
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        segments.push({ type: 'equal', text: aMid[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        segments.push({ type: 'delete', text: aMid[i] });
        i += 1;
      } else {
        segments.push({ type: 'insert', text: bMid[j] });
        j += 1;
      }
    }
    while (i < m) {
      segments.push({ type: 'delete', text: aMid[i] });
      i += 1;
    }
    while (j < n) {
      segments.push({ type: 'insert', text: bMid[j] });
      j += 1;
    }
  }

  if (suffixText) segments.push({ type: 'equal', text: suffixText });

  return coalesceSegments(segments);
}

/**
 * Builds the text-only summary persisted to Firestore for an Edit-mode model turn.
 * Uses the model's `message` when present; otherwise falls back to
 * `"Proposed N edit(s)."` plus `" M skipped."` when edits were dropped.
 * Never includes edit objects, find/replace text, note content, or drop reasons.
 */
export function buildEditTurnSummaryText(params: {
  message?: string | null;
  validEditCount: number;
  droppedCount?: number;
}): string {
  const trimmedMessage = typeof params.message === 'string' ? params.message.trim() : '';
  if (trimmedMessage) {
    return trimmedMessage;
  }
  const valid = Math.max(0, Math.floor(params.validEditCount || 0));
  const dropped = Math.max(0, Math.floor(params.droppedCount || 0));
  const base = `Proposed ${valid} ${valid === 1 ? 'edit' : 'edits'}.`;
  return dropped > 0 ? `${base} ${dropped} skipped.` : base;
}

export function formatAppliedEditsNotice(appliedCount: number): string {
  const n = Math.max(0, Math.floor(appliedCount || 0));
  return `Applied ${n} ${n === 1 ? 'edit' : 'edits'}`;
}

export const ROLLBACK_CHANGED_CONFIRM_MESSAGE =
  'The note changed after these edits. Rolling back will discard those changes too.';

export type RollbackActionDecision = 'missing_note' | 'direct' | 'confirm_and_snapshot';

/**
 * Decides how to handle a Rollback click for a response:
 * - `'missing_note'` when the original note no longer exists
 * - `'confirm_and_snapshot'` when we know the post-edit note content and the note has changed since
 * - `'direct'` when the note matches the post-edit content (or no post-edit content was tracked)
 */
export function decideRollbackAction(params: {
  noteExists: boolean;
  currentContent?: string | null;
  expectedAfterContent?: string;
}): RollbackActionDecision {
  if (!params.noteExists || typeof params.currentContent !== 'string') {
    return 'missing_note';
  }
  if (
    params.expectedAfterContent !== undefined &&
    params.currentContent !== params.expectedAfterContent
  ) {
    return 'confirm_and_snapshot';
  }
  return 'direct';
}

