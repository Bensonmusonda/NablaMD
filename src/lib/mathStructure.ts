export type MatrixEnvName =
  | 'pmatrix'
  | 'bmatrix'
  | 'vmatrix'
  | 'Bmatrix'
  | 'Vmatrix'
  | 'matrix'
  | 'smallmatrix';

export type CasesEnvName = 'cases' | 'dcases' | 'rcases';

export type AlignedEnvName =
  | 'aligned'
  | 'align'
  | 'align*'
  | 'gathered'
  | 'gather'
  | 'gather*'
  | 'split';

export type TabularEnvName = MatrixEnvName | CasesEnvName | AlignedEnvName | 'array';

export type TabularEnvKind = 'matrix' | 'cases' | 'aligned' | 'array';

export type StructureCommand =
  | 'addRowAfter'
  | 'addRowBefore'
  | 'removeRow'
  | 'addColumnAfter'
  | 'addColumnBefore'
  | 'removeColumn';

export interface MatrixDelimiterOption {
  env: MatrixEnvName;
  label: string;
  title: string;
}

export const MATRIX_DELIMITER_OPTIONS: MatrixDelimiterOption[] = [
  { env: 'pmatrix', label: '( )', title: 'Parentheses matrix (pmatrix)' },
  { env: 'bmatrix', label: '[ ]', title: 'Bracket matrix (bmatrix)' },
  { env: 'vmatrix', label: '| |', title: 'Determinant matrix (vmatrix)' },
  { env: 'Bmatrix', label: '{ }', title: 'Curly-brace matrix (Bmatrix)' },
  { env: 'matrix', label: 'Plain', title: 'Plain borderless matrix (matrix)' },
];

const MATRIX_ENV_SET = new Set<string>([
  'pmatrix',
  'bmatrix',
  'vmatrix',
  'Bmatrix',
  'Vmatrix',
  'matrix',
  'smallmatrix',
]);

const CASES_ENV_SET = new Set<string>(['cases', 'dcases', 'rcases']);

const ALIGNED_ENV_SET = new Set<string>([
  'aligned',
  'align',
  'align*',
  'gathered',
  'gather',
  'gather*',
  'split',
]);

export function classifyTabularEnv(envName: string): TabularEnvKind | null {
  if (MATRIX_ENV_SET.has(envName)) return 'matrix';
  if (CASES_ENV_SET.has(envName)) return 'cases';
  if (ALIGNED_ENV_SET.has(envName)) return 'aligned';
  if (envName === 'array') return 'array';
  return null;
}

export interface VisualStructureContext {
  envName: TabularEnvName;
  kind: TabularEnvKind;
  rowCount: number;
  colCount: number;
  supportsColumns: boolean;
}

export interface TabularEnvMatch extends VisualStructureContext {
  /** Start index of \begin{...} in full LaTeX string */
  start: number;
  /** End index right after \end{...} in full LaTeX string */
  end: number;
  /** Start index of environment body (after \begin{env} and optional {colSpec} for array) */
  bodyStart: number;
  /** End index of environment body (at \end{env}) */
  bodyEnd: number;
  /** Optional column specification span for \begin{array}{...} */
  arraySpecStart?: number;
  arraySpecEnd?: number;
  arraySpec?: string;
}

interface EnvToken {
  type: 'begin' | 'end';
  envName: string;
  start: number;
  end: number;
}

