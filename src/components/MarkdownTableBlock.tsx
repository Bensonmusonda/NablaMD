import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowDownZA,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpAZ,
  Code2,
  Copy,
  Plus,
  Trash2,
} from 'lucide-react';
import { MarkdownBlock, TableAlignment } from '../lib/markdownEngine';
import { CompiledPlugin } from '../lib/pluginEngine';
import { ContextMenu, ContextMenuItem } from './ContextMenu';
import { InlineMarkdownRenderer } from './InlineMarkdownRenderer';

interface MarkdownTableBlockProps {
  block: MarkdownBlock;
  isLiveMode: boolean;
  inlinePlugins: CompiledPlugin[];
  onUpdateTable: (nextMarkdown: string) => void;
  onDeleteTable: () => void;
  onWikiLinkClick: (target: string) => void;
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/g, '<br>').replace(/\|/g, '\\|').trim();
}

export function serializeMarkdownTable(
  headers: string[],
  alignments: TableAlignment[],
  rows: string[][]
): string {
  const colCount = Math.max(1, headers.length);
  const normHeaders = Array.from({ length: colCount }, (_, i) => escapeCell(headers[i] ?? ''));
  const normAligns = Array.from({ length: colCount }, (_, i) => {
    const a = alignments[i] || 'left';
    if (a === 'center') return ':---:';
    if (a === 'right') return '---:';
    return '---';
  });
  const normRows = rows.map((r) =>
    Array.from({ length: colCount }, (_, i) => escapeCell(r[i] ?? ''))
  );

  const lines = [
    `| ${normHeaders.join(' | ')} |`,
    `| ${normAligns.join(' | ')} |`,
    ...normRows.map((r) => `| ${r.join(' | ')} |`),
  ];
  return lines.join('\n');
}

function alignClass(align: TableAlignment): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

