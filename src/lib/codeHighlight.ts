export type CodeTokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type'
  | 'operator'
  | 'key';

export interface CodeToken {
  text: string;
  kind: CodeTokenKind;
}

export interface CodeDiagnostic {
  line: number;
  message: string;
}

export const CODE_TOKEN_CLASSES: Record<CodeTokenKind, string> = {
  plain: 'text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7]',
  keyword: 'text-[#7C3AED] sepia:text-[#6D28D9] dark:text-[#C084FC] font-medium',
  string: 'text-[#059669] sepia:text-[#15803D] dark:text-[#6EE7B7]',
  comment: 'text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A] italic',
  number: 'text-[#D97706] sepia:text-[#B45309] dark:text-[#FBBF24]',
  type: 'text-[#0284C7] sepia:text-[#0369A1] dark:text-[#7DD3FC]',
  operator: 'text-[#64748B] sepia:text-[#786552] dark:text-[#94A3B8]',
  key: 'text-[#2563EB] sepia:text-[#1D4ED8] dark:text-[#93C5FD]',
};

const KEYWORDS = new Set([
  'abstract',
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'def',
  'defer',
  'delete',
  'do',
  'elif',
  'else',
  'enum',
  'except',
  'export',
  'extends',
  'false',
  'finally',
  'fn',
  'for',
  'from',
  'func',
  'function',
  'global',
  'go',
  'if',
  'impl',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'is',
  'lambda',
  'let',
  'match',
  'mut',
  'new',
  'nil',
  'none',
  'None',
  'not',
  'null',
  'or',
  'package',
  'pass',
  'private',
  'protected',
  'pub',
  'public',
  'raise',
  'readonly',
  'return',
  'self',
  'static',
  'struct',
  'super',
  'switch',
  'this',
  'throw',
  'throws',
  'true',
  'True',
  'False',
  'try',
  'type',
  'typeof',
  'undefined',
  'use',
  'using',
  'var',
  'void',
  'where',
  'while',
  'with',
  'yield',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'CREATE',
  'TABLE',
  'JOIN',
  'LEFT',
  'RIGHT',
  'INNER',
  'ON',
  'GROUP',
  'BY',
  'ORDER',
  'LIMIT',
  'AS',
  'AND',
  'OR',
  'NOT',
]);

function normalizeLang(lang?: string): string {
  return (lang || '').trim().toLowerCase();
}

function usesHashComment(lang: string): boolean {
  return ['py', 'python', 'sh', 'bash', 'zsh', 'shell', 'yaml', 'yml', 'toml', 'rb', 'ruby', 'r'].includes(
    lang
  );
}

function usesSlashComment(lang: string): boolean {
  if (!lang) return true;
  return ![
    'py',
    'python',
    'sh',
    'bash',
    'zsh',
    'shell',
    'yaml',
    'yml',
    'toml',
    'html',
    'xml',
    'md',
    'markdown',
    'sql',
  ].includes(lang);
}

