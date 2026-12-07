import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  escapeLatexText,
  escapeLatexUrl,
  markdownToLatex,
  sanitizeLatexMath,
} from './latexExport.ts';

describe('markdownToLatex — document structure & escaping', () => {
  it('produces a complete compilable LaTeX document with escaped title and empty \\author{}', () => {
    const tex = markdownToLatex('Hello world.', 'Lecture_1: 100% & Beyond');
    assert.ok(tex.includes('\\documentclass[11pt]{article}'));
    assert.ok(tex.includes('\\usepackage{amsmath,amssymb}'));
    assert.ok(tex.includes('\\usepackage[hidelinks]{hyperref}'));
    assert.ok(tex.includes('\\title{Lecture\\_1: 100\\% \\& Beyond}\n\\author{}\n\\date{}'));
    assert.ok(tex.includes('\\begin{document}'));
    assert.ok(tex.includes('\\maketitle'));
    assert.ok(tex.includes('Hello world.'));
    assert.ok(tex.trimEnd().endsWith('\\end{document}'));
  });

  it('strips leading YAML frontmatter before converting body', () => {
    const md = ['---', 'status: draft', 'tags: [math, physics]', '---', '', '# Intro', 'Body text.'].join(
      '\n'
    );
    const tex = markdownToLatex(md, 'Notes');
    assert.ok(!tex.includes('status: draft'));
    assert.ok(tex.includes('\\section{Intro}'));
    assert.ok(tex.includes('Body text.'));
  });

  it('escapes all LaTeX special characters in normal text', () => {
    const escaped = escapeLatexText('\\ { } $ & # _ % ~ ^');
    assert.equal(
      escaped,
      '\\textbackslash{} \\{ \\} \\$ \\& \\# \\_ \\% \\textasciitilde{} \\textasciicircum{}'
    );
  });
});

