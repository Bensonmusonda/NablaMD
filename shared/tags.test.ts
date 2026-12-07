import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dedupeTags,
  extractAllTags,
  extractFrontmatterTags,
  extractInlineTags,
  normalizeTag,
} from './tags.ts';
import { applyEditToText, validateEditResult } from './aiEdits.ts';
import { getDashShortcutAction } from '../src/components/editor/useLiveBlockKeyboard.ts';
import {
  convertPropertyToTags,
  FrontmatterProperty,
  getPropertyTypeHint,
  inferPropertyType,
  parseYamlFrontmatter,
  savePropertyTypeHint,
  serializeYamlFrontmatter,
} from '../src/lib/frontmatter.ts';
import { parseMarkdownBlocks } from '../src/lib/markdownEngine.ts';

// ============================================================================
// 1. normalizeTag table
// ============================================================================

test('normalizeTag: full normalization & validation table', () => {
  const cases: Array<[string, string]> = [
    ['physics', 'physics'],
    ['#physics', 'physics'],
    ['  ##Physics  ', 'physics'],
    ['Linear Algebra', 'linear-algebra'],
    ['  quantum   mechanics  ', 'quantum-mechanics'],
    ['math/Linear-Algebra', 'math/linear-algebra'],
    ['math///linear//algebra', 'math/linear/algebra'],
    ['///leading-and-trailing///', 'leading-and-trailing'],
    ['---dashes---', 'dashes'],
    ['/-mixed-/', 'mixed'],
    ['c_sharp', 'c_sharp'],
    ['v2', 'v2'],
    ['2026-04', '2026-04'],
    ['café/latte', 'café/latte'],
    ['日本語', '日本語'],
    ['Ελληνικά/Άλγεβρα', 'ελληνικά/άλγεβρα'],
    ['fff', 'fff'],
    ['#fff', 'fff'],
    // Pure digits are not tags
    ['123', ''],
    ['#123', ''],
    ['0000', ''],
    // Punctuation-only / empty
    ['', ''],
    ['   ', ''],
    ['#', ''],
    ['---', ''],
    ['///', ''],
    ['!@#$%^&*()', ''],
    // Strips unsafe HTML characters while keeping only allowed tag chars
    ['#<img src=x onerror=alert(1)>', 'img-srcx-onerroralert1'],
    ['#"><script>', 'script'],
    // Length boundary: 64 chars allowed, 65 chars rejected
    ['a'.repeat(64), 'a'.repeat(64)],
    ['a'.repeat(65), ''],
  ];

  for (const [input, expected] of cases) {
    assert.equal(
      normalizeTag(input),
      expected,
      `normalizeTag(${JSON.stringify(input)}) expected ${JSON.stringify(expected)}`
    );
  }
});

// ============================================================================
// 2. dedupeTags
// ============================================================================

test('dedupeTags: case-insensitive deduplication preserving first normalized form and order', () => {
  assert.deepEqual(
    dedupeTags(['#Physics', 'MATH/Linear', 'physics', '  math/linear  ', '#123', '', 'Quantum', 'QUANTUM']),
    ['physics', 'math/linear', 'quantum']
  );

  // Inner whitespace normalizes to '-' and dedupes against hyphenated equivalent
  assert.deepEqual(
    dedupeTags(['Linear Algebra', 'linear-algebra', 'LINEAR   ALGEBRA', 'Topology']),
    ['linear-algebra', 'topology']
  );
});

// ============================================================================
// 3. extractInlineTags
// ============================================================================

