import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  CheckCheck,
  Copy,
  FilePlus,
  Replace,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  computeInlineDiff,
  NOTE_CHANGED_ERROR_MESSAGE,
  TARGET_NOT_FOUND_DROP_REASON,
  type AiEditActionType,
  type AiNoteEdit,
  type DroppedEditDetail,
  type TextRange,
} from '../lib/aiEdits';

export type EditCardStatus = 'pending' | 'accepted' | 'rejected' | 'stale' | 'rolled-back';

export interface EditProposalBatchState {
  docId: string;
  docTitle: string;
  scope: 'note' | 'selection';
  allowedRange?: TextRange;
  edits: AiNoteEdit[];
  dropped: number;
  dropReasons?: string[];
  droppedDetails?: DroppedEditDetail[];
  message?: string;
  refunded?: boolean;
  statuses: EditCardStatus[];
  cardErrors: Record<number, string>;
  snapshotTaken: boolean;
  snapshotWarning?: string;
  superseded: boolean;
  rolledBack?: boolean;
}

interface AiEditProposalCardsProps {
  proposal: EditProposalBatchState;
  activeDocId: string | undefined;
  canModifyActiveNote: boolean;
  isApplying: boolean;
  onAcceptEdit: (index: number) => void;
  onRejectEdit: (index: number) => void;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onCopyDroppedText?: (text: string) => void;
}

function ActionBadge({ edit, scope }: { edit: AiNoteEdit; scope: 'note' | 'selection' }) {
  if (edit.type === 'replace_text') {
    const isDelete = edit.replace.length === 0;
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <Replace className="w-3 h-3 shrink-0" />
        <span>{isDelete ? 'Delete text' : 'Replace'}</span>
      </span>
    );
  }
  if (edit.type === 'insert_after') {
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <ArrowDownToLine className="w-3 h-3 shrink-0" />
        <span>Insert after</span>
      </span>
    );
  }
  if (edit.type === 'insert_before') {
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <ArrowUpToLine className="w-3 h-3 shrink-0" />
        <span>Insert before</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
      <FilePlus className="w-3 h-3 shrink-0" />
      <span>{scope === 'selection' ? 'Append to selection' : 'Append to note'}</span>
    </span>
  );
}

function DroppedActionBadge({
  type,
  scope,
}: {
  type: AiEditActionType;
  scope: 'note' | 'selection';
}) {
  if (type === 'replace_text') {
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <Replace className="w-3 h-3 shrink-0" />
        <span>Replace</span>
      </span>
    );
  }
  if (type === 'insert_after') {
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <ArrowDownToLine className="w-3 h-3 shrink-0" />
        <span>Insert after</span>
      </span>
    );
  }
  if (type === 'insert_before') {
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <ArrowUpToLine className="w-3 h-3 shrink-0" />
        <span>Insert before</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
      <FilePlus className="w-3 h-3 shrink-0" />
      <span>{scope === 'selection' ? 'Append to selection' : 'Append to note'}</span>
    </span>
  );
}

const DroppedEditCard: React.FC<{
  detail: DroppedEditDetail;
  scope: 'note' | 'selection';
  copied: boolean;
  onCopy: () => void;
}> = ({ detail, scope, copied, onCopy }) => (
  <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.045] dark:bg-amber-500/[0.07] p-2.5 space-y-2">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <div className="flex items-center gap-2 min-w-0">
        <DroppedActionBadge type={detail.type} scope={scope} />
        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>Couldn&apos;t apply</span>
        </span>
      </div>

      {detail.text.length > 0 && (
        <button
          type="button"
          onClick={onCopy}
          className="min-h-[26px] px-2 rounded-lg bg-black/[0.05] sepia:bg-[#E4DAC6] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          {copied ? (
            <Check className="w-3 h-3 text-[var(--folio-accent)]" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      )}
    </div>

    {detail.note && (
      <p className="text-[11.5px] text-[#404040] sepia:text-[#4E3F30] dark:text-[#D4D4D8] leading-snug">
        {detail.note}
      </p>
    )}

    {detail.text.length > 0 && (
      <div className="rounded-lg bg-black/[0.03] sepia:bg-[#E7DEC9]/65 dark:bg-white/[0.04] border border-[#E5E5E2]/80 sepia:border-[#DFD5C1]/80 dark:border-[#262A35] px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.5] whitespace-pre-wrap break-words max-h-48 overflow-y-auto text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]">
        {detail.text}
      </div>
    )}

    <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-snug">
      {detail.reason || TARGET_NOT_FOUND_DROP_REASON}
    </p>
  </div>
);

