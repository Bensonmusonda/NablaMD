import { Folder, MarkdownDocument, SyntaxPlugin, Workspace } from '../types/folio';

export const BUILTIN_PLUGINS: Omit<SyntaxPlugin, 'ownerId' | 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'plugin_wikilinks',
    name: 'Wiki-Links',
    description: 'Link between workspace notes using [[Document Title]] syntax.',
    scope: 'inline',
    pattern: '\\[\\[([^\\]]+)\\]\\]',
    flags: 'g',
    templateType: 'wikilink',
    accentColor: 'blue',
    labelPrefix: '',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'plugin_highlights',
    name: 'Editorial Highlight',
    description: 'Highlight key phrases inline with ==highlighted text==.',
    scope: 'inline',
    pattern: '==([^=\\n]+)==',
    flags: 'g',
    templateType: 'highlight',
    accentColor: 'amber',
    labelPrefix: '',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'plugin_callouts',
    name: 'Callout Admonitions',
    description: 'Render structured callouts with > [!NOTE] or > [!TIP] prefixes.',
    scope: 'block',
    pattern: '^>\\s*\\[!(NOTE|TIP|WARN|IDEA)\\]\\s*(.*)$',
    flags: 'i',
    templateType: 'callout',
    accentColor: 'blue',
    labelPrefix: 'Note',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'plugin_math_inline',
    name: 'Math Expressions',
    description: 'Format mathematical formulas with $E = mc^2$ or $$...$$ blocks.',
    scope: 'inline',
    pattern: '\\$([^$\\n]+)\\$',
    flags: 'g',
    templateType: 'math',
    accentColor: 'violet',
    labelPrefix: '',
    enabled: true,
    isBuiltIn: true,
  },
  {
    id: 'plugin_status_tags',
    name: 'Workflow Markers',
    description: 'Render inline status markers such as @todo, @doing, @done, or @idea.',
    scope: 'inline',
    pattern: '@(todo|doing|done|urgent|idea)\\b',
    flags: 'gi',
    templateType: 'badge',
    accentColor: 'emerald',
    labelPrefix: '',
    enabled: true,
    isBuiltIn: true,
  },
];

export const LEGACY_STARTER_DOC_IDS_FOR_MIGRATION = [
  'doc_welcome_folio',
  'doc_plugin_guide',
  'doc_syntax_benchmark',
] as const;

export function migrateLegacyWelcomeTitle(title: string): string | null {
  if (title.trim().toLowerCase() === 'welcome to folio') {
    return 'Welcome to NablaMD';
  }
  return null;
}

export function migrateLegacyStarterContent(content: string): string | null {
  let next = content;
  next = next.replaceAll('[[Welcome to Folio]]', '[[Welcome to NablaMD]]');
  next = next.replaceAll('Folio treats markdown syntax', 'NablaMD treats markdown syntax');
  next = next.replaceAll('Folio Syntax Benchmark', 'NablaMD Syntax Benchmark');
  next = next.replaceAll('rule in Folio.', 'rule in NablaMD.');
  return next !== content ? next : null;
}