test('extractInlineTags: extracts valid inline tags and ignores excluded contexts', () => {
  const md = [
    '---',
    'title: #ignored-in-frontmatter',
    'tags:',
    '  - fm-only',
    '---',
    '',
    '# Heading Not A Tag',
    '## Another Heading',
    '##MalformedHeading',
    '',
    'Start of line:',
    '#physics and #Math/Linear-Algebra and #c_sharp and #café/latte and #日本語.',
    '',
    'Hex color in prose #fff is extracted as a tag, but #123 and #000 are pure digits and ignored.',
    'Escaped \\#escaped-tag is ignored. Word#midword is ignored.',
    '',
    'Inline code `#code-tag` and ``#double-code`` and hex `#fff` in code are ignored.',
    'Inline math $x + #math-inline$ is ignored.',
    '',
    '$$',
    'a + #math-block = b',
    '$$',
    '',
    'Single-line math $$#single-line-math$$ is ignored.',
    '',
    '```ts',
    'const color = "#fff"; // #fenced-backtick',
    '```',
    '',
    '~~~python',
    '#fenced-tilde',
    '~~~',
    '',
    '<!-- #single-line-comment -->',
    '<!--',
    '#multi-line-comment',
    '-->',
    '',
    'Link [label text #link-label](https://example.com/#link-dest) and [frag](#anchor-dest).',
    'Image ![alt](https://example.com/img.png#img-frag).',
    'Bare URL https://example.com/path#url-frag and http://foo.bar/#another-frag.',
    'Wiki links [[Other Note#wiki-heading]] and [[Note #wiki-tag|Alias #wiki-alias]].',
    '',
    'Hostile #<img src=x onerror=alert(1)> and #"><script>alert(1)</script> are not valid tags.',
    'Final tag after tab:\t#after-tab',
  ].join('\n');

  const tags = extractInlineTags(md);
  assert.deepEqual(tags, [
    'physics',
    'math/linear-algebra',
    'c_sharp',
    'café/latte',
    '日本語',
    'fff',
    'link-label',
    'after-tab',
  ]);
});

test('extractInlineTags: hex color #fff in prose vs inside inline and fenced code', () => {
  assert.deepEqual(extractInlineTags('Color #fff in text'), ['fff']);
  assert.deepEqual(extractInlineTags('Color `#fff` in inline code'), []);
  assert.deepEqual(extractInlineTags('```css\ncolor: #fff;\n```'), []);
  assert.deepEqual(extractInlineTags('~~~css\ncolor: #fff;\n~~~'), []);
  // Numeric hex color like #123 or #123456 is rejected because it contains no non-digit
  assert.deepEqual(extractInlineTags('Number #123 and #123456'), []);
  // Alphanumeric hex like #a1b2c3 in prose has non-digits so it is valid outside code
  assert.deepEqual(extractInlineTags('Swatch #a1b2c3 and `#a1b2c3`'), ['a1b2c3']);
});

test('extractInlineTags: caps at 50 distinct tags per note', () => {
  const manyTags = Array.from({ length: 65 }, (_, i) => `#tag-${i + 1}`).join(' ');
  const extracted = extractInlineTags(manyTags);
  assert.equal(extracted.length, 50);
  assert.equal(extracted[0], 'tag-1');
  assert.equal(extracted[49], 'tag-50');
  assert.equal(extracted.includes('tag-51'), false);
});

// ============================================================================
// 4. extractFrontmatterTags & extractAllTags
// ============================================================================

test('extractFrontmatterTags: supports YAML block list, flow list, comma-separated string & case-insensitive key', () => {
  // 1. YAML block list
  const blockYaml = [
    '---',
    'title: Notes',
    'tags:',
    '  - Physics',
    '  - "Math/Linear Algebra"',
    '  - #quantum',
    '  - physics',
    '  - 123',
    '---',
    'Body',
  ].join('\n');
  assert.deepEqual(extractFrontmatterTags(blockYaml), ['physics', 'math/linear-algebra', 'quantum']);

  // 2. YAML flow list with capitalized key
  const flowYaml = [
    '---',
    'Tags: [Calculus, "PDE", calculus, \'#ODE\']',
    '---',
    'Body',
  ].join('\n');
  assert.deepEqual(extractFrontmatterTags(flowYaml), ['calculus', 'pde', 'ode']);

  // 3. Comma-separated string with uppercase key
  const csvYaml = [
    '---',
    'TAGS: Physics, Linear Algebra, #Topology, physics',
    '---',
    'Body',
  ].join('\n');
  assert.deepEqual(extractFrontmatterTags(csvYaml), ['physics', 'linear-algebra', 'topology']);

  // 4. Single scalar tag
  const scalarYaml = ['---', 'tags: Quantum', '---'].join('\n');
  assert.deepEqual(extractFrontmatterTags(scalarYaml), ['quantum']);

  // 5. Missing frontmatter or missing tags key
  assert.deepEqual(extractFrontmatterTags('# Just a heading\n#inline'), []);
  assert.deepEqual(extractFrontmatterTags('---\ntitle: No tags\n---\nBody'), []);
});

test('extractAllTags: returns normalized, deduped union of frontmatter and inline tags', () => {
  const md = [
    '---',
    'Tags: [Physics, Math/Calculus]',
    '---',
    '',
    'Notes on #physics and #Quantum and #math/calculus and #café.',
  ].join('\n');

  assert.deepEqual(extractAllTags(md), ['physics', 'math/calculus', 'quantum', 'café']);
});

