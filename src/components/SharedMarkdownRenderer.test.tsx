import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  extractSafeDisplayUrl,
  SHARED_IMAGE_PLACEHOLDER,
  SharedMarkdownRenderer,
} from './SharedMarkdownRenderer.tsx';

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
