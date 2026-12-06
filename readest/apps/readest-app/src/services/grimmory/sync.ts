import type { Book } from '@/types/book';
import type { GrimmoryBook, GrimmoryReadStatus } from './GrimmoryClient';
import { computeReadStatusSync } from './readStatusSync';
import { computeGrimmoryMetadataSync } from './metadataSync';

export interface GrimmorySyncResult {
  /** Local books to write back via updateBooks() — already merged, one
   *  entry per book even when both read-status and metadata changed. */
  updates: Book[];
  pushBacks: { bookId: number; status: GrimmoryReadStatus }[];
  newMappings: { grimmoryBookId: number; bookHash: string }[];
}

/**
 * Runs the read-status sync pass, then the metadata sync pass on top of its
 * result (not the original library) — updateBooks() writes full book
 * snapshots, not patches, so a book needing both changes must land in a
 * single merged entry or one change silently overwrites the other. Also
 * folds the read-status pass's freshly-discovered title+author fallback
 * mappings into the id lookup metadata sync uses, so a book gets its
 * Grimmory-curated title/author on the very same pass its mapping is first
 * recorded, not one pass later.
 */
export const computeGrimmorySync = (
  fetchedBooks: GrimmoryBook[],
  library: Book[],
  hashByGrimmoryId: Map<number, string>,
  hashByTitleAuthorKey: Map<string, string>,
  normalize: (s: string) => string,
): GrimmorySyncResult => {
  const readStatusResult = computeReadStatusSync(
    fetchedBooks,
    library,
    hashByGrimmoryId,
    hashByTitleAuthorKey,
    normalize,
  );

  const augmentedHashByGrimmoryId = new Map(hashByGrimmoryId);
  for (const m of readStatusResult.newMappings) {
    augmentedHashByGrimmoryId.set(m.grimmoryBookId, m.bookHash);
  }

  const readStatusUpdatesByHash = new Map(readStatusResult.updates.map((b) => [b.hash, b]));
  const libraryWithReadStatusApplied = library.map((b) => readStatusUpdatesByHash.get(b.hash) ?? b);

  const metadataUpdates = computeGrimmoryMetadataSync(
    fetchedBooks,
    libraryWithReadStatusApplied,
    augmentedHashByGrimmoryId,
  );
  const metadataUpdatedHashes = new Set(metadataUpdates.map((b) => b.hash));

  return {
    updates: [
      ...metadataUpdates,
      ...readStatusResult.updates.filter((b) => !metadataUpdatedHashes.has(b.hash)),
    ],
    pushBacks: readStatusResult.pushBacks,
    newMappings: readStatusResult.newMappings,
  };
};