const ReplaceDiffView: React.FC<{ find: string; replace: string }> = ({ find, replace }) => {
  const segments = useMemo(() => computeInlineDiff(find, replace), [find, replace]);

  return (
    <div className="space-y-1.5 font-mono text-[11.5px] leading-[1.5]">
      <div className="rounded-lg bg-rose-500/[0.07] dark:bg-rose-500/[0.12] border border-rose-500/20 px-2.5 py-1.5 whitespace-pre-wrap break-words text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]">
        <span className="select-none text-rose-600 dark:text-rose-400 font-semibold mr-1.5">−</span>
        {segments.map((seg, idx) => {
          if (seg.type === 'insert') return null;
          if (seg.type === 'delete') {
            return (
              <mark
                key={idx}
                className="rounded-xs bg-rose-500/22 dark:bg-rose-500/32 text-rose-900 dark:text-rose-100 line-through decoration-rose-500/70 px-0.5"
              >
                {seg.text}
              </mark>
            );
          }
          return <span key={idx}>{seg.text}</span>;
        })}
      </div>

      {replace.length > 0 ? (
        <div className="rounded-lg bg-emerald-500/[0.07] dark:bg-emerald-500/[0.12] border border-emerald-500/20 px-2.5 py-1.5 whitespace-pre-wrap break-words text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]">
          <span className="select-none text-emerald-600 dark:text-emerald-400 font-semibold mr-1.5">
            +
          </span>
          {segments.map((seg, idx) => {
            if (seg.type === 'delete') return null;
            if (seg.type === 'insert') {
              return (
                <mark
                  key={idx}
                  className="rounded-xs bg-emerald-500/22 dark:bg-emerald-500/32 text-emerald-950 dark:text-emerald-100 px-0.5"
                >
                  {seg.text}
                </mark>
              );
            }
            return <span key={idx}>{seg.text}</span>;
          })}
        </div>
      ) : (
        <div className="text-[11px] italic text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] px-1">
          Removes matched text
        </div>
      )}
    </div>
  );
};

