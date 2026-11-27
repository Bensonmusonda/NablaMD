export type SmartAutoCloseResult =
  | {
      kind: 'edit';
      nextText: string;
      nextCaret: number;
    }
  | {
      kind: 'convert-to-math-block';
    };

const OPENING_BOUNDARY_RE = /[\s([{'"—–-]/;
const CLOSING_BOUNDARY_RE = /[\s)\]}'".,;:!?]/;

function isOpeningBoundary(ch: string | undefined): boolean {
  return !ch || OPENING_BOUNDARY_RE.test(ch);
}

function isClosingBoundary(ch: string | undefined): boolean {
  return !ch || CLOSING_BOUNDARY_RE.test(ch);
}

function isEscaped(before: string): boolean {
  let slashes = 0;
  for (let i = before.length - 1; i >= 0 && before[i] === '\\'; i -= 1) {
    slashes += 1;
  }
  return slashes % 2 === 1;
}

function countUnescapedChar(text: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === ch) count += 1;
  }
  return count;
}

function countDoubleMarker(text: string, marker: string): number {
  let count = 0;
  for (let i = 0; i < text.length - 1; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === marker[0] && text[i + 1] === marker[1]) {
      count += 1;
      i += 1;
    }
  }
  return count;
}

function handleDoubleCharDelimiter(
  ch: '*' | '~' | '=',
  lineText: string,
  pos: number
): SmartAutoCloseResult | null {
  const before = lineText.slice(0, pos);
  const after = lineText.slice(pos);
  if (isEscaped(before)) return null;

  const marker = ch + ch;
  const totalMarkers = countDoubleMarker(lineText, marker);

  // 1. Smart skip-over when stepping through an already-present closing delimiter
  // Case A: right before `**` inside an open `**text|**`
  if (after.startsWith(marker) && !before.endsWith(ch)) {
    const markersBefore = countDoubleMarker(before, marker);
    if (markersBefore % 2 === 1 && totalMarkers % 2 === 0) {
      return {
        kind: 'edit',
        nextText: lineText,
        nextCaret: pos + 1,
      };
    }
  }
  // Case B: second char of skip-over (`**text*|*`)
  if (
    after.startsWith(ch) &&
    !after.startsWith(marker) &&
    before.endsWith(ch) &&
    !before.endsWith(marker) &&
    totalMarkers % 2 === 0
  ) {
    return {
      kind: 'edit',
      nextText: lineText,
      nextCaret: pos + 1,
    };
  }
  // Case C: inside an empty auto-closed pair (`**|**`) — skip instead of creating `******`
  if (before.endsWith(marker) && after.startsWith(marker)) {
    return {
      kind: 'edit',
      nextText: lineText,
      nextCaret: pos + 1,
    };
  }

  // 2. Smart auto-close when completing an opening `**`, `~~`, or `==`
  if (
    before.endsWith(ch) &&
    !before.endsWith(marker) &&
    !after.startsWith(ch) &&
    isOpeningBoundary(before[before.length - 2]) &&
    isClosingBoundary(after[0]) &&
    totalMarkers % 2 === 0
  ) {
    return {
      kind: 'edit',
      nextText: `${before}${ch}${marker}${after}`,
      nextCaret: pos + 1,
    };
  }

  return null;
}

/**
 * Computes smart auto-closing, skip-over, display-math block promotion,
 * selection wrapping, and empty-pair backspace for Markdown delimiters.
 */
