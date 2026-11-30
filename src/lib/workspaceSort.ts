/**
 * Shared natural, case-insensitive alphabetical comparators for workspace trees
 * (folders and documents). Ensures consistent ordering across local state,
 * Firestore snapshots, sidebar trees, search results, and move dialogs.
 */
export function compareNamesNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function sortFoldersAlphabetically<T extends { name: string; id: string }>(
  items: T[]
): T[] {
  return [...items].sort(
    (a, b) => compareNamesNatural(a.name, b.name) || a.id.localeCompare(b.id)
  );
}

export function sortDocumentsAlphabetically<T extends { title: string; id: string }>(
  items: T[]
): T[] {
  return [...items].sort(
    (a, b) => compareNamesNatural(a.title, b.title) || a.id.localeCompare(b.id)
  );
}
