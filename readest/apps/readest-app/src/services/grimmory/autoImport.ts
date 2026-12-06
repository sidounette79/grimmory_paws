import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { GrimmoryClient, GrimmoryBook } from '@/services/grimmory/GrimmoryClient';
import { upsertGrimmorySourceMapping } from '@/services/grimmory/sourceMap';
import { downloadFile } from '@/libs/storage';
import { uniqueId } from '@/utils/misc';
import { eventDispatcher } from '@/utils/event';

// 25.08 — real diagnostic gap found live (Sid: a bulk import silently "did
// nothing" with no way to tell whether it was hung or every single book was
// failing). `console.error` below is invisible without a debug panel/ADB, so
// surface the very first failure of an app session as an actual toast — one
// real error message beats guessing blind. Session-lifetime flag, not
// per-run, so a big batch with several bad books doesn't spam toasts.
let hasShownDownloadErrorToast = false;

// Same fallback identity used across the Grimmory integration (see the
// comment on `isOwned` in GrimmoryLibrary.tsx): a book already in the
// library through another path (WebDAV, manual copy, a prior download on a
// different device) has no recorded mapping yet, so a normalized
// title+author match is used to avoid offering it again. Wrong match only
// costs a missed "already have it" hint, never a wrong download.
export const normalizeGrimmoryTitle = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(new RegExp('[\\u0300-\\u036f]', 'g'), '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const buildLocalTitleAuthorIndex = (library: Book[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const b of library) {
    if (b.deletedAt) continue;
    map.set(`${normalizeGrimmoryTitle(b.title)}|${normalizeGrimmoryTitle(b.author)}`, b.hash);
  }
  return map;
};

export const isGrimmoryBookOwned = (
  book: GrimmoryBook,
  knownIds: Set<number>,
  localTitleAuthorIndex: Map<string, string>,
): boolean => {
  if (knownIds.has(book.id)) return true;
  const authorKey = normalizeGrimmoryTitle(book.metadata.authors?.[0] ?? '');
  return localTitleAuthorIndex.has(`${normalizeGrimmoryTitle(book.metadata.title)}|${authorKey}`);
};

/**
 * Downloads and imports a single Grimmory book into the local library,
 * recording the source mapping so it's recognized as owned on future
 * pulls (here or on another device, once the read-status/owned-check
 * queries run against the same server_url). Returns the imported Book,
 * or null if the book has no downloadable file or the import failed.
 */
export const downloadOneGrimmoryBook = async (
  appService: AppService,
  client: GrimmoryClient,
  serverUrl: string,
  book: GrimmoryBook,
  library: Book[],
): Promise<Book | null> => {
  if (!book.primaryFile) return null;
  let dstFilePath: string | undefined;
  try {
    const { url, headers } = await client.getDownload(book.id);
    const filename = `${uniqueId()}.${book.primaryFile.extension || 'epub'}`;
    dstFilePath = await appService.resolveFilePath(filename, 'Cache');
    await downloadFile({ appService, dst: dstFilePath, cfp: '', url, headers, singleThreaded: true });
    // `books` is used internally for real content-hash dedup/merge (not just
    // this integration's title+author fallback) — must be the live library,
    // never an empty array, or an exact-duplicate file would be re-imported
    // as a second book instead of merged into the existing one.
    const importedBook = await appService.importBook(dstFilePath, library);
    if (!importedBook) return null;
    await upsertGrimmorySourceMapping(appService, {
      serverUrl,
      grimmoryBookId: book.id,
      bookHash: importedBook.hash,
    });
    return importedBook;
  } catch (e) {
    console.error(`Grimmory download failed for book ${book.id}:`, e);
    if (!hasShownDownloadErrorToast) {
      hasShownDownloadErrorToast = true;
      const message = e instanceof Error ? e.message : String(e);
      eventDispatcher.dispatch('toast', {
        message: `Import failed for "${book.metadata.title}": ${message}`,
        type: 'error',
      });
    }
    return null;
  } finally {
    // Real leak found live (25.08, Sid: 4GB on-device for a ~1.1GB library) —
    // `importBook` only ever *copies* this temp download into its real
    // Books/<hash>/ location (never deletes its source; it can't assume the
    // caller wants that — a user-picked local file must never be deleted out
    // from under them), so every single Grimmory import left a full-size
    // orphan behind in 'Cache'. And 'Cache' here isn't the OS's real,
    // auto-evicted cache dir — capacitorAppService.ts maps it to a plain
    // subfolder under the app's persistent Data directory, so nothing ever
    // reclaimed it. Best-effort: a cleanup failure must never mask the real
    // download/import result above.
    if (dstFilePath) {
      await appService.deleteFile(dstFilePath, 'None').catch(() => {});
    }
  }
};