export function computeSmartAutoClose(params: {
  key: string;
  lineText: string;
  selStart: number;
  selEnd: number;
  isLiveMode: boolean;
  allowBlockMathPromotion?: boolean;
}): SmartAutoCloseResult | null {
  const {
    key,
    lineText,
    selStart,
    selEnd,
    isLiveMode,
    allowBlockMathPromotion = true,
  } = params;

  const start = Math.max(0, Math.min(selStart, selEnd));
  const end = Math.max(start, Math.max(selStart, selEnd));

  // Wrap non-empty selection with single-char symmetric delimiters (`$` or `` ` ``)
  if (start !== end) {
    if (key === '$' || key === '`') {
      const selected = lineText.slice(start, end);
      if (!selected.includes('\n')) {
        const nextText = `${lineText.slice(0, start)}${key}${selected}${key}${lineText.slice(end)}`;
        return {
          kind: 'edit',
          nextText,
          nextCaret: end + 2,
        };
      }
    }
    return null;
  }

  const pos = start;
  const before = lineText.slice(0, pos);
  const after = lineText.slice(pos);

  // Smart pair deletion when pressing Backspace inside an empty auto-closed pair
  if (key === 'Backspace') {
    if (
      (before.endsWith('**') && after.startsWith('**')) ||
      (before.endsWith('~~') && after.startsWith('~~')) ||
      (before.endsWith('==') && after.startsWith('=='))
    ) {
      return {
        kind: 'edit',
        nextText: `${before.slice(0, -2)}${after.slice(2)}`,
        nextCaret: pos - 2,
      };
    }
    if (
      before.endsWith('$') &&
      after.startsWith('$') &&
      !isEscaped(before.slice(0, -1)) &&
      !before.endsWith('$$')
    ) {
      return {
        kind: 'edit',
        nextText: `${before.slice(0, -1)}${after.slice(1)}`,
        nextCaret: pos - 1,
      };
    }
    if (
      before.endsWith('`') &&
      after.startsWith('`') &&
      !isEscaped(before.slice(0, -1)) &&
      !before.endsWith('``')
    ) {
      return {
        kind: 'edit',
        nextText: `${before.slice(0, -1)}${after.slice(1)}`,
        nextCaret: pos - 1,
      };
    }
    return null;
  }

  // Inline math `$` and standalone display math `$$`
  if (key === '$') {
    if (isEscaped(before)) return null;

    // Typing second `$` on an otherwise blank line (`$|` or `$|$`) -> closed display math block!
    const isBlankMathLine =
      allowBlockMathPromotion &&
      before.trim() === '$' &&
      (after.trim() === '' || after.trim() === '$');
    if (isBlankMathLine) {
      if (isLiveMode) {
        return { kind: 'convert-to-math-block' };
      }
      const leadingSpaces = before.slice(0, before.indexOf('$'));
      const blockText = `${leadingSpaces}$$\n${leadingSpaces}\n${leadingSpaces}$$`;
      return {
        kind: 'edit',
        nextText: blockText,
        nextCaret: leadingSpaces.length + 3 + leadingSpaces.length,
      };
    }

    // Inside empty `$|$` mid-line: skip past closing `$` rather than creating `$$$`
    if (before.endsWith('$') && after.startsWith('$')) {
      return {
        kind: 'edit',
        nextText: lineText,
        nextCaret: pos + 1,
      };
    }

    // Smart skip-over closing `$` when inside `$expr|$`
    if (after.startsWith('$')) {
      const dollarsBefore = countUnescapedChar(before, '$');
      if (dollarsBefore % 2 === 1) {
        return {
          kind: 'edit',
          nextText: lineText,
          nextCaret: pos + 1,
        };
      }
    }

    // Smart auto-close opening `$` -> `$|$`
    const totalDollars = countUnescapedChar(lineText, '$');
    if (
      totalDollars % 2 === 0 &&
      !before.endsWith('$') &&
      !after.startsWith('$') &&
      isOpeningBoundary(before[before.length - 1]) &&
      isClosingBoundary(after[0])
    ) {
      return {
        kind: 'edit',
        nextText: `${before}$$${after}`,
        nextCaret: pos + 1,
      };
    }

    return null;
  }

  // Inline code `` ` `` (preserves typing triple backticks ``` for code blocks)
  if (key === '`') {
    if (isEscaped(before)) return null;

    // On a blank line with auto-closed `` `|` ``, typing a 2nd backtick unwraps the auto-close
    // so the user can smoothly type ``` for a fenced code block
    if (before.trim() === '`' && after === '`') {
      return {
        kind: 'edit',
        nextText: `${before}\``,
        nextCaret: pos + 1,
      };
    }

    // Skip-over closing backtick inside `` `code|` ``
    if (after.startsWith('`') && !before.endsWith('``')) {
      const ticksBefore = countUnescapedChar(before, '`');
      if (ticksBefore % 2 === 1) {
        return {
          kind: 'edit',
          nextText: lineText,
          nextCaret: pos + 1,
        };
      }
    }

    // Auto-close opening backtick -> `` `|` ``
    const totalTicks = countUnescapedChar(lineText, '`');
    if (
      totalTicks % 2 === 0 &&
      !before.endsWith('`') &&
      !after.startsWith('`') &&
      isOpeningBoundary(before[before.length - 1]) &&
      isClosingBoundary(after[0])
    ) {
      return {
        kind: 'edit',
        nextText: `${before}\`\`${after}`,
        nextCaret: pos + 1,
      };
    }

    return null;
  }

  if (key === '*' || key === '~' || key === '=') {
    return handleDoubleCharDelimiter(key, lineText, pos);
  }

  return null;
}