function scanEnvironmentTokens(latex: string): EnvToken[] {
  const tokens: EnvToken[] = [];
  const re = /\\(begin|end)\{([a-zA-Z*]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(latex)) !== null) {
    // Ignore escaped \\begin or \\end (even number of backslashes before \)
    let bsCount = 0;
    for (let i = match.index - 1; i >= 0 && latex[i] === '\\'; i--) {
      bsCount++;
    }
    if (bsCount % 2 === 1) continue;

    tokens.push({
      type: match[1] as 'begin' | 'end',
      envName: match[2],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

/**
 * Splits a tabular body into top-level rows (split on \\ outside nested environments/braces)
 * and top-level cells (split on & outside nested environments/braces).
 */
interface CellSpan {
  start: number;
  end: number;
  text: string;
}

interface RowSpan {
  start: number;
  end: number;
  /** End including any trailing \\ and optional [spacing] */
  fullEnd: number;
  cells: CellSpan[];
}

function parseBodyRows(body: string): RowSpan[] {
  const rows: RowSpan[] = [];
  let envDepth = 0;
  let braceDepth = 0;
  let rowStart = 0;
  let cellStart = 0;
  let currentCells: CellSpan[] = [];

  let i = 0;
  while (i < body.length) {
    const ch = body[i];

    if (ch === '\\') {
      // Check for \begin{...} or \end{...}
      if (body.startsWith('\\begin{', i)) {
        const closeBrace = body.indexOf('}', i + 7);
        if (closeBrace !== -1) {
          envDepth++;
          i = closeBrace + 1;
          continue;
        }
      } else if (body.startsWith('\\end{', i)) {
        const closeBrace = body.indexOf('}', i + 5);
        if (closeBrace !== -1) {
          envDepth = Math.max(0, envDepth - 1);
          i = closeBrace + 1;
          continue;
        }
      } else if (body[i + 1] === '\\' && envDepth === 0 && braceDepth === 0) {
        // Top-level row break \\ (optionally followed by * and [dim])
        currentCells.push({
          start: cellStart,
          end: i,
          text: body.slice(cellStart, i),
        });

        let sepEnd = i + 2;
        if (body[sepEnd] === '*') sepEnd++;
        // Optional whitespace + [spacing] like \\[4pt]
        let probe = sepEnd;
        while (probe < body.length && (body[probe] === ' ' || body[probe] === '\t')) {
          probe++;
        }
        if (body[probe] === '[') {
          const closeBracket = body.indexOf(']', probe + 1);
          if (closeBracket !== -1) {
            sepEnd = closeBracket + 1;
          }
        }

        rows.push({
          start: rowStart,
          end: i,
          fullEnd: sepEnd,
          cells: currentCells,
        });

        currentCells = [];
        i = sepEnd;
        rowStart = i;
        cellStart = i;
        continue;
      }

      // Skip escaped character (\&, \{, \}, etc.)
      i += 2;
      continue;
    }

    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }

    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i++;
      continue;
    }

    if (ch === '&' && envDepth === 0 && braceDepth === 0) {
      currentCells.push({
        start: cellStart,
        end: i,
        text: body.slice(cellStart, i),
      });
      cellStart = i + 1;
      i++;
      continue;
    }

    i++;
  }

  currentCells.push({
    start: cellStart,
    end: body.length,
    text: body.slice(cellStart, body.length),
  });

  rows.push({
    start: rowStart,
    end: body.length,
    fullEnd: body.length,
    cells: currentCells,
  });

  // Drop a trailing completely empty row caused by a trailing \\ right before \end{...}
  // only if there is more than one row and the last row has 1 empty cell.
  if (
    rows.length > 1 &&
    rows[rows.length - 1].cells.length === 1 &&
    rows[rows.length - 1].cells[0].text.trim() === ''
  ) {
    rows.pop();
  }

  return rows;
}

function readBracedGroup(text: string, fromIndex: number): { start: number; end: number; content: string } | null {
  let idx = fromIndex;
  while (idx < text.length && /\s/.test(text[idx])) idx++;
  if (text[idx] !== '{') return null;

  let depth = 0;
  for (let i = idx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) {
        return {
          start: idx,
          end: i + 1,
          content: text.slice(idx + 1, i),
        };
      }
    }
  }
  return null;
}