export const MarkdownTableBlock: React.FC<MarkdownTableBlockProps> = ({
  block,
  isLiveMode,
  inlinePlugins,
  onUpdateTable,
  onDeleteTable,
  onWikiLinkClick,
}) => {
  const headers = useMemo(
    () => block.tableHeaders || ['Column 1', 'Column 2'],
    [block.tableHeaders]
  );
  const alignments = useMemo(
    () => block.tableAlignments || headers.map(() => 'left' as TableAlignment),
    [block.tableAlignments, headers]
  );
  const rows = useMemo(() => block.tableRows || [], [block.tableRows]);

  const [activeCell, setActiveCell] = useState<{ row: number; col: number } | null>(null);
  const [isSourceMode, setIsSourceMode] = useState(false);
  const [sourceDraft, setSourceDraft] = useState('');
  const [menuState, setMenuState] = useState<{
    rowIdx: number;
    colIdx: number;
    position: { x: number; y: number };
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cellTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  useEffect(() => {
    return () => clearLongPress();
  }, []);

  useEffect(() => {
    if (!isLiveMode) {
      setActiveCell(null);
      setIsSourceMode(false);
    }
  }, [isLiveMode]);

  useEffect(() => {
    if (!activeCell || !isLiveMode || isSourceMode) return;
    const raf = requestAnimationFrame(() => {
      const ta = cellTextareaRef.current;
      if (ta) {
        ta.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeCell, isLiveMode, isSourceMode]);

  useEffect(() => {
    if (!isSourceMode) return;
    const raf = requestAnimationFrame(() => {
      const ta = sourceTextareaRef.current;
      if (ta) {
        ta.focus({ preventScroll: true });
        ta.style.height = 'auto';
        ta.style.height = `${ta.scrollHeight}px`;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isSourceMode]);

  const commit = (
    nextHeaders: string[],
    nextAlignments: TableAlignment[],
    nextRows: string[][]
  ) => {
    onUpdateTable(serializeMarkdownTable(nextHeaders, nextAlignments, nextRows));
  };

  const commitSourceAndExit = () => {
    const trimmed = sourceDraft.trimEnd();
    setIsSourceMode(false);
    if (!trimmed.trim()) {
      onDeleteTable();
      return;
    }
    onUpdateTable(trimmed);
  };

  const enterSourceMode = () => {
    setActiveCell(null);
    setSourceDraft(serializeMarkdownTable(headers, alignments, rows));
    setIsSourceMode(true);
  };

  const updateCell = (rowIdx: number, colIdx: number, value: string) => {
    const clean = value.replace(/\r?\n/g, ' ');
    if (rowIdx === -1) {
      const nextHeaders = headers.map((h, i) => (i === colIdx ? clean : h));
      commit(nextHeaders, alignments, rows);
    } else {
      const nextRows = rows.map((r, rI) =>
        rI === rowIdx ? r.map((c, cI) => (cI === colIdx ? clean : c)) : r
      );
      commit(headers, alignments, nextRows);
    }
  };

  const insertRow = (atIndex: number, initialValues?: string[]) => {
    const newRow = initialValues || headers.map(() => '');
    const nextRows = [...rows.slice(0, atIndex), newRow, ...rows.slice(atIndex)];
    commit(headers, alignments, nextRows);
    setActiveCell({ row: atIndex, col: menuState?.colIdx ?? activeCell?.col ?? 0 });
  };

  const deleteRow = (rowIdx: number) => {
    const nextRows = rows.filter((_, i) => i !== rowIdx);
    commit(headers, alignments, nextRows);
    if (activeCell?.row === rowIdx) {
      if (nextRows.length === 0) setActiveCell({ row: -1, col: activeCell.col });
      else setActiveCell({ row: Math.min(rowIdx, nextRows.length - 1), col: activeCell.col });
    }
  };

  const moveRow = (rowIdx: number, delta: -1 | 1) => {
    const targetIdx = rowIdx + delta;
    if (targetIdx < 0 || targetIdx >= rows.length) return;
    const nextRows = [...rows];
    const [moved] = nextRows.splice(rowIdx, 1);
    nextRows.splice(targetIdx, 0, moved);
    commit(headers, alignments, nextRows);
    setActiveCell({ row: targetIdx, col: activeCell?.col ?? 0 });
  };

  const insertColumn = (atIndex: number) => {
    const nextHeaders = [
      ...headers.slice(0, atIndex),
      `Column ${headers.length + 1}`,
      ...headers.slice(atIndex),
    ];
    const nextAlignments: TableAlignment[] = [
      ...alignments.slice(0, atIndex),
      'left',
      ...alignments.slice(atIndex),
    ];
    const nextRows = rows.map((r) => [...r.slice(0, atIndex), '', ...r.slice(atIndex)]);
    commit(nextHeaders, nextAlignments, nextRows);
    setActiveCell({ row: activeCell?.row ?? -1, col: atIndex });
  };

  const deleteColumn = (colIdx: number) => {
    if (headers.length <= 1) {
      onDeleteTable();
      return;
    }
    const nextHeaders = headers.filter((_, i) => i !== colIdx);
    const nextAlignments = alignments.filter((_, i) => i !== colIdx);
    const nextRows = rows.map((r) => r.filter((_, i) => i !== colIdx));
    commit(nextHeaders, nextAlignments, nextRows);
    setActiveCell((prev) =>
      prev ? { row: prev.row, col: Math.min(prev.col, nextHeaders.length - 1) } : null
    );
  };

  const setColumnAlignment = (colIdx: number, align: TableAlignment) => {
    const nextAlignments = alignments.map((a, i) => (i === colIdx ? align : a));
    commit(headers, nextAlignments, rows);
  };

  const sortColumn = (colIdx: number, direction: 'asc' | 'desc') => {
    const sorted = [...rows].sort((a, b) => {
      const va = (a[colIdx] || '').trim();
      const vb = (b[colIdx] || '').trim();
      const na = Number(va.replace(/[,$%]/g, ''));
      const nb = Number(vb.replace(/[,$%]/g, ''));
      const bothNumeric =
        va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb);
      const cmp = bothNumeric
        ? na - nb
        : va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
      return direction === 'asc' ? cmp : -cmp;
    });
    commit(headers, alignments, sorted);
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setActiveCell(null);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      const colCount = headers.length;
      if (!e.shiftKey) {
        if (colIdx + 1 < colCount) {
          setActiveCell({ row: rowIdx, col: colIdx + 1 });
        } else if (rowIdx + 1 < rows.length) {
          setActiveCell({ row: rowIdx + 1, col: 0 });
        } else {
          const nextRows = [...rows, headers.map(() => '')];
          commit(headers, alignments, nextRows);
          setActiveCell({ row: rows.length, col: 0 });
        }
      } else {
        if (colIdx - 1 >= 0) {
          setActiveCell({ row: rowIdx, col: colIdx - 1 });
        } else if (rowIdx - 1 >= -1) {
          setActiveCell({ row: rowIdx - 1, col: colCount - 1 });
        }
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (rowIdx + 1 < rows.length) {
        setActiveCell({ row: rowIdx + 1, col: colIdx });
      } else {
        const nextRows = [...rows, headers.map(() => '')];
        commit(headers, alignments, nextRows);
        setActiveCell({ row: rows.length, col: colIdx });
      }
    }
  };

  const openCellContextMenu = (
    rowIdx: number,
    colIdx: number,
    x: number,
    y: number
  ) => {
    setMenuState({ rowIdx, colIdx, position: { x, y } });
  };

  const handleCellPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    if (e.pointerType === 'mouse') return;
    longPressFiredRef.current = false;
    clearLongPress();
    const startX = e.clientX;
    const startY = e.clientY;
    longPressStartRef.current = { x: startX, y: startY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      longPressTimerRef.current = null;
      window.getSelection()?.removeAllRanges();
      openCellContextMenu(rowIdx, colIdx, startX, startY);
    }, 420);
  };

  const handleCellPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const origin = longPressStartRef.current;
    if (!origin) return;
    if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 8) {
      clearLongPress();
    }
  };

  const handleCellContextMenu = (
    e: React.MouseEvent<HTMLElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    e.preventDefault();
    e.stopPropagation();
    clearLongPress();
    openCellContextMenu(rowIdx, colIdx, e.clientX, e.clientY);
  };

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!menuState) return [];
    const { rowIdx, colIdx } = menuState;

    if (!isLiveMode) {
      return [
        {
          id: 'copy-md',
          label: 'Copy Markdown',
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => {
            const md = serializeMarkdownTable(headers, alignments, rows);
            void navigator.clipboard?.writeText(md);
          },
        },
      ];
    }

    const items: ContextMenuItem[] = [];

    if (rowIdx >= 0) {
      items.push(
        {
          id: 'row-above',
          label: 'Insert Row Above',
          icon: <ArrowUp className="w-3.5 h-3.5" />,
          onSelect: () => insertRow(rowIdx),
        },
        {
          id: 'row-below',
          label: 'Insert Row Below',
          icon: <ArrowDown className="w-3.5 h-3.5" />,
          onSelect: () => insertRow(rowIdx + 1),
        },
        {
          id: 'row-dup',
          label: 'Duplicate Row',
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => insertRow(rowIdx + 1, [...(rows[rowIdx] || [])]),
        },
        {
          id: 'row-up',
          label: 'Move Row Up',
          icon: <ArrowUp className="w-3.5 h-3.5" />,
          disabled: rowIdx === 0,
          onSelect: () => moveRow(rowIdx, -1),
        },
        {
          id: 'row-down',
          label: 'Move Row Down',
          icon: <ArrowDown className="w-3.5 h-3.5" />,
          disabled: rowIdx >= rows.length - 1,
          onSelect: () => moveRow(rowIdx, 1),
        },
        {
          id: 'row-delete',
          label: 'Delete Row',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          onSelect: () => deleteRow(rowIdx),
        }
      );
    } else {
      items.push({
        id: 'row-add',
        label: 'Add Row',
        icon: <Plus className="w-3.5 h-3.5" />,
        onSelect: () => insertRow(rows.length),
      });
    }

    items.push(
      {
        id: 'col-left',
        label: 'Insert Column Left',
        icon: <ArrowLeft className="w-3.5 h-3.5" />,
        separatorBefore: true,
        onSelect: () => insertColumn(colIdx),
      },
      {
        id: 'col-right',
        label: 'Insert Column Right',
        icon: <ArrowRight className="w-3.5 h-3.5" />,
        onSelect: () => insertColumn(colIdx + 1),
      },
      {
        id: 'sort-asc',
        label: 'Sort A → Z',
        icon: <ArrowUpAZ className="w-3.5 h-3.5" />,
        onSelect: () => sortColumn(colIdx, 'asc'),
      },
      {
        id: 'sort-desc',
        label: 'Sort Z → A',
        icon: <ArrowDownZA className="w-3.5 h-3.5" />,
        onSelect: () => sortColumn(colIdx, 'desc'),
      },
      {
        id: 'align-left',
        label: 'Align Left',
        icon: <AlignLeft className="w-3.5 h-3.5" />,
        active: alignments[colIdx] === 'left',
        separatorBefore: true,
        onSelect: () => setColumnAlignment(colIdx, 'left'),
      },
      {
        id: 'align-center',
        label: 'Align Center',
        icon: <AlignCenter className="w-3.5 h-3.5" />,
        active: alignments[colIdx] === 'center',
        onSelect: () => setColumnAlignment(colIdx, 'center'),
      },
      {
        id: 'align-right',
        label: 'Align Right',
        icon: <AlignRight className="w-3.5 h-3.5" />,
        active: alignments[colIdx] === 'right',
        onSelect: () => setColumnAlignment(colIdx, 'right'),
      },
      {
        id: 'col-delete',
        label: headers.length <= 1 ? 'Delete Table' : 'Delete Column',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        destructive: true,
        onSelect: () => deleteColumn(colIdx),
      },
      {
        id: 'show-source',
        label: 'Show Source',
        icon: <Code2 className="w-3.5 h-3.5" />,
        separatorBefore: true,
        onSelect: enterSourceMode,
      },
      {
        id: 'copy-md',
        label: 'Copy Markdown',
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          const md = serializeMarkdownTable(headers, alignments, rows);
          void navigator.clipboard?.writeText(md);
        },
      },
      {
        id: 'table-delete',
        label: 'Delete Table',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        destructive: true,
        onSelect: onDeleteTable,
      }
    );

    return items;
  }, [alignments, headers, isLiveMode, menuState, onDeleteTable, rows]);

  if (isSourceMode && isLiveMode) {
    return (
      <div
        ref={containerRef}
        tabIndex={-1}
        data-block-start={block.startLine}
        data-block-end={block.endLine}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && containerRef.current?.contains(next)) return;
          commitSourceAndExit();
        }}
        className="my-3 rounded-xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] ring-1 ring-[var(--folio-accent)]/40 overflow-hidden outline-none"
      >
        <textarea
          ref={sourceTextareaRef}
          value={sourceDraft}
          onChange={(e) => {
            setSourceDraft(e.target.value);
            e.currentTarget.style.height = 'auto';
            e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
              e.preventDefault();
              e.stopPropagation();
              commitSourceAndExit();
            }
          }}
          placeholder="| Column 1 | Column 2 |"
          aria-label="Table markdown source"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="w-full p-3.5 bg-transparent font-mono text-[13px] leading-relaxed text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] resize-none overflow-x-auto whitespace-pre focus:outline-none"
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      onBlur={(e) => {
        if (menuState) return;
        const next = e.relatedTarget as Node | null;
        if (next && containerRef.current?.contains(next)) return;
        setActiveCell(null);
      }}
      className="my-3 rounded-xl bg-[#F7F7F5] sepia:bg-[#ECE4D3] dark:bg-[#13151A] overflow-hidden outline-none"
    >
      {/* Horizontally Scrollable Table Container with Reasonable Cell Wrapping */}
      <div className="overflow-x-auto">
        <table className="min-w-full w-max border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {headers.map((headerText, cIdx) => {
                const isEditing =
                  isLiveMode && activeCell?.row === -1 && activeCell.col === cIdx;
                const align = alignments[cIdx] || 'left';
                const cornerClass = `${cIdx === 0 ? 'rounded-tl-xl' : ''} ${
                  cIdx === headers.length - 1 ? 'rounded-tr-xl' : ''
                }`;
                return (
                  <th
                    key={cIdx}
                    onPointerDown={(e) => handleCellPointerDown(e, -1, cIdx)}
                    onPointerMove={handleCellPointerMove}
                    onPointerUp={clearLongPress}
                    onPointerCancel={clearLongPress}
                    onContextMenu={(e) => handleCellContextMenu(e, -1, cIdx)}
                    onClick={() => {
                      if (longPressFiredRef.current) {
                        longPressFiredRef.current = false;
                        return;
                      }
                      if (!isLiveMode) return;
                      const sel = window.getSelection();
                      if (sel && !sel.isCollapsed && sel.toString().length > 0) return;
                      setActiveCell({ row: -1, col: cIdx });
                    }}
                    className={`min-w-[116px] max-w-[240px] px-3 py-2 font-semibold leading-snug text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] whitespace-normal break-words align-top border-b border-r last:border-r-0 border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] ${cornerClass} ${alignClass(align)} ${
                      isLiveMode ? 'cursor-text' : ''
                    } ${
                      isEditing
                        ? 'ring-2 ring-inset ring-[var(--folio-accent)] bg-white/70 sepia:bg-[#FAF5EB] dark:bg-[#0E0F12]/70'
                        : 'bg-[#EFEFEC]/70 sepia:bg-[#E5DBC7]/90 dark:bg-[#171A21]'
                    }`}
                  >
                    {isEditing ? (
                      <div className="grid min-w-0">
                        <div
                          aria-hidden="true"
                          className={`col-start-1 row-start-1 invisible whitespace-pre-wrap break-words pointer-events-none select-none font-semibold text-sm leading-snug ${alignClass(align)}`}
                        >
                          {headerText || '\u00A0'}
                        </div>
                        <textarea
                          ref={cellTextareaRef}
                          cols={1}
                          rows={1}
                          value={headerText}
                          onChange={(e) => updateCell(-1, cIdx, e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, -1, cIdx)}
                          placeholder="Header"
                          aria-label={`Column ${cIdx + 1} header`}
                          className={`col-start-1 row-start-1 block w-full h-full min-w-0 p-0 m-0 bg-transparent font-semibold text-sm leading-snug resize-none focus:outline-none overflow-hidden ${alignClass(align)}`}
                        />
                      </div>
                    ) : headerText ? (
                      <InlineMarkdownRenderer
                        text={headerText}
                        inlinePlugins={inlinePlugins}
                        onWikiLinkClick={onWikiLinkClick}
                      />
                    ) : (
                      <span className="text-[#A3A3A3] dark:text-[#52525B] font-normal">
                        Header
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={headers.length}
                  onPointerDown={(e) => handleCellPointerDown(e, -1, 0)}
                  onPointerMove={handleCellPointerMove}
                  onPointerUp={clearLongPress}
                  onPointerCancel={clearLongPress}
                  onContextMenu={(e) => handleCellContextMenu(e, -1, 0)}
                  className="px-3.5 py-3 text-center text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] rounded-b-xl"
                >
                  {isLiveMode ? (
                    <button
                      type="button"
                      onClick={() => insertRow(0)}
                      className="text-[var(--folio-accent-fg)] hover:underline cursor-pointer"
                    >
                      + Add first row
                    </button>
                  ) : (
                    'No rows'
                  )}
                </td>
              </tr>
            ) : (
              rows.map((row, rIdx) => {
                const isLastRow = rIdx === rows.length - 1;
                return (
                  <tr
                    key={rIdx}
                    className="hover:bg-black/[0.015] sepia:hover:bg-[#E4DAC6]/30 dark:hover:bg-white/[0.015]"
                  >
                    {headers.map((_, cIdx) => {
                      const cellText = row[cIdx] ?? '';
                      const isEditing =
                        isLiveMode && activeCell?.row === rIdx && activeCell.col === cIdx;
                      const align = alignments[cIdx] || 'left';
                      const cornerClass = isLastRow
                        ? `${cIdx === 0 ? 'rounded-bl-xl' : ''} ${
                            cIdx === headers.length - 1 ? 'rounded-br-xl' : ''
                          }`
                        : '';
                      return (
                        <td
                          key={cIdx}
                          onPointerDown={(e) => handleCellPointerDown(e, rIdx, cIdx)}
                          onPointerMove={handleCellPointerMove}
                          onPointerUp={clearLongPress}
                          onPointerCancel={clearLongPress}
                          onContextMenu={(e) => handleCellContextMenu(e, rIdx, cIdx)}
                          onClick={() => {
                            if (longPressFiredRef.current) {
                              longPressFiredRef.current = false;
                              return;
                            }
                            if (!isLiveMode) return;
                            const sel = window.getSelection();
                            if (sel && !sel.isCollapsed && sel.toString().length > 0) return;
                            setActiveCell({ row: rIdx, col: cIdx });
                          }}
                          className={`min-w-[116px] max-w-[280px] px-3 py-2 text-[#404040] sepia:text-[#4A3B2C] dark:text-[#D4D4D8] whitespace-pre-line break-words align-top leading-relaxed border-r last:border-r-0 ${
                            isLastRow ? '' : 'border-b'
                          } border-[#E5E5E2]/65 sepia:border-[#DDD2BE]/65 dark:border-[#262932]/65 ${cornerClass} ${alignClass(align)} ${
                            isLiveMode ? 'cursor-text' : ''
                          } ${
                            isEditing
                              ? 'ring-2 ring-inset ring-[var(--folio-accent)] bg-white/80 sepia:bg-[#FAF5EB] dark:bg-[#0E0F12]/80'
                              : ''
                          }`}
                        >
                          {isEditing ? (
                            <div className="grid min-w-0">
                              <div
                                aria-hidden="true"
                                className={`col-start-1 row-start-1 invisible whitespace-pre-wrap break-words pointer-events-none select-none text-sm leading-relaxed min-h-[1.25em] ${alignClass(align)}`}
                              >
                                {cellText || '\u00A0'}
                              </div>
                              <textarea
                                ref={cellTextareaRef}
                                cols={1}
                                rows={1}
                                value={cellText}
                                onChange={(e) => updateCell(rIdx, cIdx, e.target.value)}
                                onKeyDown={(e) => handleCellKeyDown(e, rIdx, cIdx)}
                                placeholder="…"
                                aria-label={`Row ${rIdx + 1}, Column ${cIdx + 1}`}
                                className={`col-start-1 row-start-1 block w-full h-full min-w-0 p-0 m-0 bg-transparent text-sm leading-relaxed resize-none focus:outline-none overflow-hidden text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] ${alignClass(align)}`}
                              />
                            </div>
                          ) : cellText ? (
                            <InlineMarkdownRenderer
                              text={cellText.replace(/<br\s*\/?>/gi, '\n')}
                              inlinePlugins={inlinePlugins}
                              onWikiLinkClick={onWikiLinkClick}
                            />
                          ) : (
                            <span className="inline-block min-h-[1.25em]">&nbsp;</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <ContextMenu
        isOpen={Boolean(menuState)}
        position={menuState?.position}
        items={contextMenuItems}
        onClose={() => setMenuState(null)}
        ariaLabel="Table options"
      />
    </div>
  );
};
