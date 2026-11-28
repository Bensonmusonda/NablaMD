import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Clock,
  History,
  Loader2,
  Pin,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { PRO_FEATURE_MESSAGE, type PlanId } from '../../shared/plans';
import {
  createNoteVersionSnapshot,
  fetchNoteVersions,
  restoreNoteVersionSnapshot,
  VersionApiError,
  type NoteVersion,
  type StoredVersionReason,
} from '../lib/noteVersions';

interface VersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  docId: string | null;
  docTitle: string;
  isSignedInVerified: boolean;
  onFlushBeforeSnapshot: (docId: string) => Promise<void>;
  onRestoredContent: (docId: string, content: string) => void;
  onShowToast: (msg: string) => void;
}

const REASON_BADGE: Record<
  StoredVersionReason,
  { label: string; tone: string }
> = {
  manual: {
    label: 'Pinned',
    tone: 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]',
  },
  auto: {
    label: 'Auto',
    tone: 'bg-black/5 sepia:bg-[#E4DAC6] dark:bg-white/10 text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]',
  },
  'ai-replace-note': {
    label: 'Before AI',
    tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  'ai-replace-selection': {
    label: 'Before AI',
    tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  'pre-restore': {
    label: 'Pre-restore',
    tone: 'bg-black/5 sepia:bg-[#E4DAC6] dark:bg-white/10 text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]',
  },
};

function formatVersionTime(ms: number): string {
  if (!ms) return 'Unknown time';
  const date = new Date(ms);
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  let relative = '';
  if (diffSec < 60) relative = 'Just now';
  else if (diffSec < 3600) relative = `${Math.floor(diffSec / 60)}m ago`;
  else if (diffSec < 86_400) relative = `${Math.floor(diffSec / 3600)}h ago`;
  else if (diffSec < 7 * 86_400) relative = `${Math.floor(diffSec / 86_400)}d ago`;

  const exact = date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return relative ? `${relative} · ${exact}` : exact;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  isOpen,
  onClose,
  docId,
  docTitle,
  isSignedInVerified,
  onFlushBeforeSnapshot,
  onRestoredContent,
  onShowToast,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [versions, setVersions] = useState<NoteVersion[]>([]);
  const [plan, setPlan] = useState<PlanId>('free');
  const [limit, setLimit] = useState<number>(10);
  const [pinnedCount, setPinnedCount] = useState<number>(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [capError, setCapError] = useState<{
    message: string;
    upgradeHint: boolean;
  } | null>(null);

  const loadVersions = useCallback(async () => {
    if (!docId || !isSignedInVerified) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchNoteVersions(docId);
      setVersions(res.versions);
      setPlan(res.plan);
      setLimit(res.limit);
      setPinnedCount(res.pinnedCount);
      setSelectedId((prev) =>
        prev && res.versions.some((v) => v.id === prev) ? prev : (res.versions[0]?.id ?? null)
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load version history.');
    } finally {
      setLoading(false);
    }
  }, [docId, isSignedInVerified]);

  useEffect(() => {
    if (!isOpen) return;
    setCapError(null);
    setErrorMessage(null);
    setLabelInput('');
    void loadVersions();
  }, [isOpen, loadVersions]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const selectedVersion = versions.find((v) => v.id === selectedId) ?? versions[0] ?? null;

  const handleSaveManualVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docId || !isSignedInVerified || saving) return;

    setSaving(true);
    setErrorMessage(null);
    setCapError(null);
    try {
      await onFlushBeforeSnapshot(docId);
      const res = await createNoteVersionSnapshot(docId, 'manual', labelInput);
      setLabelInput('');
      setPlan(res.plan);
      setLimit(res.limit);
      setPinnedCount(res.pinnedCount);
      if (res.skipped) {
        onShowToast('No changes since the latest version');
      } else {
        onShowToast('Version saved');
      }
      await loadVersions();
      setSelectedId(res.version.id);
    } catch (err) {
      if (err instanceof VersionApiError && err.isCapReached) {
        setCapError({
          message: err.message,
          upgradeHint: Boolean(err.upgradeHint),
        });
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to save version.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (version: NoteVersion) => {
    if (!docId || !isSignedInVerified || restoringId) return;
    setRestoringId(version.id);
    setErrorMessage(null);
    setCapError(null);
    try {
      await onFlushBeforeSnapshot(docId);
      const res = await restoreNoteVersionSnapshot(docId, version.id);
      onRestoredContent(docId, res.content);
      onShowToast('Version restored');
      await loadVersions();
    } catch (err) {
      if (err instanceof VersionApiError && err.isCapReached) {
        setCapError({
          message: err.message,
          upgradeHint: Boolean(err.upgradeHint),
        });
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to restore version.');
      }
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div
      className="print:hidden fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/45 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="version-history-title"
    >
      <div className="w-full max-w-4xl h-[min(84dvh,680px)] rounded-2xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#FAF5EB] dark:bg-[#13151B] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="version-history-title"
                className="text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate"
              >
                Version History
              </h2>
              <p className="text-[11px] text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] truncate">
                {docTitle || 'Untitled Note'}
                {isSignedInVerified && !loading
                  ? ` · ${versions.length} / ${limit} saved (${pinnedCount} pinned · ${plan === 'pro' ? 'Pro' : 'Free'})`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close version history"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#737373] hover:text-[#171717] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Save Manual Snapshot Bar */}
        {isSignedInVerified && docId && (
          <form
            onSubmit={(e) => void handleSaveManualVersion(e)}
            className="px-4 sm:px-5 py-3 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-white/60 sepia:bg-[#F5EFE2]/70 dark:bg-[#16181F] flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              maxLength={80}
              placeholder="Optional label (e.g. Before final review)…"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl text-xs bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#9A9A95] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/30"
            />
            <button
              type="submit"
              disabled={saving}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-50 text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bookmark className="w-3.5 h-3.5" />}
              <span>Save Version</span>
            </button>
          </form>
        )}

        {/* Cap Reached / Error Notice (only shown when triggered) */}
        {capError && (
          <div
            role="alert"
            className="mx-4 sm:mx-5 mt-3 p-3 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs text-[#262626] sepia:text-[#2C2218] dark:text-[#EDEDEC] flex items-start gap-2.5 shrink-0"
          >
            <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">Version cap reached ({pinnedCount}/{limit} pinned)</p>
              <p className="text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                All saved versions for this note are pinned, so older snapshots cannot be automatically evicted.
                {capError.upgradeHint ? ` ${PRO_FEATURE_MESSAGE}` : ''}
              </p>
            </div>
          </div>
        )}

        {errorMessage && !capError && (
          <div
            role="alert"
            className="mx-4 sm:mx-5 mt-3 p-3 rounded-xl border border-rose-500/35 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2 shrink-0"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Body */}
        {!isSignedInVerified ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
            <History className="w-8 h-8 text-[#A3A3A3]" />
            <p className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
              Sign in with a verified account
            </p>
            <p className="text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#A1A1AA] max-w-sm">
              Version history snapshots are stored securely on the server per note and require a signed-in, verified account.
            </p>
          </div>
        ) : loading && versions.length === 0 ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[#737373]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading version history…</span>
          </div>
        ) : versions.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
            <Clock className="w-8 h-8 text-[#A3A3A3]" />
            <p className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
              No versions saved yet
            </p>
            <p className="text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#A1A1AA] max-w-sm">
              Click <strong>Save Version</strong> above to pin a milestone, or snapshots will be created automatically before AI edits and during long editing sessions.
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col sm:flex-row divide-y sm:divide-y-0 sm:divide-x divide-[#E5E5E2] sepia:divide-[#DFD5C1] dark:divide-[#262932]">
            {/* Version List */}
            <div className="sm:w-72 shrink-0 overflow-y-auto max-h-52 sm:max-h-none p-2 space-y-1">
              {versions.map((ver) => {
                const isSelected = selectedVersion?.id === ver.id;
                const badge = REASON_BADGE[ver.reason] ?? REASON_BADGE.auto;
                return (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => setSelectedId(ver.id)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--folio-accent-soft)] text-[#171717] sepia:text-[#2C2218] dark:text-white'
                        : 'hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/50 dark:hover:bg-white/5 text-[#262626] sepia:text-[#2C2218] dark:text-[#D4D4D8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate flex items-center gap-1.5">
                        {ver.pinned && <Pin className="w-3 h-3 text-[var(--folio-accent-fg)] shrink-0" />}
                        <span className="truncate">{ver.label}</span>
                      </span>
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md shrink-0 ${badge.tone}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]">
                      <span className="truncate">{formatVersionTime(ver.createdAtMs)}</span>
                      <span className="shrink-0">{ver.content.length.toLocaleString()} chars</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Diff-Free Snapshot Preview */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              {selectedVersion && (
                <>
                  <div className="px-4 py-3 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] flex items-center justify-between gap-3 shrink-0">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate">
                        {selectedVersion.label}
                      </p>
                      <p className="text-[11px] text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]">
                        {formatVersionTime(selectedVersion.createdAtMs)} · Restoring saves your current note first
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={restoringId !== null}
                      onClick={() => void handleRestore(selectedVersion)}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5 transition-opacity cursor-pointer shrink-0"
                    >
                      {restoringId === selectedVersion.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>Restore</span>
                    </button>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-white sepia:bg-[#FBF7EE] dark:bg-[#0E0F12]">
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]">
                      {selectedVersion.content || '(Empty note)'}
                    </pre>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