// ============================================================================
// 5. Part A: "---" start-of-note shortcut (getDashShortcutAction)
// ============================================================================

test('Part A getDashShortcutAction: line 0 as hr, line 0 as paragraph, existing properties, line 3, raw, read, empty', () => {
  // 1. Line 0 classified as 'hr' (what parseMarkdownBlocks produces as soon as "---" is typed)
  const hrNoteBlocks = parseMarkdownBlocks('---\nSome body text', []);
  assert.equal(hrNoteBlocks[0].type, 'hr');
  assert.equal(hrNoteBlocks[0].startLine, 0);
  assert.equal(
    getDashShortcutAction({
      blocks: hrNoteBlocks,
      block: hrNoteBlocks[0],
      curText: '---',
      editorMode: 'live',
    }),
    'properties'
  );

  // 2. Line 0 classified as 'paragraph' (e.g. while block is still typed as paragraph)
  const paraBlock = {
    id: 'b_0',
    type: 'paragraph' as const,
    startLine: 0,
    endLine: 0,
    raw: '---',
    content: '---',
  };
  assert.equal(
    getDashShortcutAction({
      blocks: [paraBlock],
      block: paraBlock,
      curText: '---',
      editorMode: 'live',
    }),
    'properties'
  );

  // 3. Note that already has a frontmatter properties block at line 0
  const withPropsBlocks = parseMarkdownBlocks('---\ntitle: Test\n---\n---', []);
  assert.equal(withPropsBlocks[0].type, 'frontmatter');
  // Calling on the frontmatter block itself at line 0 -> null
  assert.equal(
    getDashShortcutAction({
      blocks: withPropsBlocks,
      block: withPropsBlocks[0],
      curText: '---',
      editorMode: 'live',
    }),
    null
  );
  // Calling on a "---" at line 3 below existing properties -> 'hr' (not a second properties block)
  const hrAfterProps = withPropsBlocks.find((b) => b.startLine === 3)!;
  assert.ok(hrAfterProps);
  assert.equal(
    getDashShortcutAction({
      blocks: withPropsBlocks,
      block: hrAfterProps,
      curText: '---',
      editorMode: 'live',
    }),
    'hr'
  );

  // 4. Line 3 in a note without properties -> 'hr'
  const line3Blocks = parseMarkdownBlocks('# Title\n\nParagraph\n---', []);
  const line3Block = line3Blocks.find((b) => b.startLine === 3)!;
  assert.ok(line3Block);
  assert.equal(
    getDashShortcutAction({
      blocks: line3Blocks,
      block: line3Block,
      curText: '---',
      editorMode: 'live',
    }),
    'hr'
  );

  // 5. Raw mode -> null
  assert.equal(
    getDashShortcutAction({
      blocks: hrNoteBlocks,
      block: hrNoteBlocks[0],
      curText: '---',
      editorMode: 'raw',
    }),
    null
  );

  // 6. Read mode -> null
  assert.equal(
    getDashShortcutAction({
      blocks: hrNoteBlocks,
      block: hrNoteBlocks[0],
      curText: '---',
      editorMode: 'read',
    }),
    null
  );

  // 7. Empty note -> null
  const emptyBlocks = parseMarkdownBlocks('', []);
  assert.equal(
    getDashShortcutAction({
      blocks: emptyBlocks,
      block: emptyBlocks[0],
      curText: '',
      editorMode: 'live',
    }),
    null
  );
});

// ============================================================================
// 6. Frontmatter type derivation for 'tags'
// ============================================================================