describe('markdownToLatex — block & inline constructs', () => {
  it('converts headings, bold, italic, and bold+italic', () => {
    const md = [
      '# Section One',
      '## Subsection Two',
      '### Subsubsection Three',
      '#### Paragraph Four',
      '',
      'Mix **bold**, *italic*, _underscore italic_, and ***both***.',
    ].join('\n');
    const tex = markdownToLatex(md, 'Doc');
    assert.ok(tex.includes('\\section{Section One}'));
    assert.ok(tex.includes('\\subsection{Subsection Two}'));
    assert.ok(tex.includes('\\subsubsection{Subsubsection Three}'));
    assert.ok(tex.includes('\\paragraph{Paragraph Four}'));
    assert.ok(
      tex.includes(
        'Mix \\textbf{bold}, \\emph{italic}, \\emph{underscore italic}, and \\textbf{\\emph{both}}.'
      )
    );
  });

  it('handles inline code and fenced code blocks (verbatim) without escaping internals', () => {
    const md = [
      'Run `echo $HOME && ls_dir` in the shell.',
      '',
      '```bash',
      'export PATH="$HOME/bin:$PATH"',
      'echo "100% & {done}_now"',
      '```',
    ].join('\n');
    const tex = markdownToLatex(md, 'Shell');
    assert.ok(tex.includes('Run \\verb|echo $HOME && ls_dir| in the shell.'));
    assert.ok(
      tex.includes(
        '\\begin{verbatim}\nexport PATH="$HOME/bin:$PATH"\necho "100% & {done}_now"\n\\end{verbatim}'
      )
    );
  });

  it('converts unordered lists, ordered lists, and task lists', () => {
    const md = [
      '- Alpha',
      '- Beta',
      '',
      '1. First',
      '2. Second',
      '',
      '- [ ] Pending item',
      '- [x] Completed item',
    ].join('\n');
    const tex = markdownToLatex(md, 'Lists');
    assert.ok(tex.includes('\\begin{itemize}\n  \\item Alpha\n  \\item Beta\n\\end{itemize}'));
    assert.ok(
      tex.includes('\\begin{enumerate}\n  \\item First\n  \\item Second\n\\end{enumerate}')
    );
    assert.ok(
      tex.includes(
        '\\begin{itemize}\n  \\item[$\\square$] Pending item\n  \\item[$\\boxtimes$] Completed item\n\\end{itemize}'
      )
    );
  });

  it('converts GFM tables to tabular environments with alignments, math pipes, and \\texttt (no \\verb)', () => {
    const md = [
      '| Name | Expression | Code | Score |',
      '| :--- | :---: | :--- | ---: |',
      '| Norm | $|x_1|$ | `foo_bar` | 95% |',
      '| Sum | $a + b$ | `$HOME` | 100% |',
    ].join('\n');
    const tex = markdownToLatex(md, 'Tables');
    assert.ok(tex.includes('\\begin{tabular}{l c l r}'));
    assert.ok(
      tex.includes('\\textbf{Name} & \\textbf{Expression} & \\textbf{Code} & \\textbf{Score} \\\\')
    );
    assert.ok(tex.includes('Norm & $|x_1|$ & \\texttt{foo\\_bar} & 95\\% \\\\'));
    assert.ok(tex.includes('Sum & $a + b$ & \\texttt{\\$HOME} & 100\\% \\\\'));
    assert.ok(!tex.includes('\\verb'));
    assert.ok(tex.includes('\\end{tabular}'));
  });

  it('converts blockquotes and callouts', () => {
    const md = [
      '> A classic quotation with 50% signal.',
      '',
      '> [!note] Important Observation',
      '> Remember $E = mc^2$ and check `my_var`.',
    ].join('\n');
    const tex = markdownToLatex(md, 'Quotes');
    assert.ok(tex.includes('\\begin{quote}\nA classic quotation with 50\\% signal.\n\\end{quote}'));
    assert.ok(
      tex.includes(
        '\\begin{quote}\n\\textbf{Important Observation}\\par\nRemember $E = mc^2$ and check \\verb|my_var|.\n\\end{quote}'
      )
    );
  });

  it('converts links, omits images with comment/placeholder, and renders wiki-links as plain text', () => {
    const md = [
      'Read [Linear Algebra](https://example.com/notes?a=1#sec%202) and see [[Maxwell Equations]] or [[Vector Calc|Divergence Theorem]].',
      '',
      '![Phase diagram](assets/phase_plot.png)',
    ].join('\n');
    const tex = markdownToLatex(md, 'Refs');
    assert.ok(
      tex.includes('\\href{https://example.com/notes?a=1\\#sec\\%202}{Linear Algebra}')
    );
    assert.ok(tex.includes('see Maxwell Equations or Divergence Theorem.'));
    assert.ok(!tex.includes('[['));
    assert.ok(!tex.includes('\\includegraphics'));
    assert.ok(tex.includes('% Image omitted: Phase diagram (assets/phase_plot.png)'));
    assert.ok(tex.includes('\\textit{[Image: Phase diagram]}'));
  });

  it('passes valid inline $...$ and display $$...$$ math through unchanged', () => {
    const md = [
      'Given $\\frac{a_1}{b_2}$, $x_1^2 + x_2^2 = r^2$, and $\\alpha_i \\in \\mathbb{R}$, we integrate:',
      '',
      '$$',
      '\\int_0^\\infty e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}',
      '$$',
      '',
      '$$',
      '\\begin{aligned}',
      'f(x) &= \\begin{cases} 1 & x > 0 \\\\ 0 & x \\leq 0 \\end{cases}',
      '\\end{aligned}',
      '$$',
    ].join('\n');
    const tex = markdownToLatex(md, 'Math');
    assert.ok(tex.includes('$\\frac{a_1}{b_2}$'));
    assert.ok(tex.includes('$x_1^2 + x_2^2 = r^2$'));
    assert.ok(tex.includes('$\\alpha_i \\in \\mathbb{R}$'));
    assert.ok(tex.includes('$$\n\\int_0^\\infty e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}\n$$'));
    assert.ok(
      tex.includes(
        '$$\n\\begin{aligned}\nf(x) &= \\begin{cases} 1 & x > 0 \\\\ 0 & x \\leq 0 \\end{cases}\n\\end{aligned}\n$$'
      )
    );
  });
});

