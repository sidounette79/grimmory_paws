import { FileSystem, SaveLibraryBooksOptions } from '@/types/system';
import { Book } from '@/types/book';
import { getLibraryFilename } from '@/utils/book';
import { safeLoadJSON, safeSaveJSON } from './persistence';

const COVER_CONCURRENCY = 20;

async function processInBatches<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    await Promise.all(items.slice(i, i + concurrency).map(fn));
  }
}

// 25.08, Sid — "pourquoi c'est aussi long si c'est stocké dans la coquille et
// la db dedans ?". Answered for real via these two split timings, surfaced
// in the coccinelle (native-debug-panel.tsx): there's no real DB behind the
// book list at all, just one JSON file (`jsonMs` below is that single read,
// expected to be fast regardless of library size). The actual cost is
// `coverMs` — generateCoverImageUrl below runs once per book and does its
// own native Filesystem `exists()` (+ another native call to build the
// URL/blob), each one a real Capacitor JS<->native bridge round-trip. At
// ~1000+ books that's 2000+ individual native calls, batched only 20 at a
// time — dominates over the JSON read by design, not a bug in the merge
// logic, but real, measurable, and exactly where a future optimization
// (caching known-good cover paths, skipping the exists() check for books
// whose cover was already confirmed present at a prior load) should aim.
let lastLoadStats: { bookCount: number; jsonMs: number; coverMs: number; totalMs: number } | null =
  null;
export const getLastLibraryLoadStats = () => lastLoadStats;

export async function loadLibraryBooks(
  fs: FileSystem,
  generateCoverImageUrl: (book: Book) => Promise<string>,
): Promise<Book[]> {
  const totalStart = performance.now();
  const libraryFilename = getLibraryFilename();

  if (!(await fs.exists('', 'Books'))) {
    await fs.createDir('', 'Books', true);
  }

  const jsonStart = performance.now();
  const books = await safeLoadJSON<Book[]>(fs, libraryFilename, 'Books', []);
  const jsonMs = Math.round(performance.now() - jsonStart);

  const coverStart = performance.now();
  await processInBatches(books, COVER_CONCURRENCY, async (book) => {
    book.coverImageUrl = await generateCoverImageUrl(book);
    book.updatedAt ??= book.lastUpdated || Date.now();
  });
  const coverMs = Math.round(performance.now() - coverStart);

  lastLoadStats = {
    bookCount: books.length,
    jsonMs,
    coverMs,
    totalMs: Math.round(performance.now() - totalStart),
  };

  return books;
}

export async function saveLibraryBooks(
  fs: FileSystem,
  books: Book[],
  options?: SaveLibraryBooksOptions,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const incoming = books.map(({ coverImageUrl, ...rest }) => rest);

  if (options?.replace) {
    await safeSaveJSON(fs, getLibraryFilename(), 'Books', incoming);
    return;
  }

  // Merge-floor: treat the on-disk library as a floor. A routine save may add
  // new books or modify existing rows (including setting `deletedAt`
  // tombstones), but it must never silently drop a book that exists on disk.
  // This stops a stale or partially-loaded in-memory library (e.g. the
  // cold-start "Open with" race) from wiping library.json. Deliberate removals
  // must go through `{ replace: true }`.
  const existing = await safeLoadJSON<Book[]>(fs, getLibraryFilename(), 'Books', []);
  const merged = new Map<string, Book>();
  for (const book of existing) merged.set(book.hash, book);
  for (const book of incoming) merged.set(book.hash, book); // incoming wins per hash
  await safeSaveJSON(fs, getLibraryFilename(), 'Books', Array.from(merged.values()));
}
