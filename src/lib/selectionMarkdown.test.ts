import assert from 'node:assert/strict';
import test from 'node:test';
import { SyntaxPlugin } from '../types/folio';
import { BUILTIN_PLUGINS } from './defaults';
import { parseMarkdownBlocks } from './markdownEngine';
import { compileActivePlugins } from './pluginEngine';
import {
  applyTextReplacementToDocument,
  assembleCrossBlockSelection,
  startsWithMarkdownBlockSyntax,
} from './selectionMarkdown';

const TEST_PLUGINS: SyntaxPlugin[] = BUILTIN_PLUGINS.map((p) => ({
  ...p,
  ownerId: 'test',
  createdAt: 0,
  updatedAt: 0,
}));

const { blockPlugins } = compileActivePlugins(TEST_PLUGINS);

test('cross-block selection preserves paragraph + display math + callout + blockquote markdown', () => {
  const doc = [
    '## Theorem 1',
    'For all $x \\in \\mathbb{R}$, we have **strict positivity**:',
    '',
    '$$',
    'e^x > 0',
    '$$',
    '',
    '> [!NOTE] Remember',
    '> This holds everywhere.',
  ].join('\n');

  const blocks = parseMarkdownBlocks(doc, blockPlugins);

  // Select from start of heading (hidden "## ") down to end of blockquote continuation
  const res = assembleCrossBlockSelection({
    blocks,
    startBlockIdx: 0,
    endBlockIdx: blocks.length - 1,
    startInline: {
      hasDomPrefix: false,
      fullDomMd: blocks[0].content,
      offset: 0,
    },
    endInline: {
      hasDomPrefix: false,
      fullDomMd: blocks[blocks.length - 1].content,
      offset: blocks[blocks.length - 1].content.length,
    },
  });

  assert.equal(res.markdown, doc);
  assert.equal(res.beforeRaw, '');
  assert.equal(res.afterRaw, '');
});

test('mid-line start excludes hidden start prefix while keeping hidden prefix on subsequent lines', () => {
  const doc = [
    '## Heading One',
    '- Bullet **item**',
    '> Quote line',
  ].join('\n');

  const blocks = parseMarkdownBlocks(doc, blockPlugins);
  // Start at "One" (offset 8 in "Heading One"), end at "Quote" (offset 5 in "Quote line")
  const res = assembleCrossBlockSelection({
    blocks,
    startBlockIdx: 0,
    endBlockIdx: 2,
    startInline: {
      hasDomPrefix: false,
      fullDomMd: blocks[0].content,
      offset: 8,
    },
    endInline: {
      hasDomPrefix: false,
      fullDomMd: blocks[2].content,
      offset: 5,
    },
  });

  assert.equal(res.markdown, 'One\n- Bullet **item**\n> Quote');
  assert.equal(res.beforeRaw, '## Heading ');
  assert.equal(res.afterRaw, ' line');

  // Verify Cut produces valid merged markdown
  const afterCut = applyTextReplacementToDocument(
    doc,
    blocks[0].startLine,
    blocks[2].endLine,
    res.beforeRaw,
    '',
    res.afterRaw
  );
  assert.equal(afterCut.nextContent, '## Heading  line');
  assert.equal(afterCut.targetLine, 0);
  assert.equal(afterCut.targetRawOffset, '## Heading '.length);
});

