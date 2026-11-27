import { SyntaxPlugin } from '../types/folio';
import { CompiledPlugin } from './pluginEngine';

export type BlockType =
  | 'frontmatter'
  | 'empty'
  | 'heading'
  | 'code'
  | 'math-block'
  | 'table'
  | 'task'
  | 'bullet'
  | 'ordered'
  | 'blockquote'
  | 'hr'
  | 'image'
  | 'plugin-block'
  | 'paragraph';

export type TableAlignment = 'left' | 'center' | 'right';

export interface MarkdownBlock {
  id: string;
  type: BlockType;
  startLine: number;
  endLine: number;
  raw: string;
  prefix?: string;
  content: string;
  level?: number;
  indent?: number;
  checked?: boolean;
  orderedMarker?: string;
  language?: string;
  frontmatterLines?: string[];
  tableHeaders?: string[];
  tableAlignments?: TableAlignment[];
  tableRows?: string[][];
  imageAlt?: string;
  imageSrc?: string;
  imageTitle?: string;
  pluginMatch?: {
    plugin: SyntaxPlugin;
    groups: string[];
    fullMatch: string;
  };
}

function isFrontmatterEnd(lines: string[]): number {
  if (lines.length < 2 || lines[0].trim() !== '---') return -1;
  for (let j = 1; j < lines.length; j++) {
    const trimmed = lines[j].trim();
    if (trimmed === '---' || trimmed === '...') {
      return j;
    }
    const looksLikeYaml =
      trimmed === '' ||
      trimmed.startsWith('#') ||
      /^[A-Za-z0-9_.\- ]+\s*:/.test(lines[j]) ||
      /^\s*-\s*/.test(lines[j]);
    if (!looksLikeYaml) return -1;
  }
  return -1;
}

