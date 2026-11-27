import React, { useMemo, useState } from 'react';
import {
  LATEX_CATEGORIES,
  LatexCatalogItem,
  renderMathHtml,
} from '../lib/mathRender';

interface LatexPickerProps {
  onPickItem: (item: LatexCatalogItem) => void;
  compact?: boolean;
}

export const LatexPicker: React.FC<LatexPickerProps> = ({
  onPickItem,
  compact = false,
}) => {
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    LATEX_CATEGORIES[0].id
  );

  const activeCategory = useMemo(
    () =>
      LATEX_CATEGORIES.find((cat) => cat.id === activeCategoryId) ||
      LATEX_CATEGORIES[0],
    [activeCategoryId]
  );

  const renderedPreviews = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of activeCategory.items) {
      map[item.id] = renderMathHtml(item.previewLatex, false).html;
    }
    return map;
  }, [activeCategory]);

  return (
    <div
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
      className="select-none"
    >
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-2 border-b border-[#E2E2DD] sepia:border-[#DDD2BE] dark:border-[#242832]">
        {LATEX_CATEGORIES.map((cat) => {
          const isActive = cat.id === activeCategory.id;
          return (
            <button
              key={cat.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setActiveCategoryId(cat.id);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                  : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#DFD4BF] dark:hover:bg-white/5'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      <div
        className={`pt-2 grid gap-1.5 ${
          compact
            ? 'grid-cols-4 sm:grid-cols-6 max-h-[144px] overflow-y-auto'
            : 'grid-cols-3 sm:grid-cols-5 max-h-[190px] overflow-y-auto'
        }`}
      >
        {activeCategory.items.map((item) => {
          const previewHtml = renderedPreviews[item.id];
          return (
            <button
              key={item.id}
              type="button"
              title={`${item.label} (${item.snippet.trim()})`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onPickItem(item);
              }}
              className="group flex flex-col items-center justify-center gap-0.5 px-2 py-2 rounded-lg bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#1B1E26] hover:bg-[var(--folio-accent-soft)] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] active:scale-[0.97] transition-all cursor-pointer min-h-[52px]"
            >
              <span
                className="text-sm leading-none pointer-events-none"
                dangerouslySetInnerHTML={{ __html: previewHtml || item.snippet }}
              />
              <span className="text-[10px] leading-tight text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] group-hover:text-[var(--folio-accent-fg)] truncate max-w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
