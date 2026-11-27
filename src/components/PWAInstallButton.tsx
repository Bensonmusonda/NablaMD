import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, MoreVertical, Plus, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'row' | 'settings';
  onAfterTrigger?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'row',
  onAfterTrigger,
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [guideMode, setGuideMode] = useState<'ios' | 'android' | null>(null);

  const canTriggerInstall = isInstallable || isIOS || isAndroid;

  const handleAction = async () => {
    if (isInstallable) {
      await install();
      onAfterTrigger?.();
      return;
    }
    if (isIOS) {
      setGuideMode('ios');
      return;
    }
    if (isAndroid) {
      setGuideMode('android');
    }
  };

  const installModal =
    guideMode && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
            onClick={() => setGuideMode(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Install NablaMD"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base font-semibold tracking-tight">Install NablaMD</h3>
                  <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                    {guideMode === 'ios'
                      ? 'Add NablaMD to your Home Screen for full-screen offline writing.'
                      : 'Install NablaMD on Android for full-screen launch and offline caching.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideMode(null)}
                  aria-label="Close install instructions"
                  className="min-w-[36px] min-h-[36px] -mr-1 -mt-1 flex items-center justify-center rounded-xl text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {guideMode === 'ios' ? (
                <div className="rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#14161C] divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                  <div className="p-3.5 flex items-center gap-3 text-xs">
                    <span className="w-7 h-7 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] flex items-center justify-center text-[var(--folio-accent)] shrink-0">
                      <Share className="w-4 h-4" />
                    </span>
                    <span>
                      Tap the <strong className="font-semibold">Share</strong> button in Safari&apos;s
                      toolbar.
                    </span>
                  </div>
                  <div className="p-3.5 flex items-center gap-3 text-xs">
                    <span className="w-7 h-7 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] flex items-center justify-center text-[var(--folio-accent)] shrink-0">
                      <Plus className="w-4 h-4" />
                    </span>
                    <span>
                      Scroll down and choose{' '}
                      <strong className="font-semibold">Add to Home Screen</strong>.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#14161C] divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                  <div className="p-3.5 flex items-center gap-3 text-xs">
                    <span className="w-7 h-7 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] flex items-center justify-center text-[var(--folio-accent)] shrink-0">
                      <MoreVertical className="w-4 h-4" />
                    </span>
                    <span>
                      Open Chrome&apos;s <strong className="font-semibold">⋮ menu</strong> in the
                      top-right corner and tap{' '}
                      <strong className="font-semibold">Add to home screen → Install</strong>.
                    </span>
                  </div>
                  <div className="p-3.5 text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
                    If Chrome only offers a shortcut on the private preview link, open your public
                    Shared link (<strong className="font-semibold">ais-pre-…</strong>) to install
                    as a standalone Android app.
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setGuideMode(null)}
                className="w-full min-h-[42px] rounded-xl bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] text-xs font-semibold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  if (variant === 'row') {
    if (isInstalled || !canTriggerInstall) {
      return installModal;
    }

    return (
      <>
        <button
          type="button"
          onClick={() => void handleAction()}
          className="w-full min-h-[42px] px-3 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] hover:bg-[#FAFAFA] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#242832] active:scale-[0.99] flex items-center justify-between gap-2 text-left text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] transition-all cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Smartphone className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
            <span className="truncate">Install NablaMD</span>
          </div>
          <span className="text-[11px] font-medium text-[var(--folio-accent-fg)] shrink-0">
            App
          </span>
        </button>
        {installModal}
      </>
    );
  }

  return (
    <>
      <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
            Installable App
          </div>
          <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
            {isInstalled
              ? 'NablaMD is running as an installed standalone app with offline caching.'
              : canTriggerInstall
                ? 'Install NablaMD to your home screen or desktop for offline access and full-screen writing.'
                : 'Open NablaMD in Chrome, Edge, or Safari and use your browser menu to install as an app.'}
          </p>
        </div>

        {isInstalled ? (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
            <CheckCircle2 className="w-4 h-4" />
            <span>Installed</span>
          </div>
        ) : canTriggerInstall ? (
          <button
            type="button"
            onClick={() => void handleAction()}
            className="min-h-[40px] px-3.5 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isIOS ? 'Add to Home Screen' : 'Install App'}</span>
          </button>
        ) : null}
      </div>
      {installModal}
    </>
  );
};
