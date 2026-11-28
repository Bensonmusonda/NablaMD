import React, { useEffect } from 'react';
import { Lock, X } from 'lucide-react';
import { PRO_FEATURE_MESSAGE } from '../../shared/plans';

interface ProFeaturePromptProps {
  isOpen: boolean;
  featureName?: string;
  onClose: () => void;
}

export const ProFeaturePrompt: React.FC<ProFeaturePromptProps> = ({
  isOpen,
  featureName,
  onClose,
}) => {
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

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 print:hidden">
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-xs"
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pro-feature-prompt-title"
        className="relative z-10 w-full max-w-sm rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] p-5 shadow-2xl space-y-4 text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] flex items-center justify-center shrink-0 text-[var(--folio-accent)]">
              <Lock className="w-4 h-4" />
            </div>
            <h3 id="pro-feature-prompt-title" className="text-sm font-semibold truncate">
              {featureName || 'Pro Feature'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white hover:bg-[#F4F4F1] dark:hover:bg-[#1E2129] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-sm leading-relaxed text-[#525252] sepia:text-[#5E4D3B] dark:text-[#A1A1AA]">
          {PRO_FEATURE_MESSAGE}
        </p>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-xl bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
