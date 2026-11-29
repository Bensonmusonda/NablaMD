import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  createUserShare,
  fetchUserShares,
  refreshUserShare,
  revokeUserShare,
  ShareApiError,
  type ShareExpiryDays,
  type ShareStatus,
  type ShareSummary,
} from '../lib/shares';

interface ShareNoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  docId: string | null;
  docTitle: string;
  onFlushBeforeShare: (docId: string) => Promise<void>;
  onShowToast: (msg: string) => void;
  onRequirePro: () => void;
}

const EXPIRY_OPTIONS: Array<{ value: ShareExpiryDays; label: string }> = [
  { value: null, label: 'Never expires' },
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
];

const STATUS_BADGE: Record<ShareStatus, { label: string; className: string }> = {
  active: {
    label: 'Active',
    className:
      'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  expired: {
    label: 'Expired',
    className:
      'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  revoked: {
    label: 'Revoked',
    className:
      'bg-black/5 sepia:bg-[#E4DAC6] dark:bg-white/10 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]',
  },
};

function formatDate(ms: number | null): string {
  if (!ms) return 'Never';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateTime(ms: number): string {
  if (!ms) return 'Unknown';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function buildAbsoluteShareUrl(relativeUrl: string): string {
  if (typeof window === 'undefined') return relativeUrl;
  return `${window.location.origin}${relativeUrl}`;
}

export const ShareNoteModal: React.FC<ShareNoteModalProps> = ({
  isOpen,
  onClose,
  docId,
  docTitle,
  onFlushBeforeShare,
  onShowToast,
  onRequirePro,
}) => {
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [expiryDays, setExpiryDays] = useState<ShareExpiryDays>(30);
  const [scope, setScope] = useState<'note' | 'all'>('note');

  const [shares, setShares] = useState<ShareSummary[]>([]);
  const [activeCount, setActiveCount] = useState(0);
  const [limit, setLimit] = useState(20);
  const [error, setError] = useState<string | null>(null);

  // One-time revealed URLs stored in component memory only during this modal session
  const [sessionUrls, setSessionUrls] = useState<Record<string, string>>({});
  const [latestCreatedUrl, setLatestCreatedUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadShares = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchUserShares();
      setShares(data.shares);
      setActiveCount(data.activeCount);
      setLimit(data.limit);
    } catch (err) {
      if (err instanceof ShareApiError && err.isProRequired) {
        onClose();
        onRequirePro();
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load share links.');
    } finally {
      setLoading(false);
    }
  }, [onClose, onRequirePro]);

  useEffect(() => {
    if (!isOpen) {
      setLatestCreatedUrl(null);
      setConfirmRevokeId(null);
      setError(null);
      setSessionUrls({});
      return;
    }
    void loadShares();
  }, [isOpen, loadShares]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const visibleShares =
    scope === 'note' && docId ? shares.filter((s) => s.docId === docId) : shares;
  const isAtLimit = limit > 0 && activeCount >= limit;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onShowToast('Share link copied');
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      onShowToast('Unable to copy link');
    }
  };

  const handleCreateShare = async () => {
    if (!docId || creating) return;
    setCreating(true);
    setError(null);
    try {
      await onFlushBeforeShare(docId);
      const created = await createUserShare(docId, expiryDays);
      const fullUrl = buildAbsoluteShareUrl(created.url);
      setLatestCreatedUrl(fullUrl);
      setSessionUrls((prev) => ({ ...prev, [created.share.id]: fullUrl }));
      setShares((prev) => [created.share, ...prev.filter((s) => s.id !== created.share.id)]);
      setActiveCount(created.activeCount);
      setLimit(created.limit);
      onShowToast('Share link created');
    } catch (err) {
      if (err instanceof ShareApiError && err.isProRequired) {
        onClose();
        onRequirePro();
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to create share link.');
    } finally {
      setCreating(false);
    }
  };

  const handleRefresh = async (share: ShareSummary) => {
    if (refreshingId) return;
    setRefreshingId(share.id);
    setError(null);
    try {
      if (docId && share.docId === docId) {
        await onFlushBeforeShare(docId);
      }
      const res = await refreshUserShare(share.id);
      setShares((prev) => prev.map((s) => (s.id === res.share.id ? res.share : s)));
      onShowToast('Shared copy updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update shared copy.');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleRevoke = async (share: ShareSummary) => {
    if (revokingId) return;
    setRevokingId(share.id);
    setError(null);
    try {
      const res = await revokeUserShare(share.id);
      setShares((prev) => prev.map((s) => (s.id === res.share.id ? res.share : s)));
      setActiveCount(res.activeCount);
      setLimit(res.limit);
      setConfirmRevokeId(null);
      setSessionUrls((prev) => {
        if (!prev[share.id]) return prev;
        const copy = { ...prev };
        delete copy[share.id];
        return copy;
      });
      onShowToast('Share link revoked');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke share link.');
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[88dvh] flex flex-col rounded-2xl bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#14161B] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="share-modal-title"
                className="text-sm font-semibold text-[#111111] sepia:text-[#1C140C] dark:text-white truncate"
              >
                Share note
              </h2>
              <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate">
                {docTitle || 'Untitled Note'} · {activeCount} of {limit} used
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#737373] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Public Snapshot Warning */}
          <div className="rounded-xl p-3.5 bg-amber-50/90 sepia:bg-[#EFE4CC] dark:bg-amber-950/35 border border-amber-200/80 sepia:border-[#DECBA6] dark:border-amber-800/40 flex items-start gap-2.5 text-xs text-amber-950 sepia:text-[#4D3410] dark:text-amber-200 leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
            <div>
              <strong>Anyone with the link can read this snapshot.</strong> Later edits stay private
              until you click <em>Update shared copy</em>. Images are omitted in shared notes.
            </div>
          </div>

          {error && (
            <div className="rounded-xl p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-800/40 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Create Link Controls */}
          {docId && (
            <div className="rounded-xl p-4 bg-white sepia:bg-[#FAF5EB] dark:bg-[#191C23] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="share-expiry-select"
                  className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]"
                >
                  Link expiration
                </label>
                <span className="text-[11px] font-mono tabular-nums text-[#737373] dark:text-[#A1A1AA]">
                  {activeCount} of {limit} used
                </span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  id="share-expiry-select"
                  value={expiryDays === null ? 'never' : String(expiryDays)}
                  onChange={(e) => {
                    const v = e.target.value;
                    setExpiryDays(v === 'never' ? null : (Number(v) as 7 | 30 | 90));
                  }}
                  className="flex-1 min-h-[38px] px-3 rounded-xl text-xs bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] focus:outline-none focus:border-[var(--folio-accent)]"
                >
                  {EXPIRY_OPTIONS.map((opt) => (
                    <option
                      key={opt.label}
                      value={opt.value === null ? 'never' : String(opt.value)}
                    >
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={creating || isAtLimit}
                  onClick={() => void handleCreateShare()}
                  className="min-h-[38px] px-4 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-45 disabled:pointer-events-none text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0"
                >
                  {creating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>Create share link</span>
                </button>
              </div>
              {isAtLimit && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  You have reached your limit of {limit} active links. Revoke an existing link to
                  create a new one.
                </p>
              )}
            </div>
          )}

          {/* One-Time Link Reveal */}
          {latestCreatedUrl && (
            <div className="rounded-xl p-3.5 bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Copy your link now — it cannot be retrieved after closing
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={latestCreatedUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Newly created share URL"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-white dark:bg-[#111318] border border-emerald-200 dark:border-emerald-800/50 font-mono text-xs text-[#171717] dark:text-[#EDEDEC] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void copyText('latest', latestCreatedUrl)}
                  className="min-h-[34px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {copiedKey === 'latest' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'latest' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Filter Toggle */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="inline-flex rounded-lg p-0.5 bg-[#EFEFED] sepia:bg-[#E7DEC9] dark:bg-[#1E2129] text-xs">
              <button
                type="button"
                onClick={() => setScope('note')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  scope === 'note'
                    ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#2A2E39] text-[#111111] sepia:text-[#1C140C] dark:text-white shadow-xs'
                    : 'text-[#737373] dark:text-[#A1A1AA]'
                }`}
              >
                This note
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  scope === 'all'
                    ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#2A2E39] text-[#111111] sepia:text-[#1C140C] dark:text-white shadow-xs'
                    : 'text-[#737373] dark:text-[#A1A1AA]'
                }`}
              >
                All my links ({shares.length})
              </button>
            </div>
          </div>

          {/* Existing Share Links */}
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#737373] dark:text-[#A1A1AA]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading share links…</span>
            </div>
          ) : visibleShares.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
              {scope === 'note'
                ? 'No share links for this note yet.'
                : 'You have not created any share links yet.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleShares.map((share) => {
                const badge = STATUS_BADGE[share.status];
                const sessionUrl = sessionUrls[share.id];
                const isConfirming = confirmRevokeId === share.id;
                const isActive = share.status === 'active';

                return (
                  <div
                    key={share.id}
                    className="rounded-xl p-3.5 bg-white sepia:bg-[#FAF5EB] dark:bg-[#191C23] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-[#111111] sepia:text-[#1C140C] dark:text-white truncate">
                            {share.title}
                          </span>
                          <span className="font-mono text-[11px] text-[#737373] dark:text-[#A1A1AA]">
                            #{share.idSuffix}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Created {formatDateTime(share.createdAtMs)}
                          </span>
                          {share.updatedAtMs > share.createdAtMs && (
                            <span>Updated {formatDateTime(share.updatedAtMs)}</span>
                          )}
                          <span>
                            {share.expiresAtMs
                              ? `Expires ${formatDate(share.expiresAtMs)}`
                              : 'No expiration'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {isActive && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {sessionUrl && (
                          <button
                            type="button"
                            onClick={() => void copyText(share.id, sessionUrl)}
                            className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] hover:bg-black/5 dark:hover:bg-white/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedKey === share.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedKey === share.id ? 'Copied' : 'Copy link'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={refreshingId === share.id}
                          onClick={() => void handleRefresh(share)}
                          className="px-2.5 py-1.5 rounded-lg border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] hover:bg-black/5 dark:hover:bg-white/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              refreshingId === share.id ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Update shared copy</span>
                        </button>

                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5 ml-auto">
                            <button
                              type="button"
                              disabled={revokingId === share.id}
                              onClick={() => void handleRevoke(share)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {revokingId === share.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : null}
                              <span>Confirm revoke</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(null)}
                              className="px-2 py-1.5 rounded-lg text-xs text-[#737373] hover:text-[#171717] dark:hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(share.id)}
                            className="ml-auto px-2.5 py-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