export function findTabularEnvironments(latex: string): TabularEnvMatch[] {
  const tokens = scanEnvironmentTokens(latex);
  const stack: EnvToken[] = [];
  const matches: TabularEnvMatch[] = [];

  for (const token of tokens) {
    if (token.type === 'begin') {
      stack.push(token);
    } else {
      // Pop matching begin from top of stack
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].envName === token.envName) {
          const open = stack[i];
          stack.splice(i, 1);

          const kind = classifyTabularEnv(open.envName);
          if (kind) {
            let bodyStart = open.end;
            let arraySpecStart: number | undefined;
            let arraySpecEnd: number | undefined;
            let arraySpec: string | undefined;

            if (kind === 'array') {
              const spec = readBracedGroup(latex, open.end);
              if (spec) {
                arraySpecStart = spec.start;
                arraySpecEnd = spec.end;
                arraySpec = spec.content;
                bodyStart = spec.end;
              }
            }

            const body = latex.slice(bodyStart, token.start);
            const rows = parseBodyRows(body);
            const rowCount = Math.max(1, rows.length);
            const maxCols = rows.reduce((max, r) => Math.max(max, r.cells.length), 1);
            const colCount = kind === 'cases' ? 2 : maxCols;

            matches.push({
              envName: open.envName as TabularEnvName,
              kind,
              start: open.start,
              end: token.end,
              bodyStart,
              bodyEnd: token.start,
              arraySpecStart,
              arraySpecEnd,
              arraySpec,
              rowCount,
              colCount,
              supportsColumns: kind === 'matrix' || kind === 'array',
            });
          }
          break;
        }
      }
    }
  }

  return matches.sort((a, b) => a.start - b.start);
}

/**
 * Strictly returns the innermost tabular environment whose span contains cursorOffset.
 * Returns null whenever cursorOffset is null/undefined or lies outside every tabular environment.
 */
export function getTabularEnvironmentAtCursor(
  latex: string,
  cursorOffset?: number | null
): TabularEnvMatch | null {
  if (typeof cursorOffset !== 'number' || cursorOffset < 0) return null;
  const envs = findTabularEnvironments(latex);
  if (envs.length === 0) return null;

  const enclosing = envs.filter((e) => cursorOffset >= e.start && cursorOffset <= e.end);
  if (enclosing.length === 0) return null;

  enclosing.sort((a, b) => a.end - a.start - (b.end - b.start));
  return enclosing[0];
}

/**
 * Returns the active tabular environment for the given LaTeX string and optional caret offset.
 * - If cursorOffset is provided, strictly requires the cursor to be inside an environment.
 * - If cursorOffset is omitted/undefined, falls back to the last tabular environment in the formula.
 */
export function getActiveTabularEnvironment(
  latex: string,
  cursorOffset?: number | null
): TabularEnvMatch | null {
  if (typeof cursorOffset === 'number') {
    return getTabularEnvironmentAtCursor(latex, cursorOffset);
  }
  const envs = findTabularEnvironments(latex);
  if (envs.length === 0) return null;
  return envs[envs.length - 1];
}

function normalizeGrid(rows: RowSpan[], targetCols: number): string[][] {
  return rows.map((row) => {
    const cells = row.cells.map((c) => c.text.trim());
    while (cells.length < targetCols) {
      cells.push('');
    }
    return cells;
  });
}

function findCursorRowCol(
  rows: RowSpan[],
  bodyOffset: number | null
): { rowIdx: number; colIdx: number } {
  if (bodyOffset === null || bodyOffset < 0) {
    const lastRowIdx = Math.max(0, rows.length - 1);
    const lastColIdx = Math.max(0, (rows[lastRowIdx]?.cells.length ?? 1) - 1);
    return { rowIdx: lastRowIdx, colIdx: lastColIdx };
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (bodyOffset <= row.fullEnd || r === rows.length - 1) {
      for (let c = 0; c < row.cells.length; c++) {
        if (bodyOffset <= row.cells[c].end || c === row.cells.length - 1) {
          return { rowIdx: r, colIdx: c };
        }
      }
      return { rowIdx: r, colIdx: Math.max(0, row.cells.length - 1) };
    }
  }

  return { rowIdx: Math.max(0, rows.length - 1), colIdx: 0 };
}

function buildEmptyRowCells(env: TabularEnvMatch, colCount: number): string[] {
  if (env.kind === 'cases') {
    return ['', ''];
  }
  if (env.kind === 'aligned') {
    if (colCount >= 2) {
      return ['', '= '];
    }
    return [''];
  }
  return Array.from({ length: Math.max(1, colCount) }, () => '');
}

