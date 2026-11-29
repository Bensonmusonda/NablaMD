import React from 'react';
import { ChevronDown, Share2 } from 'lucide-react';
import { EditorMode } from '../../types/folio';

interface DocumentHeaderProps {
  titleDraft: string;
  activeTitle: string;
  editorMode: EditorMode;
  showNoteMeta: boolean;
  wordCount: number;
  readMinutes: number;
  syncLabel: string;
  showShareButton?: boolean;
  onOpenShare?: () => void;
  onChangeTitleDraft: (value: string) => void;
  onCommitTitle: () => void;
  onToggleNoteMeta: () => void;
}

export const DocumentHeader: React.FC<DocumentHeaderProps> = ({
  titleDraft,
  editorMode,
  showNoteMeta,
  wordCount,
  readMinutes,
  syncLabel,
  showShareButton,
  onOpenShare,
  onChangeTitleDraft,
  onCommitTitle,
  onToggleNoteMeta,
}) => (
  <div className="shrink-0 mb-6 pb-4 border-b border-[#E5E5E2]/70 sepia:border-[#DDD2BE] dark:border-[#262932]/80 print:border-[#D4D4D4]">
    <div className="flex items-center gap-2">
      <h1 className="hidden print:block text-2xl font-bold tracking-tight text-[#111111] break-words">
        {titleDraft.trim() || 'Untitled Note'}
      </h1>
      <input
        type="text"
        value={titleDraft}
        onChange={(e) => onChangeTitleDraft(e.target.value)}
        onBlur={onCommitTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
        readOnly={editorMode === 'read'}
        placeholder="Untitled Note"
        aria-label="Document title"
        className="print:hidden flex-1 min-w-0 bg-transparent text-2xl sm:text-3xl font-bold tracking-tight text-[#111111] sepia:text-[#1C140C] dark:text-white placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] focus:outline-none"
      />
      {showShareButton && onOpenShare && (
        <button
          type="button"
          onClick={onOpenShare}
          aria-label="Share note"
          title="Share read-only snapshot"
          className="print:hidden shrink-0 h-9 px-2.5 sm:px-3 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-[#F2F2F0] sepia:hover:bg-[#E5DBC7] dark:hover:bg-[#1E2129] transition-colors cursor-pointer"
        >
          <Share2 className="w-4 h-4" />
          <span className="hidden sm:inline">Share</span>
        </button>
      )}
      <button
        type="button"
        onClick={onToggleNoteMeta}
        aria-expanded={showNoteMeta}
        aria-label={
          showNoteMeta ? 'Hide note stats and sync status' : 'Show note stats and sync status'
        }
        title={showNoteMeta ? 'Hide note details' : 'Show note details'}
        className="print:hidden shrink-0 w-9 h-9 rounded-xl flex items-center justify-center text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-[#F2F2F0] sepia:hover:bg-[#E5DBC7] dark:hover:bg-[#1E2129] transition-colors cursor-pointer"
      >
        <ChevronDown
          className={`w-4 h-4 transition-transform duration-200 ease-out ${
            showNoteMeta ? 'rotate-180' : 'rotate-0'
          }`}
        />
      </button>
    </div>
    <div
      aria-hidden={!showNoteMeta}
      className={`print:hidden grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
        showNoteMeta
          ? 'grid-rows-[1fr] opacity-100 mt-2'
          : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
      }`}
    >
      <div className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] font-mono tabular-nums">
          <span>{wordCount} words</span>
          <span aria-hidden="true">·</span>
          <span>{readMinutes} min read</span>
          <span aria-hidden="true">·</span>
          <span>{syncLabel}</span>
        </div>
      </div>
    </div>
  </div>
);