export function createSyntaxBenchmarkDocument(
  ownerId: string,
  workspaceId = 'ws_field_notes',
  now = Date.now()
): MarkdownDocument {
  return {
    id: 'doc_syntax_benchmark',
    ownerId,
    workspaceId,
    folderId: '',
    title: 'Markdown Syntax Benchmark',
    content: `---
suite: NablaMD Syntax Benchmark
version: 1
verified: true
updated: 2026-11-26
tags:
  - markdown
  - benchmark
  - live-editor
reference: "[[Welcome to NablaMD]]"
---

# Heading Level 1 — Syntax Benchmark
## Heading Level 2 — Inline & Structural Elements
### Heading Level 3 — Lists, Tasks & Quotes
#### Heading Level 4 — Math & Code Fences
##### Heading Level 5 — Tables & Callouts
###### Heading Level 6 — Compact Subheading

This document lives in the root of **Field Notes** and exercises every supported Markdown and plugin syntax rule in NablaMD. Tap any block in Live mode to inspect its raw syntax, or switch to Read mode to preview clean typography.

---

## Inline Typography & Plugins

Combine **bold asterisks**, __bold underscores__, *italic asterisks*, _italic underscores_, ~~strikethrough~~, and \`inline_code(arg)\` directly inside prose, alongside standard [MDN Markdown Reference](https://developer.mozilla.org).

Built-in plugins support ==editorial highlights==, cross-note wiki-links like [[Welcome to NablaMD]], [[Plugin Studio Guide]], and [[Architecture Roadmap]], plus workflow status markers: @todo, @doing, @done, @urgent, and @idea.

> Standard blockquote for quiet emphasis, notes, or editorial citations.

> [!NOTE] Informative callouts highlight context without interrupting reading flow.
> [!TIP] Press Tab inside table cells or code blocks to navigate and indent cleanly.
> [!WARN] Keep YAML frontmatter starting on line 0 with --- so Properties stay structured.
> [!IDEA] Open Plugins in the menu to add custom regex rules alongside these defaults.

***

## Lists & Interactive Checkboxes

- Unordered bullet item using \`-\`
  - Nested second-level bullet item
* Alternate unordered marker using \`*\`
+ Alternate unordered marker using \`+\`

1. First ordered item
2. Second ordered item
   1. Nested ordered sub-step
3. Third ordered item

- [x] YAML Properties parsed at the top of the note (text, number, checkbox, date, list, link)
- [x] Inline formatting, highlights, wiki-links, and workflow tags @done
  - [x] Nested completed subtask
  - [ ] Nested pending subtask @todo
- [ ] Switch between Light, Dark, Sepia, and System themes to inspect contrast @doing

---

## Mathematical Expressions

Inline formulas render inside prose: mass-energy equivalence $E = mc^2$, angles $\\alpha + \\beta = \\gamma$, fractions $\\frac{a}{b} \\approx \\sqrt{x^2 + y^2}$, and summations $\\sum_{i=1}^{n} x_i \\leq \\infty$.

Single-line display math:

$$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$

Multi-line display math block:

$$
\\sigma = \\sqrt{\\frac{1}{N} \\sum_{i=1}^{N} (x_i - \\mu)^2}
$$

---

## Fenced Code Blocks

Code blocks support editable language tags, syntax highlighting, Tab/Shift+Tab indentation, and live bracket/JSON linting.

\`\`\`ts
// TypeScript sample: edit brackets or quotes to test live diagnostics
interface BenchmarkResult {
  name: string;
  passed: boolean;
  count: number;
}

export function summarize(items: BenchmarkResult[]): string {
  const passed = items.filter((item) => item.passed).length;
  return \`\${passed}/\${items.length} checks passed\`;
}
\`\`\`

\`\`\`json
{
  "workspace": "Field Notes",
  "features": ["frontmatter", "tables", "math", "plugins"],
  "synced": true
}
\`\`\`

\`\`\`py
# Python sample
def score_note(blocks: list[str]) -> int:
    return sum(1 for block in blocks if block.strip())
\`\`\`

---

## Tables, Alignment & Scrolling

Aligned GFM table with inline formatting, wiki-links, workflow badges, and an escaped pipe (\`\\|\`):

| Feature | Alignment | Status | Score |
| :--- | :---: | :--- | ---: |
| **Inline** \`code\` & ==highlight== | Left | @done | 100 |
| Wiki-link [[Welcome to NablaMD]] | Center | @doing | 95 |
| Escaped pipe \`A \\| B\` | Right | @todo | 88 |

Wide multi-column table demonstrating horizontal scroll on narrow screens with bounded cell wrapping:

| Module | Owner | State | Sync Mode | Priority | Target | Implementation Notes |
| :--- | :--- | :---: | :--- | :---: | ---: | :--- |
| Block Parser | Core | @done | Instant | P0 | 1.0 | Parses headings, lists, fences, math blocks, and aligned tables without cursor jump. |
| YAML Properties | Metadata | @done | Instant | P1 | 1.1 | Infers text, number, checkbox, date, list, and link types from leading frontmatter. |
| Table Operations | Editor | @done | Debounced | P1 | 1.2 | Supports row/column edits, smart sorting, cell navigation, and horizontal scrolling. |`,
    createdAt: now,
    updatedAt: now,
  };
}

