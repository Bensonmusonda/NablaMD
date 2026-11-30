import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InlineMarkdownRenderer } from '../components/InlineMarkdownRenderer.tsx';
import { sanitizeHref } from './pluginEngine.ts';
import { sanitizeLinkHref } from './safeUrl.ts';

function renderEditorInline(markdown: string): string {
  return renderToStaticMarkup(
    React.createElement(InlineMarkdownRenderer, {
      text: markdown,
      inlinePlugins: [],
    })
  );
}

test('sanitizeLinkHref / sanitizeHref blocks javascript:, mixed-case, leading-space, control-char, data:, file:, vbscript:, blob:, and protocol-relative URLs', () => {
  const blocked = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    '   javascript:alert(1)  ',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java\rscript:alert(1)',
    '\u0001javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'DATA:text/html;base64,PHNjcmlwdD4=',
    'file:///etc/passwd',
    'FILE:///C:/Windows/System32/cmd.exe',
    'vbscript:msgbox(1)',
    'blob:https://example.com/1234',
    '//evil.example/phish',
    '/\\evil.example/phish',
    '',
    '   ',
  ];

  for (const url of blocked) {
    assert.equal(
      sanitizeLinkHref(url, { allowRelative: false }),
      null,
      `strict sanitizeLinkHref must block: ${JSON.stringify(url)}`
    );
    assert.equal(
      sanitizeLinkHref(url, { allowRelative: true }),
      null,
      `editor sanitizeLinkHref must block: ${JSON.stringify(url)}`
    );
    assert.equal(
      sanitizeHref(url),
      null,
      `editor sanitizeHref must block: ${JSON.stringify(url)}`
    );
  }
});

test('sanitizeLinkHref / sanitizeHref allows http:, https:, and mailto: (case-insensitive) plus relative/#anchor only when allowRelative is true', () => {
  const allowedAbsolute = [
    'http://example.com/docs',
    'https://example.com/notes?a=1#top',
    'HTTP://EXAMPLE.COM/UPPER',
    'HTTPS://EXAMPLE.COM/path',
    '  https://example.com/trimmed  ',
    'mailto:user@example.com',
    'MAILTO:user@example.com?subject=Hello',
  ];

  for (const url of allowedAbsolute) {
    assert.ok(
      sanitizeLinkHref(url, { allowRelative: false }),
      `strict allowlist must permit: ${JSON.stringify(url)}`
    );
    assert.ok(
      sanitizeHref(url),
      `editor sanitizeHref must permit: ${JSON.stringify(url)}`
    );
  }

  const allowedRelative = ['#section-1', '/notes/intro', './sibling.md', '../parent.md'];
  for (const rel of allowedRelative) {
    assert.equal(
      sanitizeLinkHref(rel, { allowRelative: false }),
      null,
      `strict shared allowlist must not permit relative path: ${rel}`
    );
    assert.equal(
      sanitizeHref(rel),
      rel,
      `editor sanitizeHref must preserve relative/anchor link: ${rel}`
    );
  }
});

test('Editor InlineMarkdownRenderer renders blocked schemes as plain non-clickable text with no href and allows safe schemes', () => {
  const blockedPayloads = [
    '[a](javascript:alert(1))',
    '[b](JaVaScRiPt:alert(1))',
    '[c]( javascript:alert(1))',
    '[d](java\tscript:alert(1))',
    '[e](data:text/html,<script>alert(1)</script>)',
    '[f](file:///etc/passwd)',
    '[g](vbscript:msgbox(1))',
    '[h](blob:https://example.com/1)',
  ];

  for (const md of blockedPayloads) {
    const html = renderEditorInline(md);
    assert.equal(/<a\b/i.test(html), false, `Blocked link must not emit <a>: ${md} -> ${html}`);
    assert.equal(
      /<[^>]*\bhref\s*=/i.test(html),
      false,
      `Blocked link must not emit href: ${md} -> ${html}`
    );
  }

  const safeHtml = renderEditorInline(
    '[Docs](https://example.com) and [Email](mailto:hi@example.com) and [Top](#top) and [Rel](/local)'
  );
  assert.ok(safeHtml.includes('href="https://example.com/"'), `Expected https link: ${safeHtml}`);
  assert.ok(safeHtml.includes('href="mailto:hi@example.com"'), `Expected mailto link: ${safeHtml}`);
  assert.ok(safeHtml.includes('href="#top"'), `Expected anchor link: ${safeHtml}`);
  assert.ok(safeHtml.includes('href="/local"'), `Expected relative link: ${safeHtml}`);
});