export function tokenizeCodeLines(code: string, language?: string): CodeToken[][] {
  const lang = normalizeLang(language);
  const hashComment = usesHashComment(lang);
  const slashComment = usesSlashComment(lang);
  const isSql = lang === 'sql';
  const isHtml = lang === 'html' || lang === 'xml' || lang === 'svg';

  const lines = code.split('\n');
  const result: CodeToken[][] = [];
  let inBlockComment = false;

  for (const line of lines) {
    const tokens: CodeToken[] = [];
    let i = 0;

    const pushToken = (kind: CodeTokenKind, text: string) => {
      if (!text) return;
      const last = tokens[tokens.length - 1];
      if (last && last.kind === kind) {
        last.text += text;
      } else {
        tokens.push({ kind, text });
      }
    };

    while (i < line.length) {
      if (inBlockComment) {
        const endMarker = isHtml ? '-->' : '*/';
        const endIdx = line.indexOf(endMarker, i);
        if (endIdx === -1) {
          pushToken('comment', line.slice(i));
          i = line.length;
        } else {
          pushToken('comment', line.slice(i, endIdx + endMarker.length));
          i = endIdx + endMarker.length;
          inBlockComment = false;
        }
        continue;
      }

      if (isHtml && line.startsWith('<!--', i)) {
        const endIdx = line.indexOf('-->', i + 4);
        if (endIdx === -1) {
          pushToken('comment', line.slice(i));
          inBlockComment = true;
          i = line.length;
        } else {
          pushToken('comment', line.slice(i, endIdx + 3));
          i = endIdx + 3;
        }
        continue;
      }

      if (slashComment && line.startsWith('//', i)) {
        pushToken('comment', line.slice(i));
        break;
      }

      if (slashComment && line.startsWith('/*', i)) {
        const endIdx = line.indexOf('*/', i + 2);
        if (endIdx === -1) {
          pushToken('comment', line.slice(i));
          inBlockComment = true;
          break;
        }
        pushToken('comment', line.slice(i, endIdx + 2));
        i = endIdx + 2;
        continue;
      }

      if (hashComment && line[i] === '#') {
        pushToken('comment', line.slice(i));
        break;
      }

      if (isSql && line.startsWith('--', i)) {
        pushToken('comment', line.slice(i));
        break;
      }

      const ch = line[i];

      // Quoted strings / template literals
      if (ch === '"' || ch === "'" || ch === '`') {
        const quote = ch;
        let j = i + 1;
        while (j < line.length) {
          if (line[j] === '\\' && j + 1 < line.length) {
            j += 2;
            continue;
          }
          if (line[j] === quote) {
            j += 1;
            break;
          }
          j += 1;
        }
        const rawStr = line.slice(i, j);
        // Check if JSON / JS object key ("key":)
        let after = j;
        while (after < line.length && line[after] === ' ') after += 1;
        if (quote === '"' && line[after] === ':') {
          pushToken('key', rawStr);
        } else {
          pushToken('string', rawStr);
        }
        i = j;
        continue;
      }

      // HTML / JSX tag name
      if (isHtml && ch === '<') {
        const tagMatch = line.slice(i).match(/^<\/?[A-Za-z][A-Za-z0-9:-]*/);
        if (tagMatch) {
          pushToken('operator', tagMatch[0].startsWith('</') ? '</' : '<');
          const tagName = tagMatch[0].replace(/^<\/?/, '');
          pushToken('keyword', tagName);
          i += tagMatch[0].length;
          continue;
        }
      }

      // Numbers
      if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
        const numMatch = line
          .slice(i)
          .match(/^(?:0x[0-9a-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)/);
        if (numMatch) {
          pushToken('number', numMatch[0]);
          i += numMatch[0].length;
          continue;
        }
      }

      // Identifiers, keywords, PascalCase types, object keys
      if (/[A-Za-z_$]/.test(ch)) {
        const idMatch = line.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
        if (idMatch) {
          const word = idMatch[0];
          let after = i + word.length;
          while (after < line.length && line[after] === ' ') after += 1;

          if (KEYWORDS.has(word)) {
            pushToken('keyword', word);
          } else if (line[after] === ':' && !line.startsWith('::', after)) {
            pushToken('key', word);
          } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
            pushToken('type', word);
          } else {
            pushToken('plain', word);
          }
          i += word.length;
          continue;
        }
      }

      // Operators / punctuation
      if (/[=+\-*/%<>!&|^~?:;,.(){}[\]]/.test(ch)) {
        pushToken('operator', ch);
        i += 1;
        continue;
      }

      pushToken('plain', ch);
      i += 1;
    }

    result.push(tokens);
  }

  return result;
}