export function createVectorCalculusShowcaseDocument(
  ownerId: string,
  workspaceId = 'ws_field_notes',
  now = Date.now()
): MarkdownDocument {
  return {
    id: 'doc_nabla_showcase',
    ownerId,
    workspaceId,
    folderId: '',
    title: "Vector Calculus & Maxwell's Equations",
    content: `---
course: Electromagnetism II
status: Verified
updated: 2026-12-08
tags:
  - physics
  - vector-calculus
  - electromagnetism
---

# Maxwell's Equations in Differential Form

The nabla operator $\\nabla = (\\partial_x, \\partial_y, \\partial_z)$ unifies ==divergence, curl, and gradient== across classical field theory. Pair these notes with [[Architecture Roadmap]] or customize inline notation in [[Plugin Studio Guide]] #nabla #maxwell

> [!NOTE] In differential form, Maxwell's equations connect local field flux and circulation directly to charge density $\\rho$ and current density $\\mathbf{J}$ at every point in space.

$$\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}, \\qquad \\nabla \\cdot \\mathbf{B} = 0$$

$$\\nabla \\times \\mathbf{E} = -\\frac{\\partial \\mathbf{B}}{\\partial t}, \\qquad \\nabla \\times \\mathbf{B} = \\mu_0 \\mathbf{J} + \\mu_0 \\varepsilon_0 \\frac{\\partial \\mathbf{E}}{\\partial t}$$

---

## Operator & Law Summary

| Law | Differential Form | Physical Meaning | Primary Source |
| :--- | :--- | :--- | :--- |
| **Gauss's Law** | $\\nabla \\cdot \\mathbf{E} = \\rho / \\varepsilon_0$ | Electric flux diverges from net charge | Charge density $\\rho$ |
| **Gauss's Law (Magnetism)** | $\\nabla \\cdot \\mathbf{B} = 0$ | No isolated magnetic monopoles exist | Closed field loops |
| **Faraday's Law** | $\\nabla \\times \\mathbf{E} = -\\partial_t \\mathbf{B}$ | Changing magnetic fields induce curl in $\\mathbf{E}$ | Time-varying $\\mathbf{B}$ |
| **Ampère–Maxwell Law** | $\\nabla \\times \\mathbf{B} = \\mu_0(\\mathbf{J} + \\varepsilon_0 \\partial_t \\mathbf{E})$ | Currents and displacement flux generate $\\mathbf{B}$ | Current $\\mathbf{J}$ & $\\partial_t \\mathbf{E}$ |

---

## Numerical Divergence Check

\`\`\`py
import numpy as np

def divergence_3d(fx: np.ndarray, fy: np.ndarray, fz: np.ndarray, h: float) -> np.ndarray:
    """Compute central-difference divergence on a uniform 3D grid."""
    dfx = np.gradient(fx, h, axis=0)
    dfy = np.gradient(fy, h, axis=1)
    dfz = np.gradient(fz, h, axis=2)
    return dfx + dfy + dfz
\`\`\`

---

## Review Checklist

- [x] Verify integral-to-differential equivalence via Divergence and Stokes' theorems @done
- [x] Confirm vacuum wave speed relation $\\mu_0 \\varepsilon_0 = 1 / c^2$ @done
- [ ] Derive the free-space wave equation $\\nabla^2 \\mathbf{E} = \\mu_0 \\varepsilon_0 \\frac{\\partial^2 \\mathbf{E}}{\\partial t^2}$ @doing
- [ ] Export polished lecture notes to LaTeX (\`.tex\`) and PDF @todo`,
    createdAt: now,
    updatedAt: now,
  };
}

