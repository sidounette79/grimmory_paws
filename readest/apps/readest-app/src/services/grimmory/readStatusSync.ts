import type { Book, ReadingStatus } from '@/types/book';
import { pickFresherReadingStatus, withReadingStatus } from '@/app/library/utils/libraryUtils';
import type { GrimmoryBook, GrimmoryReadStatus } from './GrimmoryClient';
import { fromGrimmoryReadStatus, toGrimmoryReadStatus } from './readStatus';

export interface ReadStatusSyncResult {
  /** Local books to write back via updateBooks() — Grimmory was fresher. */
  updates: Book[];
  /** Grimmory books to update — the local side was fresher. */
  pushBacks: { bookId: number; status: GrimmoryReadStatus }[];
  /** Fallback title+author matches not yet recorded in grimmory_source_mappings. */
  newMappings: { grimmoryBookId: number; bookHash: string }[];
}

/**
 * Two-way merge for one Grimmory catalog listing against the local library.
 * Pure function so the LWW logic is unit-testable without a DB or network.
 *
 * Grimmory's REST API only exposes a per-field timestamp for the 'READ'
 * transition (`dateFinished`) — every other status (READING/PAUSED/etc.) has
 * no equivalent, so those can't be fairly compared against Readest's
 * `readingStatusUpdatedAt`. Rule: adopt Grimmory's status outright when the
 * local book has never had one set (first sync); otherwise only apply a
 * remote 'READ' when its `dateFinished` is newer than the local
 * `readingStatusUpdatedAt` (pickFresherReadingStatus); every other
 * disagreement is resolved by pushing the local status back up, since
 * Readest is where Sid actually marks progress day to day.
 */
export const computeReadStatusSync = (
  fetchedBooks: GrimmoryBook[],
  library: Book[],
  hashByGrimmoryId: Map<number, string>,
  hashByTitleAuthorKey: Map<string, string>,
  normalize: (s: string) => string,
): ReadStatusSyncResult => {
  const updates: Book[] = [];
  const pushBacks: { bookId: number; status: GrimmoryReadStatus }[] = [];
  const newMappings: { grimmoryBookId: number; bookHash: string }[] = [];

  for (const gBook of fetchedBooks) {
    let hash = hashByGrimmoryId.get(gBook.id);
    if (!hash) {
      const authorKey = normalize(gBook.metadata.authors?.[0] ?? '');
      hash = hashByTitleAuthorKey.get(`${normalize(gBook.metadata.title)}|${authorKey}`);
      if (hash) newMappings.push({ grimmoryBookId: gBook.id, bookHash: hash });
    }
    if (!hash) continue;

    const localBook = library.find((b) => b.hash === hash && !b.deletedAt);
    if (!localBook) continue;

    const remoteStatus = fromGrimmoryReadStatus(gBook.readStatus);

    if (!localBook.readingStatus) {
      if (remoteStatus) updates.push(withReadingStatus(localBook, remoteStatus));
      continue;
    }

    if (!remoteStatus) {
      pushBacks.push({ bookId: gBook.id, status: toGrimmoryReadStatus(localBook.readingStatus) });
      continue;
    }

    if (gBook.readStatus === 'READ' && gBook.dateFinished) {
      const remoteFields = {
        readingStatus: 'finished' as ReadingStatus,
        readingStatusUpdatedAt: new Date(gBook.dateFinished).getTime(),
      };
      const winner = pickFresherReadingStatus(localBook, remoteFields);
      if (winner.readingStatusUpdatedAt === remoteFields.readingStatusUpdatedAt) {
        if (localBook.readingStatus !== 'finished') {
          updates.push(withReadingStatus(localBook, 'finished'));
        }
        continue;
      }
    }

    if (remoteStatus !== localBook.readingStatus) {
      pushBacks.push({ bookId: gBook.id, status: toGrimmoryReadStatus(localBook.readingStatus) });
    }
  }

  return { updates, pushBacks, newMappings };
};
