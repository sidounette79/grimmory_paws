import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import type { DatabaseService } from '@/types/database';

// Same rationale as opds/sourceMap.ts: one connection reused for the page's
// lifetime, all access serialized through a promise queue so concurrent
// downloads never race on the OPFS-backed SQLite file.
let dbPromise: Promise<DatabaseService> | null = null;
let queue: Promise<unknown> = Promise.resolve();

const getGrimmoryDb = (appService: AppService): Promise<DatabaseService> => {
  if (!dbPromise) {
    dbPromise = appService.openDatabase('grimmory', 'grimmory.db', 'Data');
  }
  return dbPromise;
};

const withGrimmoryDb = <T>(
  appService: AppService,
  fn: (db: DatabaseService) => Promise<T>,
): Promise<T> => {
  const run = queue.then(async () => {
    const db = await getGrimmoryDb(appService);
    return fn(db);
  });
  queue = run.catch(() => undefined);
  return run;
};

export const upsertGrimmorySourceMapping = async (
  appService: AppService,
  input: { serverUrl: string; grimmoryBookId: number; bookHash: string },
): Promise<void> => {
  await withGrimmoryDb(appService, (db) =>
    db.execute(
      `
        INSERT INTO grimmory_source_mappings (server_url, grimmory_book_id, book_hash)
        VALUES (?, ?, ?)
        ON CONFLICT(server_url, grimmory_book_id)
        DO UPDATE SET book_hash = excluded.book_hash
      `,
      [input.serverUrl, input.grimmoryBookId, input.bookHash],
    ),
  );
};

/** Grimmory book IDs already known to be downloaded, keyed for a quick membership check. */
export const getKnownGrimmoryBookIds = async (
  appService: AppService,
  serverUrl: string,
  library: Book[],
): Promise<Set<number>> => {
  const rows = await withGrimmoryDb(appService, (db) =>
    db.select<{ grimmory_book_id: number; book_hash: string }>(
      `SELECT grimmory_book_id, book_hash FROM grimmory_source_mappings WHERE server_url = ?`,
      [serverUrl],
    ),
  );
  const liveHashes = new Set(library.filter((b) => !b.deletedAt).map((b) => b.hash));
  const known = new Set<number>();
  for (const row of rows) {
    // A mapping whose book was since deleted from the library no longer
    // counts as downloaded — otherwise a removed book could never be
    // re-offered for download.
    if (liveHashes.has(row.book_hash)) known.add(row.grimmory_book_id);
  }
  return known;
};

/** grimmory_book_id -> book_hash for every recorded mapping, used by the
 *  read-status pull to resolve which local book a Grimmory row belongs to. */
export const getGrimmoryHashByBookId = async (
  appService: AppService,
  serverUrl: string,
): Promise<Map<number, string>> => {
  const rows = await withGrimmoryDb(appService, (db) =>
    db.select<{ grimmory_book_id: number; book_hash: string }>(
      `SELECT grimmory_book_id, book_hash FROM grimmory_source_mappings WHERE server_url = ?`,
      [serverUrl],
    ),
  );
  return new Map(rows.map((row) => [row.grimmory_book_id, row.book_hash]));
};

/** Reverse lookup for the read-status push: given a local book, its Grimmory
 *  id if one was ever recorded (download, or a prior pull's fallback match). */
export const getGrimmoryIdForHash = async (
  appService: AppService,
  serverUrl: string,
  bookHash: string,
): Promise<number | null> => {
  const rows = await withGrimmoryDb(appService, (db) =>
    db.select<{ grimmory_book_id: number }>(
      `SELECT grimmory_book_id FROM grimmory_source_mappings WHERE server_url = ? AND book_hash = ?`,
      [serverUrl, bookHash],
    ),
  );
  return rows[0]?.grimmory_book_id ?? null;
};