export function createStarterDataset(ownerId: string): {
  workspaces: Workspace[];
  folders: Folder[];
  documents: MarkdownDocument[];
  plugins: SyntaxPlugin[];
} {
  const now = Date.now();
  const wsId = 'ws_field_notes';
  const folderDraftsId = 'fld_drafts';
  const folderSpecsId = 'fld_specs';

  const workspaces: Workspace[] = [
    {
      id: wsId,
      ownerId,
      name: 'Field Notes',
      sourceType: 'cloud',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const folders: Folder[] = [
    {
      id: folderDraftsId,
      ownerId,
      workspaceId: wsId,
      parentFolderId: '',
      name: 'Essays',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: folderSpecsId,
      ownerId,
      workspaceId: wsId,
      parentFolderId: '',
      name: 'Architecture',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const documents: MarkdownDocument[] = [
    {
      id: 'doc_welcome_folio',
      ownerId,
      workspaceId: wsId,
      folderId: '',
      title: 'Welcome to NablaMD',
      content: `# Quiet writing, rendered as you think

Tap any paragraph, heading, or list item below to inspect and edit its **raw markdown syntax** in place. Move away from a block and it settles immediately into clean typography.

> [!TIP] Try Live Inline Mode: tap this callout to reveal the underlying syntax, or tap the checkboxes below directly.

## What works right out of the box

- [x] Real-time inline rendering without split-screen clutter
- [x] Nested project directories and local folder import
- [ ] Connect Google Sign-In to sync across mobile and desktop @todo
- [ ] Create your own custom markdown syntax inside [[Plugin Studio Guide]]

You can also emphasize ==important phrases==, link across notes like [[Architecture Roadmap]], or write compact inline math such as $E = mc^2$ and $x_i^2 + y_i^2 = r^2$.

\`\`\`ts
// Fenced code blocks stay clean when reading and expand on tap
export function syncWorkspace(name: string) {
  return \`Synced \${name} across devices\`;
}
\`\`\``,
      createdAt: now,
      updatedAt: now,
    },
    createVectorCalculusShowcaseDocument(ownerId, wsId, now - 15000),
    createSyntaxBenchmarkDocument(ownerId, wsId, now - 30000),
    {
      id: 'doc_plugin_guide',
      ownerId,
      workspaceId: wsId,
      folderId: folderDraftsId,
      title: 'Plugin Studio Guide',
      content: `# Extending Markdown with Plugins

NablaMD treats markdown syntax as an open grammar. Open **Plugins** from the toolbar to toggle built-in syntax rules or author new inline and block extensions.

> [!NOTE] Custom plugins run safely through React token rendering and sync across every signed-in device.

## Example Syntax Patterns

1. **Status markers**: Use @todo, @doing, @done, or @idea anywhere in a sentence.
2. **Custom citations**: Try adding an inline regex like \`\\^\\[([^\\]]+)\\]\` with the Underline or Badge template.
3. **Callouts**: Prefix a quote line with \`> [!IDEA]\` or \`> [!WARN]\` to structure field notes.

Return to [[Welcome to NablaMD]] whenever you want to test cross-note navigation.`,
      createdAt: now - 60000,
      updatedAt: now - 60000,
    },
    {
      id: 'doc_architecture',
      ownerId,
      workspaceId: wsId,
      folderId: folderSpecsId,
      title: 'Architecture Roadmap',
      content: `# Mobile-First Sync Architecture

> [!IDEA] Keep 85% of the mobile screen dedicated to calm prose, placing workspace switching and syntax helpers inside natural thumb reach.

## Directory Workspaces

- Import any local folder of \`.md\` files into a workspace
- Organize notes inside nested folders without leaving the editor
- Export individual notes or full workspace trees back to disk @done

## Next Milestones

- [x] Block-aware live inline parser with zero cursor jump
- [x] Dark and light surface pairing with optical tracking compensation
- [ ] Draft your next essay right here`,
      createdAt: now - 120000,
      updatedAt: now - 120000,
    },
  ];

  const plugins: SyntaxPlugin[] = BUILTIN_PLUGINS.map((p) => ({
    ...p,
    ownerId,
    createdAt: now,
    updatedAt: now,
  }));

  return { workspaces, folders, documents, plugins };
}
