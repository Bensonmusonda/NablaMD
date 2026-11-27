import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Link2, Upload, X } from 'lucide-react';
import { sanitizeImageUrl, saveNoteImage } from '../../lib/mediaStorage';

interface InsertImageModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInsertImage: (alt: string, src: string, syncedToCloud?: boolean) => void;
}

export const InsertImageModal: React.FC<InsertImageModalProps> = ({
  isOpen,
  onClose,
  onInsertImage,
}) => {
  const [tab, setTab] = useState<'upload' | 'url'>('upload');
  const [caption, setCaption] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setCaption('');
    setUrlInput('');
    setPreviewFailed(false);
    setIsDragging(false);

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

  const checkedUrl = sanitizeImageUrl(urlInput);
  const cleanCaption = (fallback: string) =>
    (caption.trim() || fallback).replace(/[\r\n]+/g, ' ').replace(/[\[\]]/g, '').trim();

  const processFile = async (file: File) => {
    setIsProcessing(true);
    setError(null);
    try {
      const saved = await saveNoteImage(file);
      onInsertImage(cleanCaption(saved.altSuggestion), saved.markdownUrl, saved.syncedToCloud);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process image file.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSubmitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkedUrl.valid || checkedUrl.kind !== 'external') {
      setError('Enter a valid http:// or https:// image URL.');
      return;
    }
    onInsertImage(cleanCaption(''), checkedUrl.normalized, true);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Insert image"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#FAFAFA] sepia:bg-[#FAF5EB] dark:bg-[#16181D] shadow-xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
            <ImagePlus className="w-4 h-4 text-[var(--folio-accent-fg)]" />
            <span>Insert Image</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg text-[#737373] hover:text-[#171717] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EFEFED] sepia:bg-[#EFE7D8] dark:bg-[#0E0F12]">
            <button
              type="button"
              onClick={() => {
                setTab('upload');
                setError(null);
              }}
              className={`min-h-[34px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                tab === 'upload'
                  ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-white shadow-xs'
                  : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload / Photo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('url');
                setError(null);
              }}
              className={`min-h-[34px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                tab === 'url'
                  ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-white shadow-xs'
                  : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Image URL</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3">
          {tab === 'upload' ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void processFile(file);
                }}
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = Array.from(e.dataTransfer.files).find((f) =>
                    f.type.startsWith('image/')
                  );
                  if (file) void processFile(file);
                }}
                onClick={() => !isProcessing && fileInputRef.current?.click()}
                className={`rounded-xl border border-dashed p-6 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-[var(--folio-accent)] bg-[var(--folio-accent-soft)]'
                    : 'border-[#D4D4D0] sepia:border-[#D2C5AF] dark:border-[#2E323D] bg-white sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] hover:border-[var(--folio-accent)]'
                }`}
              >
                <Upload className="w-6 h-6 mx-auto mb-2 text-[#737373] sepia:text-[#8A7560] dark:text-[#A1A1AA]" />
                <p className="text-xs font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                  {isProcessing ? 'Optimizing & saving image…' : 'Drop an image or tap to browse'}
                </p>
                <p className="mt-1 text-[11px] text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]">
                  PNG, JPG, WebP, or GIF — compressed automatically for fast offline & cloud sync.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                  Caption (optional)
                </label>
                <input
                  type="text"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="e.g. Maxwell’s equations whiteboard sketch"
                  className="w-full min-h-[38px] px-3 rounded-xl bg-[#EFEFED] sepia:bg-[#EFE7D8] dark:bg-[#0E0F12] text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#8A8A86] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#63636B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/30"
                />
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmitUrl} className="space-y-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                  Image URL (CDN or web link)
                </label>
                <input
                  type="url"
                  autoFocus
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    setPreviewFailed(false);
                    setError(null);
                  }}
                  placeholder="https://images.example.com/diagram.png"
                  className="w-full min-h-[38px] px-3 rounded-xl bg-[#EFEFED] sepia:bg-[#EFE7D8] dark:bg-[#0E0F12] font-mono text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#8A8A86] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#63636B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/30"
                />
              </div>

              {checkedUrl.valid && checkedUrl.kind === 'external' && !previewFailed && (
                <div className="rounded-xl overflow-hidden bg-[#EFEFED] sepia:bg-[#EFE7D8] dark:bg-[#0E0F12] p-2">
                  <img
                    src={checkedUrl.normalized}
                    alt={caption || 'URL preview'}
                    referrerPolicy="no-referrer"
                    onError={() => setPreviewFailed(true)}
                    className="max-h-40 mx-auto object-contain rounded"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                  Caption (optional)
                </label>
                <input
                  type="text"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="e.g. Phase diagram"
                  className="w-full min-h-[38px] px-3 rounded-xl bg-[#EFEFED] sepia:bg-[#EFE7D8] dark:bg-[#0E0F12] text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#8A8A86] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#63636B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/30"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[36px] px-3.5 rounded-xl text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!checkedUrl.valid || checkedUrl.kind !== 'external'}
                  className="min-h-[36px] px-4 rounded-xl text-xs font-medium bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white disabled:opacity-45 transition-colors cursor-pointer"
                >
                  Insert Image
                </button>
              </div>
            </form>
          )}

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
        </div>
      </div>
    </div>
  );
};