function serializeGrid(grid: string[][], multiline: boolean): {
  body: string;
  cellStartOffsets: number[][];
} {
  const rowSeparator = multiline ? ' \\\\\n' : ' \\\\ ';
  let out = multiline ? '\n' : ' ';
  const cellStartOffsets: number[][] = [];

  for (let r = 0; r < grid.length; r++) {
    if (r > 0) out += rowSeparator;
    const rowOffsets: number[] = [];
    for (let c = 0; c < grid[r].length; c++) {
      if (c > 0) out += ' & ';
      rowOffsets.push(out.length);
      out += grid[r][c];
    }
    cellStartOffsets.push(rowOffsets);
  }

  out += multiline ? '\n' : ' ';
  return { body: out, cellStartOffsets };
}

function adjustArraySpec(
  spec: string,
  action: 'addColumnAfter' | 'addColumnBefore' | 'removeColumn',
  colIdx: number
): string {
  // Find column alignment tokens (l, c, r) while preserving vertical rules (|)
  const colPositions: number[] = [];
  for (let i = 0; i < spec.length; i++) {
    if (spec[i] === 'l' || spec[i] === 'c' || spec[i] === 'r') {
      colPositions.push(i);
    }
  }
  if (colPositions.length === 0) {
    return action === 'removeColumn' ? spec : `${spec}c`;
  }

  const clamped = Math.max(0, Math.min(colPositions.length - 1, colIdx));
  if (action === 'addColumnAfter') {
    const pos = colPositions[clamped] + 1;
    return spec.slice(0, pos) + 'c' + spec.slice(pos);
  }
  if (action === 'addColumnBefore') {
    const pos = colPositions[clamped];
    return spec.slice(0, pos) + 'c' + spec.slice(pos);
  }
  if (colPositions.length <= 1) return spec;
  const pos = colPositions[clamped];
  return spec.slice(0, pos) + spec.slice(pos + 1);
}

export interface MutateStructureResult {
  latex: string;
  caretOffset: number;
}

