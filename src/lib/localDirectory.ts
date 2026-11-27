export interface ImportedFolderEntry {
  relativePath: string;
  name: string;
  parentRelativePath: string;
}

export interface ImportedFileEntry {
  folderRelativePath: string;
  title: string;
  content: string;
}

export interface ImportedDirectoryBundle {
  workspaceName: string;
  folders: ImportedFolderEntry[];
  documents: ImportedFileEntry[];
  skippedCount: number;
}

const ALLOWED_EXTENSIONS = ['.md', '.markdown', '.txt'];
const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.obsidian']);
const MAX_FILE_BYTES = 240_000;
const MAX_FILES = 80;

function isAllowedTextFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Untitled';
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickLocalDirectoryNative(): Promise<ImportedDirectoryBundle | null> {
  const picker = (window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;

  if (!picker) return null;

  const rootHandle = await picker({ mode: 'read' });
  const foldersMap = new Map<string, ImportedFolderEntry>();
  const documents: ImportedFileEntry[] = [];
  let skippedCount = 0;

  async function walk(dirHandle: FileSystemDirectoryHandle, currentPath: string) {
    for await (const entry of dirHandle.values() as AsyncIterable<FileSystemHandle>) {
      if (documents.length >= MAX_FILES) {
        skippedCount += 1;
        continue;
      }

      if (entry.kind === 'directory') {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        const folderPath = currentPath ? `${currentPath}/${entry.name}` : entry.name;
        if (!foldersMap.has(folderPath)) {
          foldersMap.set(folderPath, {
            relativePath: folderPath,
            name: entry.name.slice(0, 80),
            parentRelativePath: currentPath,
          });
        }
        await walk(entry as FileSystemDirectoryHandle, folderPath);
      } else if (entry.kind === 'file') {
        if (!isAllowedTextFile(entry.name)) continue;
        const file = await (entry as FileSystemFileHandle).getFile();
        if (file.size > MAX_FILE_BYTES) {
          skippedCount += 1;
          continue;
        }
        const content = await file.text();
        documents.push({
          folderRelativePath: currentPath,
          title: stripExtension(entry.name).slice(0, 160),
          content,
        });
      }
    }
  }

  await walk(rootHandle, '');

  return {
    workspaceName: rootHandle.name.slice(0, 80) || 'Imported Folder',
    folders: Array.from(foldersMap.values()),
    documents,
    skippedCount,
  };
}

export async function parseFileListDirectory(fileList: FileList): Promise<ImportedDirectoryBundle> {
  const files = Array.from(fileList);
  const foldersMap = new Map<string, ImportedFolderEntry>();
  const documents: ImportedFileEntry[] = [];
  let workspaceName = 'Imported Folder';
  let skippedCount = 0;

  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const segments = rel.split('/').filter(Boolean);

    if (segments.length > 1) {
      workspaceName = segments[0].slice(0, 80);
    }

    const innerSegments = segments.length > 1 ? segments.slice(1) : segments;
    if (innerSegments.some((seg) => IGNORED_DIRS.has(seg) || seg.startsWith('.'))) {
      continue;
    }

    const fileName = innerSegments[innerSegments.length - 1] || file.name;
    if (!isAllowedTextFile(fileName)) continue;

    if (documents.length >= MAX_FILES || file.size > MAX_FILE_BYTES) {
      skippedCount += 1;
      continue;
    }

    // Build nested folder entries
    let parentPath = '';
    for (let idx = 0; idx < innerSegments.length - 1; idx++) {
      const folderName = innerSegments[idx];
      const folderPath = parentPath ? `${parentPath}/${folderName}` : folderName;
      if (!foldersMap.has(folderPath)) {
        foldersMap.set(folderPath, {
          relativePath: folderPath,
          name: folderName.slice(0, 80),
          parentRelativePath: parentPath,
        });
      }
      parentPath = folderPath;
    }

    const content = await file.text();
    documents.push({
      folderRelativePath: parentPath,
      title: stripExtension(fileName).slice(0, 160),
      content,
    });
  }

  return {
    workspaceName,
    folders: Array.from(foldersMap.values()),
    documents,
    skippedCount,
  };
}

export function downloadMarkdownFile(title: string, content: string) {
  const safeName = (title.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim() || 'note') + '.md';
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