test('cross-block selection ending inside an atomic math block includes full $$ delimiters', () => {
  const doc = [
    'Intro paragraph',
    '',
    '$$',
    '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
    '$$',
    '',
    'Outro paragraph',
  ].join('\n');

  const blocks = parseMarkdownBlocks(doc, blockPlugins);
  const mathIdx = blocks.findIndex((b) => b.type === 'math-block');
  assert.ok(mathIdx > 0);

  const res = assembleCrossBlockSelection({
    blocks,
    startBlockIdx: 0,
    endBlockIdx: mathIdx,
    startInline: {
      hasDomPrefix: false,
      fullDomMd: blocks[0].content,
      offset: 6, // "paragraph"
    },
    endInline: null, // atomic math block
  });

  assert.equal(res.markdown, 'paragraph\n\n$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$');
  assert.equal(res.beforeRaw, 'Intro ');
  assert.equal(res.afterRaw, '');

  const afterCut = applyTextReplacementToDocument(
    doc,
    blocks[0].startLine,
    blocks[mathIdx].endLine,
    res.beforeRaw,
    '',
    res.afterRaw
  );
  assert.equal(afterCut.nextContent, 'Intro \n\nOutro paragraph');
});

test('cross-block selection spanning code block, table, image, and hr preserves all raw syntax', () => {
  const doc = [
    'Before',
    '```ts',
    'const x = 1;',
    '```',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '![diagram](./assets/img.png)',
    '---',
    'After',
  ].join('\n');

  const blocks = parseMarkdownBlocks(doc, blockPlugins);
  const res = assembleCrossBlockSelection({
    blocks,
    startBlockIdx: 0,
    endBlockIdx: blocks.length - 1,
    startInline: { hasDomPrefix: false, fullDomMd: 'Before', offset: 0 },
    endInline: { hasDomPrefix: false, fullDomMd: 'After', offset: 5 },
  });

  assert.equal(res.markdown, doc);
});

test('selection ending at column 0 of next non-empty line does not pull in its hidden prefix', () => {
  const doc = ['First line', '## Second line'].join('\n');
  const blocks = parseMarkdownBlocks(doc, blockPlugins);

  const res = assembleCrossBlockSelection({
    blocks,
    startBlockIdx: 0,
    endBlockIdx: 1,
    startInline: { hasDomPrefix: false, fullDomMd: blocks[0].content, offset: 0 },
    endInline: { hasDomPrefix: false, fullDomMd: blocks[1].content, offset: 0 },
  });

  assert.equal(res.markdown, 'First line\n');
  assert.equal(res.beforeRaw, '');
  assert.equal(res.afterRaw, '## Second line');

  // Cutting removes First line + newline, leaving ## Second line intact
  const afterCut = applyTextReplacementToDocument(
    doc,
    blocks[0].startLine,
    blocks[1].endLine,
    res.beforeRaw,
    '',
    res.afterRaw
  );
  assert.equal(afterCut.nextContent, '## Second line');
});

test('applyTextReplacementToDocument handles multi-line paste replacing a selection', () => {
  const doc = ['Line 0', 'Hello world here', 'Line 2'].join('\n');
  const res = applyTextReplacementToDocument(
    doc,
    1,
    1,
    'Hello ',
    'new first\nnew second',
    ' here'
  );

  assert.equal(res.nextContent, ['Line 0', 'Hello new first', 'new second here', 'Line 2'].join('\n'));
  assert.equal(res.targetLine, 2);
  assert.equal(res.targetRawOffset, 'new second'.length);
});

test('startsWithMarkdownBlockSyntax detects headings, lists, fences, math, tables, images, hr', () => {
  assert.equal(startsWithMarkdownBlockSyntax('## Heading'), true);
  assert.equal(startsWithMarkdownBlockSyntax('- item'), true);
  assert.equal(startsWithMarkdownBlockSyntax('1. item'), true);
  assert.equal(startsWithMarkdownBlockSyntax('> quote'), true);
  assert.equal(startsWithMarkdownBlockSyntax('```ts\ncode\n```'), true);
  assert.equal(startsWithMarkdownBlockSyntax('$$\nx^2\n$$'), true);
  assert.equal(startsWithMarkdownBlockSyntax('| a | b |'), true);
  assert.equal(startsWithMarkdownBlockSyntax('![alt](https://a.com/x.png)'), true);
  assert.equal(startsWithMarkdownBlockSyntax('---'), true);
  assert.equal(startsWithMarkdownBlockSyntax('plain text'), false);
});
