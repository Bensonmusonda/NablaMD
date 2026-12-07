import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  extractSafeDisplayUrl,
  SHARED_IMAGE_PLACEHOLDER,
  SharedMarkdownRenderer,
} from './SharedMarkdownRenderer.tsx';
import { InlineMarkdownRenderer } from './InlineMarkdownRenderer.tsx';
import { PropertiesBlock } from './PropertiesBlock.tsx';

function renderShared(markdown: string): string {
  return renderToStaticMarkup(React.createElement(SharedMarkdownRenderer, { content: markdown }));
}

test('XSS: <script>alert(1)</script> is escaped as plain text and never emitted as a script element', () => {
  const html = renderShared('<script>alert(1)</script>');
  assert.equal(/<script\b/i.test(html), false, `Must not emit <script> tag: ${html}`);
  assert.ok(
    html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
    'Script payload must be HTML-escaped as literal text'
  );
});

test('XSS: <img src=x onerror=alert(1)> is escaped as plain text with zero <img> or onerror attributes', () => {
  const html = renderShared('<img src=x onerror=alert(1)>');
  assert.equal(/<img\b/i.test(html), false, `Must not emit <img> tag: ${html}`);
  assert.equal(/<[^>]*\bonerror\s*=/i.test(html), false, `Must not emit onerror attribute: ${html}`);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('XSS: [x](javascript:alert(1)), data:, and file: links emit zero <a> tags and drop dangerous schemes', () => {
  const md = [
    '[x](javascript:alert(1))',
    '[y](data:text/html,<script>alert(1)</script>)',
    '[z](file:///etc/passwd)',
    '[w](  JaVaScRiPt:alert(2))',
  ].join('\n\n');
  const html = renderShared(md);

  assert.equal(/<a\b/i.test(html), false, `Must not emit <a> tag: ${html}`);
  assert.equal(/javascript:/i.test(html), false, `Must not emit javascript: URL: ${html}`);
  assert.equal(/data:text\/html/i.test(html), false, `Must not emit data: URL: ${html}`);
  assert.equal(/file:\/\/\//i.test(html), false, `Must not emit file: URL: ${html}`);
  assert.equal(extractSafeDisplayUrl('javascript:alert(1)'), null);
  assert.equal(extractSafeDisplayUrl('data:text/html,hi'), null);
  assert.equal(extractSafeDisplayUrl('file:///etc/passwd'), null);
});

test('XSS: KaTeX \\href and \\includegraphics are blocked by trust: false and emit zero <a>, <img>, or href', () => {
  const md = [
    'Inline: $\\href{javascript:alert(1)}{click}$',
    '',
    '$$',
    '\\href{https://evil.example/phish}{click}',
    '$$',
    '',
    '$$',
    '\\includegraphics[height=1em]{https://evil.example/pixel.png}',
    '$$',
  ].join('\n');

  const html = renderShared(md);

  assert.equal(/<a\b/i.test(html), false, `KaTeX \\href must not emit <a>: ${html}`);
  assert.equal(/<[^>]*\bhref\s*=/i.test(html), false, `KaTeX \\href must not emit href=: ${html}`);
  assert.equal(/<img\b/i.test(html), false, `KaTeX \\includegraphics must not emit <img>: ${html}`);
  assert.ok(html.includes('<code'), 'Blocked KaTeX commands should fall back to inert <code>');
});

test('XSS: raw <svg onload=alert(1)> and <iframe src=...> are escaped with zero svg/iframe elements', () => {
  const md = [
    '<svg onload=alert(1)><script>alert(2)</script></svg>',
    '',
    '<iframe src="https://evil.example/embed"></iframe>',
  ].join('\n');

  const html = renderShared(md);
  assert.equal(/<svg\b/i.test(html), false, `Must not emit raw <svg>: ${html}`);
  assert.equal(/<iframe\b/i.test(html), false, `Must not emit <iframe>: ${html}`);
  assert.equal(/<[^>]*\bonload\s*=/i.test(html), false, `Must not emit onload attribute: ${html}`);
  assert.ok(html.includes('&lt;svg onload=alert(1)&gt;'));
  assert.ok(html.includes('&lt;iframe src=&quot;https://evil.example/embed&quot;&gt;'));
});

test('Shared note policy: images render as [image not included], wiki-links & http links render as non-clickable text', () => {
  const md = [
    '# Lecture Notes',
    '',
    '![Whiteboard](./assets/secret-asset.webp)',
    '',
    'Inline photo ![diagram](https://private.example/img.png) and [[Other Note|Quantum Notes]].',
    '',
    'Reference: [arXiv Paper](https://arxiv.org/abs/1234.5678)',
    '',
    'Valid inline math $E = mc^2$ and block math:',
    '',
    '$$',
    '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}',
    '$$',
  ].join('\n');

  const html = renderShared(md);

  assert.equal(/<img\b/i.test(html), false, 'Must emit zero <img> elements');
  assert.equal(/<a\b/i.test(html), false, 'Must emit zero <a> elements in user content');
  assert.equal(html.includes('secret-asset.webp'), false, 'Must not leak owner media asset path');
  assert.equal(html.includes('private.example/img.png'), false, 'Must not leak image URL');

  const placeholderCount = html.split(SHARED_IMAGE_PLACEHOLDER).length - 1;
  assert.equal(placeholderCount, 2, 'Both block and inline images should show placeholder');

  assert.ok(html.includes('Quantum Notes'), 'Wiki-link alias should render as plain text');
  assert.ok(
    html.includes('arXiv Paper') && html.includes('https://arxiv.org/abs/1234.5678'),
    'Safe HTTPS link should render as non-clickable plain text with URL'
  );
  assert.ok(html.includes('class="katex"'), 'Valid KaTeX math must render');
});

test('SharedMarkdownRenderer: nested emphasis renders ***x***, **_x_**, and _**x**_ as bold + italic without breaking snake_case or XSS escaping', () => {
  const triple = renderShared('***bold italic*** and ***x***');
  assert.ok(
    /<strong[^>]*><em[^>]*>bold italic<\/em><\/strong>/.test(triple),
    `Expected ***bold italic*** to render <strong><em>: ${triple}`
  );
  assert.ok(
    /<strong[^>]*><em[^>]*>x<\/em><\/strong>/.test(triple),
    `Expected ***x*** to render <strong><em>: ${triple}`
  );
  assert.equal(triple.includes('*bold italic*'), false, 'Must not leave literal asterisks');

  const boldThenUnderscoreItalic = renderShared('**_x_**');
  assert.ok(
    /<strong[^>]*><em[^>]*>x<\/em><\/strong>/.test(boldThenUnderscoreItalic),
    `Expected **_x_** to render <strong><em>x</em></strong>: ${boldThenUnderscoreItalic}`
  );

  const underscoreItalicThenBold = renderShared('_**x**_');
  assert.ok(
    /<em[^>]*><strong[^>]*>x<\/strong><\/em>/.test(underscoreItalicThenBold),
    `Expected _**x**_ to render <em><strong>x</strong></em>: ${underscoreItalicThenBold}`
  );

  const snakeCase = renderShared('Keep snake_case_identifier untouched.');
  assert.equal(/<em\b/i.test(snakeCase), false, `Must not italicize snake_case: ${snakeCase}`);
  assert.ok(snakeCase.includes('snake_case_identifier'));

  const hostileEmphasis = renderShared('***<script>alert(1)</script>***');
  assert.equal(/<script\b/i.test(hostileEmphasis), false, 'XSS inside *** must stay escaped');
  assert.ok(
    hostileEmphasis.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
    'Script payload inside *** must be HTML-escaped'
  );
});

test('SharedMarkdownRenderer: consecutive blockquote lines render inside a single <blockquote> element', () => {
  const md = ['> Line one', '> Line two', '>', '> Line four', '', '> Separate quote'].join('\n');
  const html = renderShared(md);
  const blockquoteCount = (html.match(/<blockquote\b/g) || []).length;
  assert.equal(blockquoteCount, 2, `Expected 2 grouped blockquotes, got ${blockquoteCount}: ${html}`);
  assert.ok(html.includes('Line one') && html.includes('Line two') && html.includes('Line four'));
  assert.ok(html.includes('Separate quote'));
});

test('XSS & Tags: #<img src=x onerror=alert(1)> and #"><script> stay escaped plain text with zero tags or elements', () => {
  const md = [
    '#<img src=x onerror=alert(1)>',
    '',
    'Text with #"><script>alert(1)</script> inside.',
  ].join('\n');

  const sharedHtml = renderShared(md);
  assert.equal(/<img\b/i.test(sharedHtml), false, `Must not emit <img>: ${sharedHtml}`);
  assert.equal(/<script\b/i.test(sharedHtml), false, `Must not emit <script>: ${sharedHtml}`);
  assert.equal(/<[^>]*\bonerror\s*=/i.test(sharedHtml), false, `Must not emit onerror=: ${sharedHtml}`);
  assert.equal(/data-tag=/i.test(sharedHtml), false, `Hostile payload must not render as a tag chip: ${sharedHtml}`);
  assert.ok(sharedHtml.includes('#&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(sharedHtml.includes('#&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;'));

  const inlineHtml = renderToStaticMarkup(
    React.createElement(InlineMarkdownRenderer, {
      text: '#<img src=x onerror=alert(1)> and #"><script>alert(1)</script>',
      inlinePlugins: [],
    })
  );
  assert.equal(/<img\b/i.test(inlineHtml), false, `Inline renderer must not emit <img>: ${inlineHtml}`);
  assert.equal(/<script\b/i.test(inlineHtml), false, `Inline renderer must not emit <script>: ${inlineHtml}`);
  assert.equal(/<[^>]*\bonerror\s*=/i.test(inlineHtml), false, `Inline renderer must not emit onerror=: ${inlineHtml}`);
  assert.equal(/data-tag=/i.test(inlineHtml), false, `Inline renderer must not treat hostile payload as tag: ${inlineHtml}`);
});

test('Tags in SharedMarkdownRenderer: valid inline tag renders as plain text span (no link) and respects exclusions', () => {
  const md = [
    'Review #LinearAlgebra and #math/calc before exam.',
    '',
    'Excluded: \\#escaped, `#fff`, https://example.com/#frag, [[Note#sec]], <!-- #hidden -->, #123.',
  ].join('\n');

  const html = renderShared(md);
  assert.equal(/<a\b/i.test(html), false, `Shared renderer must never emit <a> for tags: ${html}`);
  assert.ok(
    html.includes('data-tag="linearalgebra"') && html.includes('>#LinearAlgebra</span>'),
    `Expected plain-text styled span showing text as typed (#LinearAlgebra): ${html}`
  );
  assert.ok(
    html.includes('data-tag="math/calc"') && html.includes('>#math/calc</span>'),
    `Expected plain-text styled span showing text as typed (#math/calc): ${html}`
  );
  assert.equal(html.includes('data-tag="escaped"'), false);
  assert.equal(html.includes('data-tag="fff"'), false);
  assert.equal(html.includes('data-tag="frag"'), false);
  assert.equal(html.includes('data-tag="sec"'), false);
  assert.equal(html.includes('data-tag="hidden"'), false);
  assert.equal(html.includes('data-tag="123"'), false);
});

test('XSS & Tags: hostile tags value in frontmatter stays escaped in SharedMarkdownRenderer and PropertiesBlock', () => {
  const fmLines = [
    'tags:',
    '  - "<img src=x onerror=alert(1)>"',
    '  - "\"><script>alert(1)</script>"',
  ];
  const md = ['---', ...fmLines, '---', '', 'Body text.'].join('\n');

  // 1) SharedMarkdownRenderer
  const sharedHtml = renderShared(md);
  assert.equal(/<img\b/i.test(sharedHtml), false, `Shared frontmatter must not emit <img>: ${sharedHtml}`);
  assert.equal(/<script\b/i.test(sharedHtml), false, `Shared frontmatter must not emit <script>: ${sharedHtml}`);
  assert.equal(/<[^>]*\bonerror\s*=/i.test(sharedHtml), false, `Shared frontmatter must not emit onerror=: ${sharedHtml}`);
  assert.ok(sharedHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(sharedHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 2) PropertiesBlock in both live and read modes
  for (const isLiveMode of [true, false]) {
    const propsHtml = renderToStaticMarkup(
      React.createElement(PropertiesBlock, {
        docId: 'doc-xss-test',
        frontmatterLines: fmLines,
        isLiveMode,
        onChangeFrontmatter: () => {},
        onRemoveFrontmatter: () => {},
        onWikiLinkClick: () => {},
      })
    );
    const propsWithoutAttrValues = propsHtml.replace(/"[^"]*"/g, '""');
    assert.equal(/<img\b/i.test(propsHtml), false, `PropertiesBlock (isLiveMode=${isLiveMode}) must not emit <img>`);
    assert.equal(/<script\b/i.test(propsHtml), false, `PropertiesBlock (isLiveMode=${isLiveMode}) must not emit <script>`);
    assert.equal(
      /<[^>]*\bonerror\s*=/i.test(propsWithoutAttrValues),
      false,
      `PropertiesBlock (isLiveMode=${isLiveMode}) must not emit an onerror event attribute`
    );
    assert.ok(propsHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(propsHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  }
});