export function mutateTabularEnvironment(
  latex: string,
  command: StructureCommand,
  cursorOffset?: number | null
): MutateStructureResult | null {
  const env = getActiveTabularEnvironment(latex, cursorOffset);
  if (!env) return null;

  if (
    !env.supportsColumns &&
    (command === 'addColumnAfter' ||
      command === 'addColumnBefore' ||
      command === 'removeColumn')
  ) {
    return null;
  }

  const body = latex.slice(env.bodyStart, env.bodyEnd);
  const rows = parseBodyRows(body);
  const targetCols = env.kind === 'cases' ? 2 : env.colCount;
  const grid = normalizeGrid(rows, targetCols);

  const relativeOffset =
    typeof cursorOffset === 'number' &&
    cursorOffset >= env.bodyStart &&
    cursorOffset <= env.bodyEnd
      ? cursorOffset - env.bodyStart
      : null;

  const { rowIdx, colIdx } = findCursorRowCol(rows, relativeOffset);
  let targetRow = rowIdx;
  let targetCol = colIdx;
  let nextArraySpec = env.arraySpec;

  switch (command) {
    case 'addRowAfter': {
      const insertIdx = Math.min(grid.length, rowIdx + 1);
      grid.splice(insertIdx, 0, buildEmptyRowCells(env, targetCols));
      targetRow = insertIdx;
      targetCol = 0;
      break;
    }
    case 'addRowBefore': {
      const insertIdx = Math.max(0, rowIdx);
      grid.splice(insertIdx, 0, buildEmptyRowCells(env, targetCols));
      targetRow = insertIdx;
      targetCol = 0;
      break;
    }
    case 'removeRow': {
      if (grid.length <= 1) return null;
      grid.splice(rowIdx, 1);
      targetRow = Math.max(0, Math.min(grid.length - 1, rowIdx));
      targetCol = Math.max(0, Math.min(grid[targetRow].length - 1, colIdx));
      break;
    }
    case 'addColumnAfter': {
      const insertCol = Math.min(targetCols, colIdx + 1);
      for (const row of grid) {
        row.splice(insertCol, 0, '');
      }
      if (env.kind === 'array' && typeof nextArraySpec === 'string') {
        nextArraySpec = adjustArraySpec(nextArraySpec, 'addColumnAfter', colIdx);
      }
      targetRow = rowIdx;
      targetCol = insertCol;
      break;
    }
    case 'addColumnBefore': {
      const insertCol = Math.max(0, colIdx);
      for (const row of grid) {
        row.splice(insertCol, 0, '');
      }
      if (env.kind === 'array' && typeof nextArraySpec === 'string') {
        nextArraySpec = adjustArraySpec(nextArraySpec, 'addColumnBefore', colIdx);
      }
      targetRow = rowIdx;
      targetCol = insertCol;
      break;
    }
    case 'removeColumn': {
      if (targetCols <= 1) return null;
      for (const row of grid) {
        row.splice(colIdx, 1);
      }
      if (env.kind === 'array' && typeof nextArraySpec === 'string') {
        nextArraySpec = adjustArraySpec(nextArraySpec, 'removeColumn', colIdx);
      }
      targetRow = rowIdx;
      targetCol = Math.max(0, Math.min((grid[targetRow]?.length ?? 1) - 1, colIdx));
      break;
    }
  }

  const preserveMultiline = body.includes('\n');
  const { body: nextBody, cellStartOffsets } = serializeGrid(grid, preserveMultiline);

  let prefix = latex.slice(0, env.bodyStart);
  if (
    env.kind === 'array' &&
    typeof env.arraySpecStart === 'number' &&
    typeof env.arraySpecEnd === 'number' &&
    typeof nextArraySpec === 'string'
  ) {
    prefix =
      latex.slice(0, env.arraySpecStart) +
      `{${nextArraySpec}}` +
      latex.slice(env.arraySpecEnd, env.bodyStart);
  }

  const nextLatex = prefix + nextBody + latex.slice(env.bodyEnd);
  const cellRelOffset =
    cellStartOffsets[targetRow]?.[targetCol] ?? nextBody.length;
  const caretOffset = prefix.length + cellRelOffset;

  return { latex: nextLatex, caretOffset };
}

export function changeMatrixEnvironment(
  latex: string,
  nextEnv: MatrixEnvName,
  cursorOffset?: number | null
): MutateStructureResult | null {
  const env = getActiveTabularEnvironment(latex, cursorOffset);
  if (!env || env.kind !== 'matrix' || env.envName === nextEnv) return null;

  const openTag = `\\begin{${env.envName}}`;
  const closeTag = `\\end{${env.envName}}`;
  const nextOpenTag = `\\begin{${nextEnv}}`;
  const nextCloseTag = `\\end{${nextEnv}}`;

  if (
    !latex.startsWith(openTag, env.start) ||
    !latex.startsWith(closeTag, env.bodyEnd)
  ) {
    return null;
  }

  const nextLatex =
    latex.slice(0, env.start) +
    nextOpenTag +
    latex.slice(env.start + openTag.length, env.bodyEnd) +
    nextCloseTag +
    latex.slice(env.end);

  const delta = nextOpenTag.length - openTag.length;
  const nextCaret =
    typeof cursorOffset === 'number'
      ? Math.max(0, Math.min(nextLatex.length, cursorOffset + delta))
      : env.start + nextOpenTag.length;

  return { latex: nextLatex, caretOffset: nextCaret };
}

export function formatStructureLabel(env: Pick<VisualStructureContext, 'kind' | 'rowCount' | 'colCount'>): string {
  if (env.kind === 'cases') {
    return `${env.rowCount} ${env.rowCount === 1 ? 'Case' : 'Cases'}`;
  }
  if (env.kind === 'aligned') {
    return `${env.rowCount} ${env.rowCount === 1 ? 'Line' : 'Lines'}`;
  }
  return `${env.rowCount}×${env.colCount} ${env.kind === 'array' ? 'Array' : 'Matrix'}`;
}
