/**
 * Matches `[unclear]` and `[unclear: best guess?]` markers emitted by Photo-to-Note
 * transcription so users can easily spot and review uncertain sections.
 */
export const UNCLEAR_MARKER_RE = /\[unclear(?::[^\]]*)?\]/gi;

export interface UnclearMarkerMatch {
  match: string;
  index: number;
  length: number;
}

export function findUnclearMarkers(markdown: string): UnclearMarkerMatch[] {
  if (!markdown) return [];
  const matches: UnclearMarkerMatch[] = [];
  const re = new RegExp(UNCLEAR_MARKER_RE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    matches.push({
      match: m[0],
      index: m.index,
      length: m[0].length,
    });
  }
  return matches;
}

export function countUnclearMarkers(markdown: string): number {
  return findUnclearMarkers(markdown).length;
}