export const AiEditProposalCards: React.FC<AiEditProposalCardsProps> = ({
  proposal,
  activeDocId,
  canModifyActiveNote,
  isApplying,
  onAcceptEdit,
  onRejectEdit,
  onAcceptAll,
  onRejectAll,
  onCopyDroppedText,
}) => {
  const [copiedDroppedIdx, setCopiedDroppedIdx] = useState<number | null>(null);
  const isDifferentNote = proposal.docId !== activeDocId;
  const isInactive = isDifferentNote || proposal.superseded || Boolean(proposal.rolledBack);

  const pendingCount = proposal.statuses.filter((s) => s === 'pending').length;
  const acceptedCount = proposal.statuses.filter((s) => s === 'accepted').length;
  const rejectedCount = proposal.statuses.filter((s) => s === 'rejected').length;
  const rolledBackCount = proposal.statuses.filter((s) => s === 'rolled-back').length;

  const droppedDetails = proposal.droppedDetails ?? [];
  const remainingUnshownDrops = Math.max(0, proposal.dropped - droppedDetails.length);

  const handleCopyDropped = (idx: number, text: string) => {
    void navigator.clipboard?.writeText(text);
    onCopyDroppedText?.(text);
    setCopiedDroppedIdx(idx);
    window.setTimeout(() => {
      setCopiedDroppedIdx((cur) => (cur === idx ? null : cur));
    }, 1500);
  };

  const uniqueDropReasons = Array.from(
    new Set(
      (proposal.dropReasons ?? [])
        .map((r) => r.trim())
        .filter((r) => r.length > 0)
    )
  );
  const droppedNotice =
    remainingUnshownDrops > 0
      ? uniqueDropReasons.length > 0
        ? `${remainingUnshownDrops} ${remainingUnshownDrops === 1 ? 'edit' : 'edits'} skipped: ${uniqueDropReasons.join('; ')}`
        : `${remainingUnshownDrops} ${remainingUnshownDrops === 1 ? 'edit' : 'edits'} couldn't be applied`
      : null;

  if (proposal.edits.length === 0) {
    return (
      <div className="space-y-2 text-xs">
        <p className="text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] leading-relaxed">
          {proposal.message || 'No edits proposed for this request.'}
        </p>
        {droppedDetails.length > 0 && (
          <div className="space-y-2">
            {droppedDetails.map((detail, idx) => (
              <DroppedEditCard
                key={idx}
                detail={detail}
                scope={proposal.scope}
                copied={copiedDroppedIdx === idx}
                onCopy={() => handleCopyDropped(idx, detail.text)}
              />
            ))}
          </div>
        )}
        {droppedNotice && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400">{droppedNotice}</p>
        )}
        {proposal.refunded && (
          <p className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
            No credits were charged.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={`space-y-2.5 ${isInactive ? 'opacity-60' : ''}`}>
      {/* Batch header + Accept all / Reject all */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] tabular-nums">
            {proposal.edits.length} proposed {proposal.edits.length === 1 ? 'edit' : 'edits'}
            {proposal.scope === 'selection' ? ' · selection' : ''}
          </div>
          {proposal.rolledBack ? (
            <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] tabular-nums">
              {rolledBackCount > 0 ? `${rolledBackCount} rolled back` : 'Rolled back'}
            </div>
          ) : isDifferentNote ? (
            <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
              Inactive — proposed for &ldquo;{proposal.docTitle}&rdquo;
            </div>
          ) : proposal.superseded ? (
            <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
              Inactive — superseded by newer request
            </div>
          ) : !canModifyActiveNote ? (
            <div className="text-[11px] text-amber-700 dark:text-amber-400">
              Switch out of Read mode to apply edits
            </div>
          ) : acceptedCount > 0 || rejectedCount > 0 ? (
            <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] tabular-nums">
              {acceptedCount > 0 ? `${acceptedCount} accepted` : ''}
              {acceptedCount > 0 && rejectedCount > 0 ? ' · ' : ''}
              {rejectedCount > 0 ? `${rejectedCount} rejected` : ''}
            </div>
          ) : null}
        </div>

        {!isInactive && pendingCount > 0 && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!canModifyActiveNote || isApplying}
              onClick={onAcceptAll}
              className="min-h-[28px] px-2.5 rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-40 disabled:pointer-events-none text-white text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Accept all</span>
            </button>
            <button
              type="button"
              disabled={isApplying}
              onClick={onRejectAll}
              className="min-h-[28px] px-2.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] disabled:opacity-40 disabled:pointer-events-none text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Reject all</span>
            </button>
          </div>
        )}
      </div>

      {proposal.message && (
        <p className="text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
          {proposal.message}
        </p>
      )}

      {proposal.snapshotWarning && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{proposal.snapshotWarning}</span>
        </div>
      )}

      {/* Individual Edit Cards */}
      <div className="space-y-2">
        {proposal.edits.map((edit, idx) => {
          const status = proposal.statuses[idx] ?? 'pending';
          const cardError = proposal.cardErrors[idx];
          const isResolved = status !== 'pending';

          return (
            <div
              key={idx}
              className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                status === 'accepted'
                  ? 'border-emerald-500/35 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.07]'
                  : status === 'rolled-back'
                    ? 'border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262A35]/70 bg-black/[0.02] dark:bg-white/[0.02] opacity-70'
                    : status === 'rejected'
                      ? 'border-[#E5E5E2]/60 sepia:border-[#DFD5C1]/60 dark:border-[#262A35]/60 opacity-55'
                      : status === 'stale'
                        ? 'border-amber-500/40 bg-amber-500/[0.05] dark:bg-amber-500/[0.08]'
                        : 'border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2A2E3A] bg-[#FAFAFA] sepia:bg-[#F5EFE2]/70 dark:bg-[#161921]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <ActionBadge edit={edit} scope={proposal.scope} />

                {status === 'accepted' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="w-3 h-3" />
                    <span>Accepted</span>
                  </span>
                )}
                {status === 'rolled-back' && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                    <RotateCcw className="w-3 h-3" />
                    <span>Rolled back</span>
                  </span>
                )}
                {status === 'rejected' && (
                  <span className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                    Rejected
                  </span>
                )}
                {status === 'stale' && (
                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    {cardError || NOTE_CHANGED_ERROR_MESSAGE}
                  </span>
                )}
              </div>

              {edit.note && (
                <p className="text-[11.5px] text-[#404040] sepia:text-[#4E3F30] dark:text-[#D4D4D8] leading-snug">
                  {edit.note}
                </p>
              )}

              {/* Diff / Insertion Preview */}
              {edit.type === 'replace_text' ? (
                <ReplaceDiffView find={edit.find} replace={edit.replace} />
              ) : edit.type === 'insert_after' || edit.type === 'insert_before' ? (
                <div className="space-y-1.5 font-mono text-[11.5px] leading-[1.5]">
                  {edit.type === 'insert_before' && (
                    <div className="rounded-lg bg-emerald-500/[0.07] dark:bg-emerald-500/[0.12] border border-emerald-500/20 px-2.5 py-1.5 whitespace-pre-wrap break-words text-emerald-950 dark:text-emerald-100">
                      <span className="select-none text-emerald-600 dark:text-emerald-400 font-semibold mr-1.5">
                        +
                      </span>
                      {edit.text}
                    </div>
                  )}
                  <div className="rounded-lg bg-black/[0.035] sepia:bg-[#E7DEC9]/65 dark:bg-white/[0.04] border border-[#E5E5E2]/80 sepia:border-[#DFD5C1]/80 dark:border-[#262A35] px-2.5 py-1.5 whitespace-pre-wrap break-words text-[#525252] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                    {edit.anchor}
                  </div>
                  {edit.type === 'insert_after' && (
                    <div className="rounded-lg bg-emerald-500/[0.07] dark:bg-emerald-500/[0.12] border border-emerald-500/20 px-2.5 py-1.5 whitespace-pre-wrap break-words text-emerald-950 dark:text-emerald-100">
                      <span className="select-none text-emerald-600 dark:text-emerald-400 font-semibold mr-1.5">
                        +
                      </span>
                      {edit.text}
                    </div>
                  )}
                </div>
              ) : (
                <div className="font-mono text-[11.5px] leading-[1.5]">
                  <div className="rounded-lg bg-emerald-500/[0.07] dark:bg-emerald-500/[0.12] border border-emerald-500/20 px-2.5 py-1.5 whitespace-pre-wrap break-words text-emerald-950 dark:text-emerald-100">
                    <span className="select-none text-emerald-600 dark:text-emerald-400 font-semibold mr-1.5">
                      +
                    </span>
                    {edit.text}
                  </div>
                </div>
              )}

              {/* Per-Card Accept / Reject Buttons */}
              {!isInactive && !isResolved && (
                <div className="flex items-center justify-end gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={isApplying}
                    onClick={() => onRejectEdit(idx)}
                    className="min-h-[28px] px-2.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] disabled:opacity-40 disabled:pointer-events-none text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <X className="w-3 h-3" />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canModifyActiveNote || isApplying}
                    onClick={() => onAcceptEdit(idx)}
                    className="min-h-[28px] px-2.5 rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-40 disabled:pointer-events-none text-white text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Check className="w-3 h-3" />
                    <span>Accept</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {droppedDetails.length > 0 && (
        <div className="space-y-2">
          {droppedDetails.map((detail, idx) => (
            <DroppedEditCard
              key={idx}
              detail={detail}
              scope={proposal.scope}
              copied={copiedDroppedIdx === idx}
              onCopy={() => handleCopyDropped(idx, detail.text)}
            />
          ))}
        </div>
      )}

      {droppedNotice && (
        <div className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{droppedNotice}</span>
        </div>
      )}
    </div>
  );
};
