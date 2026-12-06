import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import type { DatabaseService } from '@/types/database';

// A single connection is opened once and reused for the lifetime of the
// page, instead of opening/closing a fresh connection per call. Opening
// multiple concurrent connections to the same OPFS-backed SQLite file (as
// happens during auto-download with DOWNLOAD_CONCURRENCY > 1) can race on
// the WAL file and corrupt it. All access is additionally serialized
// through a promise queue so overlapping calls never touch the connection
// at the same time.
let dbPromise: Promise<DatabaseService> | null = null;
let queue: Promise<unknown> = Promise.resolve();

const getOPDSDb = (appService: AppService): Promise<DatabaseService> => {
  if (!dbPromise) {
    dbPromise = appService.openDatabase('opds', 'opds.db', 'Data');
  }
  return dbPromise;
};

const withOPDSDb = <T>(
  appService: AppService,
  fn: (db: DatabaseService) => Promise<T>,
): Promise<T> => {
  const run = queue.then(async () => {
    const db = await getOPDSDb(appService);
    return fn(db);
  });
  // Keep the queue alive even if this call rejects, so later calls still run.
  queue = run.catch(() => undefined);
  return run;
};

export const upsertOPDSSourceMapping = async (
  appService: AppService,
  input: { catalogId: string; sourceUrl: string; bookHash: string },
): Promise<void> => {
  if (!input.catalogId || !input.sourceUrl || !input.bookHash) return;
  await withOPDSDb(appService, (db) =>
    db.execute(
      `
        INSERT INTO opds_source_mappings (catalog_id, source_url, book_hash)
        VALUES (?, ?, ?)
        ON CONFLICT(catalog_id, source_url)
        DO UPDATE SET book_hash = excluded.book_hash
      `,
      [input.catalogId, input.sourceUrl, input.bookHash],
    ),
  );
};

export const findBookByOPDSSources = async (
  appService: AppService,
  input: { catalogId: string; sourceUrls: string[]; library: Book[] },
): Promise<Book | null> => {
  const sourceUrls = Array.from(new Set(input.sourceUrls.filter(Boolean)));
  if (!input.catalogId || sourceUrls.length === 0 || input.library.length === 0) return null;
  const rows = await withOPDSDb(appService, (db) =>
    db.select<{ book_hash: string }>(
      `
        SELECT book_hash
        FROM opds_source_mappings
        WHERE catalog_id = ?
          AND source_url IN (${sourceUrls.map(() => '?').join(', ')})
      `,
      [input.catalogId, ...sourceUrls],
    ),
  );
  return (
    rows
      .map((row) => input.library.find((book) => book.hash === row.book_hash && !book.deletedAt))
      .find(Boolean) ?? null
  );
};
