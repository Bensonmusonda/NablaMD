import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudUpload,
  Copy,
  ImageOff,
  Layers,
  Maximize2,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useLongPressContextMenu } from '../../hooks/useLongPressContextMenu';
import { MarkdownBlock } from '../../lib/markdownEngine';
import {
  extractAssetId,
  getLastMediaUploadError,
  MEDIA_SYNCED_EVENT,
  resolveNoteImage,
  ResolvedImageResult,
  sanitizeImageUrl,
  saveNoteImage,
  syncLocalAssetNow,
} from '../../lib/mediaStorage';
import { ContextMenu, ContextMenuItem } from '../ContextMenu';

interface ImageBlockProps {
  block: MarkdownBlock;
  isLiveMode: boolean;
  isCloudSignedIn: boolean;
  onUpdateImage: (nextAlt: string, nextSrc: string) => void;
  onDuplicateBlock: () => void;
  onDeleteBlock: () => void;
  onShowToast?: (msg: string) => void;
}

function escapeMarkdownAlt(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').replace(/[\[\]]/g, '').trim();
}

export const ImageBlock: React.FC<ImageBlockProps> = ({
  block,
  isLiveMode,
  isCloudSignedIn,
  onUpdateImage,
  onDuplicateBlock,
  onDeleteBlock,
  onShowToast,
}) => {
  const rawAlt = block.imageAlt ?? '';
  const rawSrc = block.imageSrc ?? '';

  const [resolved, setResolved] = useState<ResolvedImageResult | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadTick, setReloadTick] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [altDraft, setAltDraft] = useState(rawAlt);
  const [srcDraft, setSrcDraft] = useState(rawSrc);
  const [editError, setEditError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAltDraft(rawAlt);
    setSrcDraft(rawSrc);
    setEditError(null);
  }, [rawAlt, rawSrc]);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setResolved(null);

    void resolveNoteImage(rawSrc).then((res) => {
      if (cancelled) return;
      if (res) {
        setResolved(res);
        setStatus('ready');
      } else {
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [rawSrc, reloadTick]);

  useEffect(() => {
    const assetId = extractAssetId(rawSrc);
    if (!assetId) return;
    const onMediaSynced = (event: Event) => {
      const detail = (event as CustomEvent<{ assetId?: string }>).detail;
      if (detail?.assetId === assetId) {
        setResolved((prev) => (prev ? { ...prev, syncedToCloud: true } : prev));
      }
    };
    window.addEventListener(MEDIA_SYNCED_EVENT, onMediaSynced);
    return () => window.removeEventListener(MEDIA_SYNCED_EVENT, onMediaSynced);
  }, [rawSrc]);

  useEffect(() => {
    if (status !== 'error') return;
    const onOnline = () => setReloadTick((v) => v + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [status]);

  useEffect(() => {
    if (!isLightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLightboxOpen]);

  const handleReplaceFile = useCallback(
    async (file: File) => {
      setIsUploading(true);
      setEditError(null);
      try {
        const saved = await saveNoteImage(file);
        const nextAlt = altDraft.trim() || saved.altSuggestion;
        onUpdateImage(escapeMarkdownAlt(nextAlt), saved.markdownUrl);
        setIsEditing(false);
        onShowToast?.(
          saved.syncedToCloud ? 'Image replaced and synced' : 'Image replaced locally'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to process image.';
        setEditError(msg);
        onShowToast?.(msg);
      } finally {
        setIsUploading(false);
      }
    },
    [altDraft, onShowToast, onUpdateImage]
  );

  const handleSaveEdit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const checked = sanitizeImageUrl(srcDraft);
      if (!checked.valid) {
        setEditError('Enter a valid https:// URL or keep the local ./assets/ path.');
        return;
      }
      onUpdateImage(escapeMarkdownAlt(altDraft), checked.normalized);
      setIsEditing(false);
      setEditError(null);
    },
    [altDraft, onUpdateImage, srcDraft]
  );

  const handleSyncNow = useCallback(async () => {
    const ok = await syncLocalAssetNow(rawSrc);
    if (ok) {
      setResolved((prev) => (prev ? { ...prev, syncedToCloud: true } : prev));
      onShowToast?.('Image synced to cloud storage');
    } else {
      onShowToast?.(getLastMediaUploadError() || 'Cloud image storage is not configured yet');
    }
  }, [onShowToast, rawSrc]);

  const longPress = useLongPressContextMenu<null>({
    onLongPress: (_payload, position) => {
      setMenuPos(position);
    },
  });

  const menuItems = useMemo<ContextMenuItem[]>(() => {
    const items: ContextMenuItem[] = [];

    if (status === 'ready' && resolved?.src) {
      items.push({
        id: 'img-zoom',
        label: 'View Full Size',
        icon: <Maximize2 className="w-3.5 h-3.5" />,
        onSelect: () => setIsLightboxOpen(true),
      });
    }

    if (isLiveMode) {
      items.push(
        {
          id: 'img-edit',
          label: 'Edit Caption & Source',
          icon: <Pencil className="w-3.5 h-3.5" />,
          onSelect: () => setIsEditing(true),
        },
        {
          id: 'img-replace',
          label: 'Replace Image',
          icon: <Upload className="w-3.5 h-3.5" />,
          onSelect: () => fileInputRef.current?.click(),
        }
      );

      if (resolved?.isLocalAsset && !resolved.syncedToCloud && isCloudSignedIn) {
        items.push({
          id: 'img-sync',
          label: 'Sync Image to Cloud',
          icon: <CloudUpload className="w-3.5 h-3.5" />,
          onSelect: () => {
            void handleSyncNow();
          },
        });
      }
    }

    items.push({
      id: 'img-copy-md',
      label: 'Copy Markdown',
      icon: <Copy className="w-3.5 h-3.5" />,
      separatorBefore: items.length > 0,
      onSelect: () => {
        void navigator.clipboard?.writeText(block.raw);
        onShowToast?.('Image markdown copied');
      },
    });

    if (isLiveMode) {
      items.push(
        {
          id: 'img-duplicate',
          label: 'Duplicate Image',
          icon: <Layers className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: onDuplicateBlock,
        },
        {
          id: 'img-delete',
          label: 'Delete Image',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: onDeleteBlock,
        }
      );
    }

    return items;
  }, [
    block.raw,
    handleSyncNow,
    isCloudSignedIn,
    isLiveMode,
    onDeleteBlock,
    onDuplicateBlock,
    onShowToast,
    resolved,
    status,
  ]);

  return (
    <figure
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuPos({ x: e.clientX, y: e.clientY });
      }}
      onTouchStart={(e) => longPress.onTouchStart(e, null)}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      className="my-4 group relative"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleReplaceFile(file);
        }}
      />

      <div className="relative overflow-hidden rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#F5F5F3] sepia:bg-[#EFE7D8] dark:bg-[#14161B]">
        {status === 'loading' && (
          <div className="w-full h-48 animate-pulse flex items-center justify-center text-xs text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]">
            Loading image…
          </div>
        )}

        {status === 'ready' && resolved && (
          <button
            type="button"
            onClick={() => {
              if (longPress.suppressNextClickRef.current) return;
              setIsLightboxOpen(true);
            }}
            aria-label={rawAlt ? `Zoom image: ${rawAlt}` : 'Zoom image'}
            className="block w-full cursor-zoom-in focus:outline-none"
          >
            <img
              src={resolved.src}
              alt={rawAlt}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setStatus('error')}
              className="w-full max-h-[560px] object-contain mx-auto bg-transparent block"
            />
          </button>
        )}

        {status === 'error' && (
          <div className="px-4 py-8 flex flex-col items-center justify-center text-center gap-2.5">
            <ImageOff className="w-5 h-5 text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]" />
            <div className="space-y-0.5 max-w-md">
              <p className="text-xs font-medium text-[#404040] sepia:text-[#4A3B2C] dark:text-[#D4D4D8]">
                Unable to load image
              </p>
              <p className="text-[11px] font-mono text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A] break-all">
                {rawSrc}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReloadTick((v) => v + 1)}
                className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2C303A] text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-[#F2F2F0] dark:hover:bg-[#262932] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              {isLiveMode && (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2C303A] text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-[#F2F2F0] dark:hover:bg-[#262932] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Source</span>
                </button>
              )}
            </div>
          </div>
        )}

        {isLiveMode && !isEditing && (
          <div className="absolute top-2 right-2 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsEditing(true);
              }}
              title="Edit caption or URL"
              aria-label="Edit caption or URL"
              className="w-8 h-8 rounded-lg bg-white/90 sepia:bg-[#FAF5EB]/95 dark:bg-[#16181D]/90 border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2C303A] text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-white dark:hover:bg-[#1E2129] shadow-sm flex items-center justify-center transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={isUploading}
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              title="Replace image"
              aria-label="Replace image"
              className="w-8 h-8 rounded-lg bg-white/90 sepia:bg-[#FAF5EB]/95 dark:bg-[#16181D]/90 border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2C303A] text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-white dark:hover:bg-[#1E2129] shadow-sm flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteBlock();
              }}
              title="Delete image"
              aria-label="Delete image"
              className="w-8 h-8 rounded-lg bg-white/90 sepia:bg-[#FAF5EB]/95 dark:bg-[#16181D]/90 border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2C303A] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 shadow-sm flex items-center justify-center transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {rawAlt && !isEditing && (
        <figcaption className="mt-1.5 text-center text-xs text-[#737373] sepia:text-[#8A7560] dark:text-[#A1A1AA] px-2">
          {rawAlt}
        </figcaption>
      )}

      {isLiveMode && isEditing && (
        <form
          onSubmit={handleSaveEdit}
          className="mt-2 p-3 rounded-xl bg-[#F2F2F0] sepia:bg-[#EFE7D8] dark:bg-[#16181D] space-y-2.5"
        >
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
              Caption (alt text)
            </label>
            <input
              type="text"
              value={altDraft}
              onChange={(e) => setAltDraft(e.target.value)}
              placeholder="Optional caption or figure description"
              className="w-full min-h-[36px] px-2.5 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#8A8A86] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#63636B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/30"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
              Image URL or local asset path
            </label>
            <input
              type="text"
              value={srcDraft}
              onChange={(e) => {
                setSrcDraft(e.target.value);
                setEditError(null);
              }}
              placeholder="https://example.com/diagram.png"
              className="w-full min-h-[36px] px-2.5 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] font-mono text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#8A8A86] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#63636B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/30"
            />
          </div>

          {editError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{editError}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#1E2129] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isUploading ? 'Processing…' : 'Replace File'}</span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAltDraft(rawAlt);
                  setSrcDraft(rawSrc);
                  setEditError(null);
                  setIsEditing(false);
                }}
                className="min-h-[32px] px-3 rounded-lg text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#1E2129] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[32px] px-3 rounded-lg text-xs font-medium bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white transition-colors cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        </form>
      )}

      {isLightboxOpen && resolved && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={rawAlt || 'Image preview'}
          onClick={() => setIsLightboxOpen(false)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex flex-col items-center justify-center p-4 sm:p-8"
        >
          <button
            type="button"
            onClick={() => setIsLightboxOpen(false)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={resolved.src}
            alt={rawAlt}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
          />
          {rawAlt && (
            <p className="mt-3 text-sm text-white/85 text-center max-w-xl">{rawAlt}</p>
          )}
        </div>
      )}

      <ContextMenu
        isOpen={Boolean(menuPos)}
        position={menuPos ?? undefined}
        items={menuItems}
        onClose={() => setMenuPos(null)}
        ariaLabel="Image options"
      />
    </figure>
  );
};
