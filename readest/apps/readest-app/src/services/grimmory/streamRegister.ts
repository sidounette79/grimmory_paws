import { md5 } from 'js-md5';
import type { Book } from '@/types/book';
import type { GrimmoryBook } from './GrimmoryClient';

// "Vraie option comme Meelo" (22.08, Sid) — a lightweight library entry that
// reads directly from Grimmory over HTTP Range requests (RemoteFile, via the
// existing `kind: 'url'` content source — see bookContent.ts) instead of a
// full local download. Deliberately not built on the generic
// importBook(url, ...) path: that one opens and parses the remote file just
// to derive metadata (a real network round trip per book, since
// DocumentLoader.open() needs enough of the file to read the OPF/container),
// which is wasted work here — Grimmory's own catalog listing already carries
// title/authors for every book, so registering ~1000 of them that way would
// mean ~1000 needless fetches. This builds the Book row directly from data
// already in hand.

const FORMAT_BY_EXTENSION: Record<string, Book['format']> = {
  epub: 'EPUB',
  pdf: 'PDF',
  mobi: 'MOBI',
  azw: 'AZW',
  azw3: 'AZW3',
  cbz: 'CBZ',
  fb2: 'FB2',
  fbz: 'FBZ',
  txt: 'TXT',
  md: 'MD',
};

const STREAM_URL_PREFIX = (serverUrl: string) => `${serverUrl}/api/v1/books/`;

// `/stream`, not `/download` — the plain download endpoint ignores the
// `Range` header entirely and always returns the full file (confirmed by
// reading BookDownloadService.streamFile server-side), which would silently
// corrupt RemoteFile's byte-range reads. `/stream` is a dedicated endpoint
// added alongside this feature (22.08) that properly supports Range/ETag
// via FileStreamingService, the same machinery Grimmory's audiobook
// streaming already uses.
export const buildGrimmoryStreamUrl = (
  serverUrl: string,
  bookId: number,
  accessToken: string,
): string => `${STREAM_URL_PREFIX(serverUrl)}${bookId}/stream?token=${encodeURIComponent(accessToken)}`;

export const buildGrimmoryStreamCoverUrl = (
  serverUrl: string,
  bookId: number,
  accessToken: string,
): string =>
  `${serverUrl}/api/v1/media/book/${bookId}/thumbnail?token=${encodeURIComponent(accessToken)}`;

/**
 * True for a local book whose content lives entirely on Grimmory (a stream
 * registration from this module), as opposed to one that merely happens to
 * have been sourced from Grimmory but is fully downloaded (those have no
 * `url`, or the JWT-auth pattern's own concerns don't apply the same way).
 * Used to decide which local books need their embedded token refreshed on
 * each sync pass (the JWT expires — see JwtUtils.accessTokenExpirationMs).
 */
export const isGrimmoryStreamEntry = (book: Book, serverUrl: string): boolean =>
  !!book.url && book.url.startsWith(STREAM_URL_PREFIX(serverUrl));

/**
 * Builds a brand-new stream-registered Book row for a Grimmory catalog
 * entry not yet in the local library. Returns null for a format Readest
 * doesn't recognize (no primaryFile, or an extension outside
 * FORMAT_BY_EXTENSION) — same books auto-download would have skipped.
 */
export const buildGrimmoryStreamBook = (
  grimmoryBook: GrimmoryBook,
  serverUrl: string,
  accessToken: string,
): Book | null => {
  const extension = grimmoryBook.primaryFile?.extension?.toLowerCase();
  const format = extension ? FORMAT_BY_EXTENSION[extension] : undefined;
  if (!format) return null;

  const now = Date.now();
  const hash = md5(`grimmory-stream:${serverUrl}:${grimmoryBook.id}`);
  const title = grimmoryBook.metadata.title?.trim() || 'Untitled';
  const author = grimmoryBook.metadata.authors?.[0]?.trim() || '';

  return {
    hash,
    format,
    title,
    sourceTitle: title,
    author,
    primaryLanguage: grimmoryBook.metadata.language ?? undefined,
    url: buildGrimmoryStreamUrl(serverUrl, grimmoryBook.id, accessToken),
    coverImageUrl: buildGrimmoryStreamCoverUrl(serverUrl, grimmoryBook.id, accessToken),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    downloadedAt: null,
    coverDownloadedAt: null,
  };
};

/**
 * Refreshes the embedded auth token in url/coverImageUrl for books already
 * stream-registered — the JWT expires (JwtUtils.accessTokenExpirationMs,
 * 24h as of 22.08) and this device's token rotates over that session, so a
 * long-lived row would otherwise go stale. Deliberately does NOT bump
 * `updatedAt`: that field drives cross-device LWW merging of real content
 * (progress, notes, user-edited title), and this is a same-content token
 * touch-up, not a change worth winning a merge over on another device.
 */
export const computeGrimmoryStreamTokenRefresh = (
  library: Book[],
  hashByGrimmoryId: Map<number, string>,
  serverUrl: string,
  accessToken: string,
): Book[] => {
  const updates: Book[] = [];
  for (const [grimmoryBookId, hash] of hashByGrimmoryId) {
    const localBook = library.find((b) => b.hash === hash && !b.deletedAt);
    if (!localBook || !isGrimmoryStreamEntry(localBook, serverUrl)) continue;
    const url = buildGrimmoryStreamUrl(serverUrl, grimmoryBookId, accessToken);
    const coverImageUrl = buildGrimmoryStreamCoverUrl(serverUrl, grimmoryBookId, accessToken);
    if (localBook.url === url && localBook.coverImageUrl === coverImageUrl) continue;
    updates.push({ ...localBook, url, coverImageUrl });
  }
  return updates;
};