test('Frontmatter type derivation: Tags/TAGS/tags always derive tags, aliases/categories stay list, no rewrite on open', () => {
  // Key-based derivation independent of value shape
  assert.equal(inferPropertyType('tags', ''), 'tags');
  assert.equal(inferPropertyType('Tags', 'physics, math'), 'tags');
  assert.equal(inferPropertyType('TAGS', ['physics']), 'tags');
  assert.equal(inferPropertyType('  Tags  ', '42'), 'tags');

  // aliases and categories stay 'list'
  assert.equal(inferPropertyType('aliases', ''), 'list');
  assert.equal(inferPropertyType('Aliases', ['a']), 'list');
  assert.equal(inferPropertyType('categories', ''), 'list');
  assert.equal(inferPropertyType('Categories', ['c']), 'list');

  // Type hints never store or override 'tags'
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  try {
    // Seed a rogue hint trying to force 'tags' to 'text' and a custom key to 'tags'
    store.set(
      'folio_prop_types_v1',
      JSON.stringify({ 'doc-1:tags': 'text', 'doc-1:custom': 'tags' })
    );
    savePropertyTypeHint('doc-1', 'tags', 'text');
    savePropertyTypeHint('doc-1', 'Tags', 'list');
    assert.equal(getPropertyTypeHint('doc-1', 'tags'), null);
    assert.equal(getPropertyTypeHint('doc-1', 'Tags'), null);
    assert.equal(getPropertyTypeHint('doc-1', 'custom'), null);
    assert.equal(inferPropertyType('tags', 'hello', false, 'doc-1'), 'tags');
    assert.equal(inferPropertyType('Tags', 'hello', false, 'doc-1'), 'tags');
    assert.equal(inferPropertyType('TAGS', 'hello', false, 'doc-1'), 'tags');
  } finally {
    (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
  }

  // Parsing existing frontmatter preserves existing values as-is (no rewrite on open)
  const parsedBlock = parseYamlFrontmatter(['Tags:', '  - Physics', '  - Linear Algebra', 'aliases:', '  - Notes']);
  assert.equal(parsedBlock[0].key, 'Tags');
  assert.equal(parsedBlock[0].type, 'tags');
  assert.deepEqual(parsedBlock[0].value, ['Physics', 'Linear Algebra']);
  assert.equal(parsedBlock[1].key, 'aliases');
  assert.equal(parsedBlock[1].type, 'list');

  const parsedFlow = parseYamlFrontmatter(['TAGS: [Quantum, Relativity]']);
  assert.equal(parsedFlow[0].type, 'tags');
  assert.deepEqual(parsedFlow[0].value, ['Quantum', 'Relativity']);

  const parsedCsv = parseYamlFrontmatter(['tags: Physics, Math']);
  assert.equal(parsedCsv[0].type, 'tags');
  assert.deepEqual(parsedCsv[0].value, ['Physics', 'Math']);

  // Serialization uses the exact YAML block-list style used for lists
  assert.equal(
    serializeYamlFrontmatter([
      { id: 'p1', key: 'tags', type: 'tags', value: ['physics', 'math/linear-algebra'] },
    ]),
    ['---', 'tags:', '  - physics', '  - math/linear-algebra', '---'].join('\n')
  );
  assert.equal(
    serializeYamlFrontmatter([{ id: 'p2', key: 'tags', type: 'tags', value: [] }]),
    ['---', 'tags: []', '---'].join('\n')
  );
});

// ============================================================================
// 7. AI edit validator: #tags accepted, malformed headings rejected
// ============================================================================

test('AI edit validator: accepts valid #tag lines and rejects ##Heading / invalid # lines', () => {
  const note = '# Title\n\nBody paragraph.';

  const goodCases = ['#physics', '#math/linear-algebra', '#c_sharp #quantum'];
  for (const text of goodCases) {
    const edit = { type: 'append' as const, text };
    const applied = applyEditToText(note, edit);
    assert.equal(applied.ok, true);
    if (!applied.ok) continue;
    const check = validateEditResult(note, edit, applied);
    assert.equal(check.ok, true, `Expected ${JSON.stringify(text)} to be accepted`);
  }

  const badCases = ['##Heading', '###Sub', '#123', '#Heading: text'];
  for (const text of badCases) {
    const edit = { type: 'append' as const, text };
    const applied = applyEditToText(note, edit);
    assert.equal(applied.ok, true);
    if (!applied.ok) continue;
    const check = validateEditResult(note, edit, applied);
    assert.equal(check.ok, false, `Expected ${JSON.stringify(text)} to be rejected`);
    if (!check.ok) {
      assert.match(check.reason, /heading must have a space after #/i);
    }
  }
});

// ============================================================================
// 8. convertPropertyToTags helper
// ============================================================================

test('convertPropertyToTags: text, comma list, list with mixed case/duplicates, number, checkbox, existing tags, out of range', () => {
  // 1) Text value: renames to 'tags' in place (preserving position) and normalizes
  const textProps: FrontmatterProperty[] = [
    { id: 'p0', key: 'title', type: 'text', value: 'Mechanics' },
    { id: 'p1', key: 'topic', type: 'text', value: '  #Linear Algebra  ' },
    { id: 'p2', key: 'status', type: 'text', value: 'draft' },
  ];
  const fromText = convertPropertyToTags(textProps, 1);
  assert.equal(fromText.changed, true);
  assert.equal(fromText.reason, 'ok');
  assert.equal(fromText.properties.length, 3);
  assert.equal(fromText.properties[0].key, 'title');
  assert.deepEqual(fromText.properties[1], {
    id: 'p1',
    key: 'tags',
    type: 'tags',
    value: ['linear-algebra'],
  });
  assert.equal(fromText.properties[2].key, 'status');

  // 2) Comma-separated text list: split, normalized, deduped, invalid numeric dropped
  const csvProps: FrontmatterProperty[] = [
    { id: 'p0', key: 'keywords', type: 'text', value: 'Physics, #Math/Calc, physics, 123, Quantum Mechanics' },
  ];
  const fromCsv = convertPropertyToTags(csvProps, 0);
  assert.equal(fromCsv.changed, true);
  assert.equal(fromCsv.reason, 'ok');
  assert.deepEqual(fromCsv.properties[0], {
    id: 'p0',
    key: 'tags',
    type: 'tags',
    value: ['physics', 'math/calc', 'quantum-mechanics'],
  });

  // 3) Existing list with mixed case and duplicates
  const listProps: FrontmatterProperty[] = [
    {
      id: 'p0',
      key: 'categories',
      type: 'list',
      value: ['Physics', '#MATH/Linear', 'physics', '  math/linear  ', 'Quantum'],
    },
  ];
  const fromList = convertPropertyToTags(listProps, 0);
  assert.equal(fromList.changed, true);
  assert.equal(fromList.reason, 'ok');
  assert.deepEqual(fromList.properties[0], {
    id: 'p0',
    key: 'tags',
    type: 'tags',
    value: ['physics', 'math/linear', 'quantum'],
  });

  // 4) Number value -> pure digits are not valid tags, coerces sensibly to empty []
  const numProps: FrontmatterProperty[] = [
    { id: 'p0', key: 'priority', type: 'number', value: '42' },
  ];
  const fromNum = convertPropertyToTags(numProps, 0);
  assert.equal(fromNum.changed, true);
  assert.equal(fromNum.reason, 'ok');
  assert.deepEqual(fromNum.properties[0], {
    id: 'p0',
    key: 'tags',
    type: 'tags',
    value: [],
  });

  // 5) Checkbox values -> coerce to single normalized tag ('true' / 'false')
  const boolTrueProps: FrontmatterProperty[] = [
    { id: 'p0', key: 'done', type: 'checkbox', value: true },
  ];
  const fromBoolTrue = convertPropertyToTags(boolTrueProps, 0);
  assert.equal(fromBoolTrue.changed, true);
  assert.equal(fromBoolTrue.reason, 'ok');
  assert.deepEqual(fromBoolTrue.properties[0], {
    id: 'p0',
    key: 'tags',
    type: 'tags',
    value: ['true'],
  });

  const boolFalseProps: FrontmatterProperty[] = [
    { id: 'p0', key: 'archived', type: 'checkbox', value: false },
  ];
  const fromBoolFalse = convertPropertyToTags(boolFalseProps, 0);
  assert.equal(fromBoolFalse.changed, true);
  assert.deepEqual(fromBoolFalse.properties[0].value, ['false']);

  // 6) Existing tags row present (case-insensitive) -> no change
  const withTagsProps: FrontmatterProperty[] = [
    { id: 'p0', key: 'Tags', type: 'tags', value: ['physics'] },
    { id: 'p1', key: 'topic', type: 'text', value: 'calculus' },
  ];
  const whenTagsExists = convertPropertyToTags(withTagsProps, 1);
  assert.equal(whenTagsExists.changed, false);
  assert.equal(whenTagsExists.reason, 'tags_exists');
  assert.deepEqual(whenTagsExists.properties, withTagsProps);

  // Target row is already tags -> no change
  const alreadyTags = convertPropertyToTags(withTagsProps, 0);
  assert.equal(alreadyTags.changed, false);
  assert.equal(alreadyTags.reason, 'already_tags');
  assert.deepEqual(alreadyTags.properties, withTagsProps);

  // 7) Index out of range -> no change
  for (const badIndex of [-1, 2, 99, 0.5]) {
    const oob = convertPropertyToTags(withTagsProps, badIndex);
    assert.equal(oob.changed, false);
    assert.equal(oob.reason, 'out_of_range');
    assert.deepEqual(oob.properties, withTagsProps);
  }
});