export function getCodeDiagnostics(code: string, language?: string): CodeDiagnostic[] {
  const trimmed = code.trim();
  if (!trimmed) return [];

  const lang = normalizeLang(language);
  const diagnostics: CodeDiagnostic[] = [];

  if (lang === 'json') {
    try {
      JSON.parse(code);
      return [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      const lineMatch = msg.match(/line\s+(\d+)/i);
      const posMatch = msg.match(/position\s+(\d+)/i);
      let line = lineMatch ? Number(lineMatch[1]) : 1;
      if (!lineMatch && posMatch) {
        const pos = Math.min(Number(posMatch[1]) || 0, code.length);
        line = code.slice(0, pos).split('\n').length;
      }
      diagnostics.push({ line, message: `JSON: ${msg.replace(/\s*\(line.*$/i, '')}` });
      return diagnostics;
    }
  }

  const hashComment = usesHashComment(lang);
  const slashComment = usesSlashComment(lang);
  const isPython = lang === 'py' || lang === 'python';
  const skipLint = lang === 'md' || lang === 'markdown' || lang === 'text' || lang === 'txt';
  if (skipLint) return [];

  const stack: Array<{ ch: '(' | '{' | '['; line: number }> = [];
  const matchingOpen: Record<string, '(' | '{' | '['> = {
    ')': '(',
    '}': '{',
    ']': '[',
  };
  const expectedClose: Record<'(' | '{' | '[', string> = {
    '(': ')',
    '{': '}',
    '[': ']',
  };

  let inBlockComment = false;
  let blockCommentStartLine = 1;
  let inBacktick = false;
  let backtickStartLine = 1;
  let inTripleQuote: string | null = null;

  const lines = code.split('\n');
  for (let lIdx = 0; lIdx < lines.length; lIdx++) {
    const lineNum = lIdx + 1;
    const line = lines[lIdx];
    let inSingleQuote = false;
    let inDoubleQuote = false;
    let quoteStartIdx = -1;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];

      if (inBlockComment) {
        if (line.startsWith('*/', i)) {
          inBlockComment = false;
          i += 1;
        }
        continue;
      }

      if (inTripleQuote) {
        if (line.startsWith(inTripleQuote, i)) {
          inTripleQuote = null;
          i += 2;
        }
        continue;
      }

      if (inBacktick) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === '`') {
          inBacktick = false;
        }
        continue;
      }

      if (inSingleQuote || inDoubleQuote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if ((inSingleQuote && ch === "'") || (inDoubleQuote && ch === '"')) {
          inSingleQuote = false;
          inDoubleQuote = false;
        }
        continue;
      }

      if (slashComment && line.startsWith('//', i)) break;
      if (slashComment && line.startsWith('/*', i)) {
        inBlockComment = true;
        blockCommentStartLine = lineNum;
        i += 1;
        continue;
      }
      if (hashComment && ch === '#') break;

      if (isPython && (line.startsWith('"""', i) || line.startsWith("'''", i))) {
        inTripleQuote = line.slice(i, i + 3);
        i += 2;
        continue;
      }

      if (ch === "'") {
        inSingleQuote = true;
        quoteStartIdx = i;
        continue;
      }
      if (ch === '"') {
        inDoubleQuote = true;
        quoteStartIdx = i;
        continue;
      }
      if (ch === '`' && !isPython) {
        inBacktick = true;
        backtickStartLine = lineNum;
        continue;
      }

      if (ch === '(' || ch === '{' || ch === '[') {
        stack.push({ ch, line: lineNum });
      } else if (ch === ')' || ch === '}' || ch === ']') {
        const needed = matchingOpen[ch];
        const top = stack[stack.length - 1];
        if (!top) {
          diagnostics.push({ line: lineNum, message: `Unexpected '${ch}'` });
        } else if (top.ch !== needed) {
          diagnostics.push({
            line: lineNum,
            message: `Expected '${expectedClose[top.ch]}' (opened line ${top.line}), found '${ch}'`,
          });
          stack.pop();
        } else {
          stack.pop();
        }
      }
    }

    if (inSingleQuote || inDoubleQuote) {
      // Ignore single-quote apostrophes in comments/prose unless obviously code string
      const quoteChar = inSingleQuote ? "'" : '"';
      if (quoteStartIdx >= 0) {
        diagnostics.push({
          line: lineNum,
          message: `Unclosed ${quoteChar} string`,
        });
      }
    }
  }

  if (inBlockComment) {
    diagnostics.push({ line: blockCommentStartLine, message: `Unclosed '/*' comment` });
  }
  if (inBacktick) {
    diagnostics.push({ line: backtickStartLine, message: 'Unclosed template literal' });
  }
  for (const open of stack) {
    diagnostics.push({
      line: open.line,
      message: `Unclosed '${open.ch}'`,
    });
  }

  return diagnostics.slice(0, 6);
}
