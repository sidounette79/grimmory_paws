import type { Book } from '@/types/book';
import type { GrimmoryBook } from './GrimmoryClient';

/**
 * One-way pull: Grimmory's title/author (curated there — merges, author
 * unification, cleanup) always wins over whatever a book was imported with.
 * Sid, 22.08: finished a big Grimmory metadata cleanup and none of it showed
 * up in Readest — books there had been imported once, from the raw epub's
 * own embedded metadata, and nothing ever revisited them afterward.
 * Deliberately overwrites a title/author she may have hand-edited in Readest
 * itself — her call (asked directly, chose automatic over a manual button).
 *
 * Pure function, mirrors computeReadStatusSync's shape/testability. Only
 * resolves already-recorded mappings (hashByGrimmoryId) — the read-status
 * sync pass discovers new title+author fallback mappings, so run this
 * after merging its `newMappings` into hashByGrimmoryId to cover a book on
 * the very first pass too.
 */
export const computeGrimmoryMetadataSync = (
  fetchedBooks: GrimmoryBook[],
  library: Book[],
  hashByGrimmoryId: Map<number, string>,
): Book[] => {
  const updates: Book[] = [];

  for (const gBook of fetchedBooks) {
    const hash = hashByGrimmoryId.get(gBook.id);
    if (!hash) continue;

    const localBook = library.find((b) => b.hash === hash && !b.deletedAt);
    if (!localBook) continue;

    const remoteTitle = gBook.metadata.title?.trim();
    const remoteAuthor = gBook.metadata.authors?.[0]?.trim();
    const titleChanged = !!remoteTitle && remoteTitle !== localBook.title;
    const authorChanged = !!remoteAuthor && remoteAuthor !== localBook.author;
    if (!titleChanged && !authorChanged) continue;

    updates.push({
      ...localBook,
      ...(titleChanged ? { title: remoteTitle! } : {}),
      ...(authorChanged ? { author: remoteAuthor! } : {}),
    });
  }

  return updates;
};
