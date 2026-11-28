import React from 'react';
import { Minus, Plus } from 'lucide-react';
import {
  formatStructureLabel,
  MATRIX_DELIMITER_OPTIONS,
  MatrixEnvName,
  StructureCommand,
  VisualStructureContext,
} from '../lib/mathStructure';

interface MathStructureBarProps {
  structure: VisualStructureContext;
  onRunCommand: (command: StructureCommand) => void;
  onChangeMatrixStyle: (env: MatrixEnvName) => void;
}

export const MathStructureBar: React.FC<MathStructureBarProps> = ({
  structure,
  onRunCommand,
  onChangeMatrixStyle,
}) => {
  const rowUnit =
    structure.kind === 'cases'
      ? 'Case'
      : structure.kind === 'aligned'
        ? 'Line'
        : 'Row';

  return (
    <div
      onMouseDown={(e) => e.preventDefault()}
      className="flex items-center gap-1.5 px-3 py-1.5 border-t border-[#E5E5E0]/80 sepia:border-[#DDD2BE]/80 dark:border-[#242832]/80 bg-[#F4F4F1]/75 sepia:bg-[#EFE7D6]/75 dark:bg-[#171A22]/75 text-[11px] overflow-x-auto no-scrollbar select-none"
    >
      <span className="font-mono text-[10.5px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] shrink-0 pr-1">
        {formatStructureLabel(structure)}
      </span>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          title={`Add ${rowUnit.toLowerCase()} below (Shift+Enter)`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            onRunCommand('addRowAfter');
          }}
          className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md font-medium bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] hover:brightness-95 dark:hover:brightness-110 active:scale-95 transition-all cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>{rowUnit}</span>
        </button>
        <button
          type="button"
          disabled={structure.rowCount <= 1}
          title={`Remove current ${rowUnit.toLowerCase()}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            onRunCommand('removeRow');
          }}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-medium text-[#525252] sepia:text-[#5C4B3B] dark:text-[#A1A1AA] hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none active:scale-95 transition-all cursor-pointer"
        >
          <Minus className="w-3 h-3" />
          <span>{rowUnit}</span>
        </button>
      </div>

      {structure.supportsColumns && (
        <>
          <span className="w-px h-3.5 bg-[#DCDCD6] sepia:bg-[#D5C9B2] dark:bg-[#2C313D] shrink-0" />
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              title="Add column after current cell"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onRunCommand('addColumnAfter');
              }}
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md font-medium bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] hover:brightness-95 dark:hover:brightness-110 active:scale-95 transition-all cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Col</span>
            </button>
            <button
              type="button"
              disabled={structure.colCount <= 1}
              title="Remove current column"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onRunCommand('removeColumn');
              }}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-medium text-[#525252] sepia:text-[#5C4B3B] dark:text-[#A1A1AA] hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none active:scale-95 transition-all cursor-pointer"
            >
              <Minus className="w-3 h-3" />
              <span>Col</span>
            </button>
          </div>
        </>
      )}

      {structure.kind === 'matrix' && (
        <>
          <span className="w-px h-3.5 bg-[#DCDCD6] sepia:bg-[#D5C9B2] dark:bg-[#2C313D] shrink-0" />
          <div
            className="flex items-center gap-0.5 shrink-0"
            role="group"
            aria-label="Matrix brackets"
          >
            {MATRIX_DELIMITER_OPTIONS.map((opt) => {
              const isCurrent = structure.envName === opt.env;
              return (
                <button
                  key={opt.env}
                  type="button"
                  title={opt.title}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChangeMatrixStyle(opt.env);
                  }}
                  className={`px-1.5 py-0.5 rounded-md font-mono text-[10.5px] transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#171717] text-white sepia:bg-[#3A2D20] dark:bg-[#E4E4E7] dark:text-[#111318] font-medium'
                      : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:bg-black/5 sepia:hover:bg-[#E2D8C4] dark:hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