function splitTableCells(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += trimmed[i];
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(separatorLine: string): TableAlignment[] {
  return splitTableCells(separatorLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(':');
    const right = t.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

export function parseMarkdownBlocks(
  markdown: string,
  blockPlugins: CompiledPlugin[]
): MarkdownBlock[] {
  const lines = markdown.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  // 0. Leading YAML Frontmatter (only when --- is the very first line)
  const fmEnd = isFrontmatterEnd(lines);
  if (fmEnd > 0) {
    blocks.push({
      id: 'b_frontmatter',
      type: 'frontmatter',
      startLine: 0,
      endLine: fmEnd,
      raw: lines.slice(0, fmEnd + 1).join('\n'),
      content: lines.slice(1, fmEnd).join('\n'),
      frontmatterLines: lines.slice(1, fmEnd),
    });
    i = fmEnd + 1;
  }

  while (i < lines.length) {
    const line = lines[i];

    // 1. Fenced code block ``` (only when a matching closing ``` exists so typing ``` mid-file never swallows the rest of the note)
    const fenceMatch = line.match(/^(\s*)```(.*)$/);
    if (fenceMatch) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].match(/^\s*```\s*$/)) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        const startLine = i;
        const language = fenceMatch[2].trim();
        blocks.push({
          id: `b_${startLine}`,
          type: 'code',
          startLine,
          endLine: closeIdx,
          raw: lines.slice(startLine, closeIdx + 1).join('\n'),
          content: lines.slice(startLine + 1, closeIdx).join('\n'),
          language,
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // 2. Display Math block $$ ... $$ (only when a matching closing $$ exists so typing $$ mid-file never swallows the rest of the note)
    if (line.trim() === '$$') {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() === '$$') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        const startLine = i;
        blocks.push({
          id: `b_${startLine}`,
          type: 'math-block',
          startLine,
          endLine: closeIdx,
          raw: lines.slice(startLine, closeIdx + 1).join('\n'),
          content: lines.slice(startLine + 1, closeIdx).join('\n'),
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // Single-line display math $$formula$$
    const singleLineMath = line.match(/^\$\$(.+)\$\$\s*$/);
    if (singleLineMath) {
      blocks.push({
        id: `b_${i}`,
        type: 'math-block',
        startLine: i,
        endLine: i,
        raw: line,
        content: singleLineMath[1].trim(),
      });
      i += 1;
      continue;
    }

    // 3. Markdown Table (header |...| + separator |---|)
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const startLine = i;
      const rawHeaders = splitTableCells(line);
      const rawAligns = parseTableAlignments(lines[i + 1]);
      const rawRows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rawRows.push(splitTableCells(lines[i]));
        i += 1;
      }
      const colCount = Math.max(
        1,
        rawHeaders.length,
        rawAligns.length,
        ...rawRows.map((r) => r.length)
      );
      const tableHeaders = Array.from({ length: colCount }, (_, idx) => rawHeaders[idx] ?? '');
      const tableAlignments: TableAlignment[] = Array.from(
        { length: colCount },
        (_, idx) => rawAligns[idx] ?? 'left'
      );
      const tableRows = rawRows.map((r) =>
        Array.from({ length: colCount }, (_, idx) => r[idx] ?? '')
      );
      const endLine = i - 1;
      blocks.push({
        id: `b_${startLine}`,
        type: 'table',
        startLine,
        endLine,
        raw: lines.slice(startLine, endLine + 1).join('\n'),
        content: '',
        tableHeaders,
        tableAlignments,
        tableRows,
      });
      continue;
    }

    // 4. Custom Block Plugins (checked before blockquote/paragraph so > [!NOTE] matches cleanly)
    let matchedPlugin: MarkdownBlock['pluginMatch'] | undefined;
    for (const compiled of blockPlugins) {
      compiled.regex.lastIndex = 0;
      const match = compiled.regex.exec(line);
      if (match) {
        matchedPlugin = {
          plugin: compiled.plugin,
          groups: match.slice(1),
          fullMatch: match[0],
        };
        break;
      }
    }
    if (matchedPlugin) {
      const content = matchedPlugin.groups[matchedPlugin.groups.length - 1] ?? line;
      const prefix =
        content.length <= line.length && line.endsWith(content)
          ? line.slice(0, line.length - content.length)
          : '';
      blocks.push({
        id: `b_${i}`,
        type: 'plugin-block',
        startLine: i,
        endLine: i,
        raw: line,
        prefix,
        content,
        pluginMatch: matchedPlugin,
      });
      i += 1;
      continue;
    }

    // 5. Empty line
    if (line.trim() === '') {
      blocks.push({
        id: `b_${i}`,
        type: 'empty',
        startLine: i,
        endLine: i,
        raw: line,
        content: '',
      });
      i += 1;
      continue;
    }

    // 6. Horizontal rule
    if (/^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/.test(line)) {
      blocks.push({
        id: `b_${i}`,
        type: 'hr',
        startLine: i,
        endLine: i,
        raw: line,
        content: line,
      });
      i += 1;
      continue;
    }

    // 7. Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const content = headingMatch[2];
      blocks.push({
        id: `b_${i}`,
        type: 'heading',
        startLine: i,
        endLine: i,
        raw: line,
        prefix: line.slice(0, line.length - content.length),
        level: headingMatch[1].length,
        content,
      });
      i += 1;
      continue;
    }

    // 8. Task list item
    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*)|())$/);
    if (taskMatch) {
      const content = taskMatch[3] ?? '';
      blocks.push({
        id: `b_${i}`,
        type: 'task',
        startLine: i,
        endLine: i,
        raw: line,
        prefix: line.slice(0, line.length - content.length),
        indent: Math.floor(taskMatch[1].length / 2),
        checked: taskMatch[2].toLowerCase() === 'x',
        content,
      });
      i += 1;
      continue;
    }

    // 9. Bullet list item
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      const content = bulletMatch[2];
      blocks.push({
        id: `b_${i}`,
        type: 'bullet',
        startLine: i,
        endLine: i,
        raw: line,
        prefix: line.slice(0, line.length - content.length),
        indent: Math.floor(bulletMatch[1].length / 2),
        content,
      });
      i += 1;
      continue;
    }

    // 10. Ordered list item
    const orderedMatch = line.match(/^(\s*)(\d+\.)\s+(.*)$/);
    if (orderedMatch) {
      const content = orderedMatch[3];
      blocks.push({
        id: `b_${i}`,
        type: 'ordered',
        startLine: i,
        endLine: i,
        raw: line,
        prefix: line.slice(0, line.length - content.length),
        indent: Math.floor(orderedMatch[1].length / 2),
        orderedMarker: orderedMatch[2],
        content,
      });
      i += 1;
      continue;
    }

    // 11. Blockquote
    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      const content = quoteMatch[1];
      blocks.push({
        id: `b_${i}`,
        type: 'blockquote',
        startLine: i,
        endLine: i,
        raw: line,
        prefix: line.slice(0, line.length - content.length),
        content,
      });
      i += 1;
      continue;
    }

    // 12. Standalone Image ![alt](url "optional title")
    const imageMatch = line.match(/^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/);
    if (imageMatch) {
      blocks.push({
        id: `b_${i}`,
        type: 'image',
        startLine: i,
        endLine: i,
        raw: line,
        content: imageMatch[1],
        imageAlt: imageMatch[1],
        imageSrc: imageMatch[2],
        imageTitle: imageMatch[3],
      });
      i += 1;
      continue;
    }

    // 13. Paragraph
    blocks.push({
      id: `b_${i}`,
      type: 'paragraph',
      startLine: i,
      endLine: i,
      raw: line,
      content: line,
    });
    i += 1;
  }

  return blocks;
}

export function countWords(text: string): number {
  const lines = text.split('\n');
  const fmEnd = isFrontmatterEnd(lines);
  const body = fmEnd > 0 ? lines.slice(fmEnd + 1).join('\n') : text;
  const cleaned = body.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}