describe('markdownToLatex — math security sanitization', () => {
  it('blocks file I/O, shell execution, catcode, csname, macro def, and @-commands in inline and display math', () => {
    const payloads = [
      { md: '$\\input{/etc/passwd}$', forbidden: '\\input' },
      { md: '$\\write18{x}$', forbidden: '\\write' },
      { md: '$\\catcode`\\%=12$', forbidden: '\\catcode' },
      { md: '$\\openout1=x$', forbidden: '\\openout' },
      { md: '$\\csname input\\endcsname{/etc/passwd}$', forbidden: '\\csname' },
      { md: '$\\include{secret}$', forbidden: '\\include' },
      { md: '$\\openin1=secret$', forbidden: '\\openin' },
      { md: '$\\read1 to\\x$', forbidden: '\\read' },
      { md: '$\\immediate\\write18{id}$', forbidden: '\\immediate' },
      { md: '$\\def\\foo{bar}$', forbidden: '\\def' },
      { md: '$\\gdef\\foo{bar}$', forbidden: '\\gdef' },
      { md: '$\\edef\\foo{bar}$', forbidden: '\\edef' },
      { md: '$\\newcommand{\\foo}{bar}$', forbidden: '\\newcommand' },
      { md: '$\\renewcommand{\\foo}{bar}$', forbidden: '\\renewcommand' },
      { md: '$\\usepackage{shellesc}$', forbidden: '\\usepackage' },
      { md: '$\\documentclass{article}$', forbidden: '\\documentclass' },
      { md: '$\\verbatiminput{/etc/passwd}$', forbidden: '\\verbatiminput' },
      { md: '$\\lstinputlisting{/etc/passwd}$', forbidden: '\\lstinputlisting' },
      { md: '$\\special{ps: ...}$', forbidden: '\\special' },
      { md: '$\\pdfshellescape$', forbidden: '\\pdfshellescape' },
      { md: '$\\@input{/etc/passwd}$', forbidden: '\\@input' },
      { md: '$\\foo@bar{x}$', forbidden: '\\foo@bar' },
      { md: '$$\n\\input{/etc/passwd}\n$$', forbidden: '\\input' },
      { md: '$$\\begin{filecontents}{pwn.txt}hi\\end{filecontents}$$', forbidden: 'filecontents' },
    ];

    for (const { md, forbidden } of payloads) {
      const tex = markdownToLatex(md, 'Security');
      const bodyStart = tex.indexOf('\\begin{document}');
      const body = bodyStart !== -1 ? tex.slice(bodyStart) : tex;
      assert.ok(
        !body.includes(forbidden),
        `Expected ${forbidden} to be stripped from body for payload: ${md}\nGot:\n${body}`
      );
      assert.ok(
        body.includes('\\text{[removed]}'),
        `Expected visible [removed] placeholder for payload: ${md}\nGot:\n${body}`
      );
    }

    // Double check csname also removes \endcsname and never reconstructs \input
    const csnameTex = markdownToLatex('$\\csname input\\endcsname{/etc/passwd}$', 'Sec');
    assert.ok(!csnameTex.includes('\\csname'));
    assert.ok(!csnameTex.includes('\\endcsname'));
    assert.ok(!csnameTex.includes('\\input'));

    // Normal formula passes completely unchanged
    const normalTex = markdownToLatex('$\\frac{a_1}{b_2}$', 'Normal');
    assert.ok(normalTex.includes('$\\frac{a_1}{b_2}$'));
  });

  it('escapes bare % inside math and rejects unbalanced braces or mismatched environments', () => {
    assert.equal(sanitizeLatexMath('x + 50% = y'), 'x + 50\\% = y');
    assert.equal(sanitizeLatexMath('50\\%'), '50\\%');
    assert.equal(sanitizeLatexMath('\\frac{a}{b'), '\\text{[invalid math]}');
    assert.equal(sanitizeLatexMath('a + b}'), '\\text{[invalid math]}');
    assert.equal(sanitizeLatexMath('\\begin{aligned} x &= 1'), '\\text{[invalid math]}');
    assert.equal(sanitizeLatexMath('^^5cinput{/etc/passwd}'), '\\text{[removed]}5cinput{/etc/passwd}');

    const tex = markdownToLatex('Bad brace: $\\frac{a}{b$ and percent: $x + 10%$.', 'MathCheck');
    assert.ok(tex.includes('$\\text{[invalid math]}$'));
    assert.ok(tex.includes('$x + 10\\%$'));
  });

  it('restricts link URLs to http:, https:, and mailto: and renders disallowed schemes as plain text', () => {
    assert.equal(escapeLatexUrl('run:calc.exe'), null);
    assert.equal(escapeLatexUrl('file:///etc/passwd'), null);
    assert.equal(escapeLatexUrl('javascript:alert(1)'), null);
    assert.equal(escapeLatexUrl('  JAVASCRIPT:alert(1)  '), null);
    assert.equal(escapeLatexUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(escapeLatexUrl('  HTTPS://example.com/a#b%20c  '), 'HTTPS://example.com/a\\#b\\%20c');
    assert.equal(escapeLatexUrl('http://example.org/test'), 'http://example.org/test');
    assert.equal(escapeLatexUrl('MAILTO:user@example.com'), 'MAILTO:user@example.com');

    const md = [
      'Exec: [Launch Calc](run:calc.exe)',
      'Local: [Secret File](file:///etc/passwd)',
      'Script: [Click Me](javascript:alert(1))',
      'Data: [Inline Payload](data:text/plain,hi)',
      'Safe: [Docs](https://example.com/guide?v=1#top)',
      'Email: [Contact](mailto:team@example.com)',
    ].join('\n\n');

    const tex = markdownToLatex(md, 'URL Security');
    assert.ok(!tex.includes('run:calc.exe'));
    assert.ok(!tex.includes('file:///etc/passwd'));
    assert.ok(!tex.includes('javascript:alert(1)'));
    assert.ok(!tex.includes('data:text/plain'));
    assert.ok(tex.includes('Exec: Launch Calc'));
    assert.ok(tex.includes('Local: Secret File'));
    assert.ok(tex.includes('Script: Click Me'));
    assert.ok(tex.includes('Data: Inline Payload'));
    assert.ok(tex.includes('Safe: \\href{https://example.com/guide?v=1\\#top}{Docs}'));
    assert.ok(tex.includes('Email: \\href{mailto:team@example.com}{Contact}'));
  });
});

describe('markdownToLatex — Unicode, emoji, nested inline, headings & footnotes', () => {
  it('maps common Unicode symbols outside math and safely replaces CJK/emoji without splitting surrogate pairs', () => {
    const md = 'Symbols: a ≠ b, x ≤ y ≥ z, ∞, →, ←, 2 × 3 ± 1 ≈ 6 at 90°. CJK: 日本語. Emoji: 🚀 👋🏽';
    const tex = markdownToLatex(md, 'Unicode Test');

    assert.ok(tex.includes('a $\\neq$ b'));
    assert.ok(tex.includes('x $\\leq$ y $\\geq$ z'));
    assert.ok(tex.includes('$\\infty$'));
    assert.ok(tex.includes('$\\rightarrow$'));
    assert.ok(tex.includes('$\\leftarrow$'));
    assert.ok(tex.includes('2 $\\times$ 3 $\\pm$ 1 $\\approx$ 6 at 90$^\\circ$'));
    assert.ok(tex.includes('CJK: ???. Emoji: ? ?'));
    assert.ok(!tex.includes('\uFFFD'), 'Output must never contain U+FFFD replacement characters');
    assert.ok(
      tex.includes("% Note: Characters unsupported by pdfLaTeX (e.g. CJK, emoji) were replaced with '?'."),
      'Expected preamble comment noting replaced unsupported Unicode characters'
    );
  });

  it('parses nested inline formatting cleanly (bold + code + nested italic)', () => {
    const md = [
      '**bold with `code` and *nested italic***',
      '',
      '*italic with `a_b` and **nested bold***',
      '',
      '**outer _underscore italic_ and ~~struck~~**',
    ].join('\n');
    const tex = markdownToLatex(md, 'NestedInline');

    assert.ok(
      tex.includes('\\textbf{bold with \\texttt{code} and \\emph{nested italic}}'),
      `Actual output:\n${tex}`
    );
    assert.ok(
      tex.includes('\\emph{italic with \\texttt{a\\_b} and \\textbf{nested bold}}'),
      `Actual output:\n${tex}`
    );
    assert.ok(
      tex.includes('\\textbf{outer \\emph{underscore italic} and \\sout{struck}}'),
      `Actual output:\n${tex}`
    );
    assert.ok(!tex.includes('\\verb'), 'Must not use \\verb inside emphasis command arguments');
  });

  it('uses \\texttt with full escaping (never \\verb) for inline code in headings', () => {
    const md = '## Using the `foo_bar` function';
    const tex = markdownToLatex(md, 'Headings');
    assert.ok(tex.includes('\\subsection{Using the \\texttt{foo\\_bar} function}'));
    assert.ok(!tex.includes('\\verb'));
  });

  it('wraps math inside section titles with \\texorpdfstring{...}{...} for PDF bookmarks', () => {
    const md = [
      '# Energy $E = mc^2$',
      '## Ratio $\\frac{a_1}{b_2} = \\alpha$',
      '### Proof that a ≠ b',
    ].join('\n\n');
    const tex = markdownToLatex(md, 'Math Headings');
    assert.ok(
      tex.includes('\\section{Energy \\texorpdfstring{$E = mc^2$}{E = mc^2}}'),
      `Actual output:\n${tex}`
    );
    assert.ok(
      tex.includes('\\subsection{Ratio \\texorpdfstring{$\\frac{a_1}{b_2} = \\alpha$}{a_1/b_2 = alpha}}'),
      `Actual output:\n${tex}`
    );
    assert.ok(
      tex.includes('\\subsubsection{Proof that a \\texorpdfstring{$\\neq$}{neq} b}'),
      `Actual output:\n${tex}`
    );
  });

  it('converts footnotes with definitions to \\footnote{...} and removes orphan/unused footnotes cleanly', () => {
    const md = [
      'A claim[^1] and a multi-line note[^multi] plus an orphan[^missing].',
      '',
      '[^1]: See `foo_bar` and *emphasis* for 100% proof.',
      '[^multi]: First line',
      '    second line.',
      '[^unused]: Should not appear anywhere.',
    ].join('\n');
    const tex = markdownToLatex(md, 'Footnotes');

    assert.ok(
      tex.includes(
        'A claim\\footnote{See \\texttt{foo\\_bar} and \\emph{emphasis} for 100\\% proof.} and a multi-line note\\footnote{First line second line.} plus an orphan.'
      ),
      `Actual output:\n${tex}`
    );
    assert.ok(!tex.includes('\\textasciicircum{}'), 'Must never emit literal [^1] text');
    assert.ok(!tex.includes('Should not appear anywhere.'));
    assert.ok(!tex.includes('\\verb'), 'Must not use \\verb inside \\footnote{}');
  });

  it('escapes underscores in normal text while keeping underscores untouched inside math', () => {
    const md = 'Variable user_name_id maps to $x_1 + a_{i,j}$ and snake_case_var stays plain.';
    const tex = markdownToLatex(md, 'Underscores');
    assert.ok(
      tex.includes('Variable user\\_name\\_id maps to $x_1 + a_{i,j}$ and snake\\_case\\_var stays plain.')
    );
    assert.ok(!tex.includes('\\emph{name}'));
    assert.ok(!tex.includes('x\\_1'));
  });

  it('does not treat dollar signs in inline or fenced code as math, and escapes currency dollars in prose', () => {
    const md = [
      'Use `$HOME/bin` and `$PATH` instead of paying $5 and $10 for scripts.',
      '',
      '```sh',
      'echo $1 $2 $USER',
      '```',
    ].join('\n');
    const tex = markdownToLatex(md, 'Dollars');
    assert.ok(tex.includes('\\verb|$HOME/bin|'));
    assert.ok(tex.includes('\\verb|$PATH|'));
    assert.ok(tex.includes('paying \\$5 and \\$10 for scripts.'));
    assert.ok(tex.includes('\\begin{verbatim}\necho $1 $2 $USER\n\\end{verbatim}'));
  });

  it('handles multi-level nested mixed lists including nested task items', () => {
    const md = [
      '1. Top ordered item',
      '  - Nested bullet A',
      '    - [ ] Deep unchecked task',
      '    - [x] Deep checked task',
      '  - Nested bullet B',
      '2. Second top item',
    ].join('\n');
    const tex = markdownToLatex(md, 'Nested');
    const expected = [
      '\\begin{enumerate}',
      '  \\item Top ordered item',
      '  \\begin{itemize}',
      '    \\item Nested bullet A',
      '    \\begin{itemize}',
      '      \\item[$\\square$] Deep unchecked task',
      '      \\item[$\\boxtimes$] Deep checked task',
      '    \\end{itemize}',
      '    \\item Nested bullet B',
      '  \\end{itemize}',
      '  \\item Second top item',
      '\\end{enumerate}',
    ].join('\n');
    assert.ok(tex.includes(expected), `Expected nested list structure:\n${expected}\n\nActual:\n${tex}`);
  });

  it('handles YAML tags property and inline #tags without breaking LaTeX export', () => {
    const md = [
      '---',
      'title: Tagged Note',
      'tags:',
      '  - physics',
      '  - math/linear-algebra',
      '---',
      '',
      '# Mechanics',
      '',
      'Review #physics, #math/linear-algebra, and #c_sharp before exam.',
      '',
      '#quantum',
    ].join('\n');

    const tex = markdownToLatex(md, 'Tagged Note');
    // Frontmatter (including tags property) is omitted cleanly
    assert.ok(!tex.includes('tags:'), 'YAML tags property should not leak into LaTeX body');
    assert.ok(tex.includes('\\section{Mechanics}'));
    // Every inline # must be escaped as \# and _ as \_
    assert.ok(tex.includes('\\#physics'), `Expected escaped \\#physics in:\n${tex}`);
    assert.ok(tex.includes('\\#math/linear-algebra'), `Expected escaped \\#math/linear-algebra in:\n${tex}`);
    assert.ok(tex.includes('\\#c\\_sharp'), `Expected escaped \\#c\\_sharp in:\n${tex}`);
    assert.ok(tex.includes('\\#quantum'), `Expected escaped \\#quantum in:\n${tex}`);
    // No unescaped # anywhere in the exported document body
    const body = tex.slice(tex.indexOf('\\begin{document}'));
    assert.equal(/(^|[^\\])#/.test(body), false, `Found unescaped # in LaTeX body:\n${body}`);
  });
});

