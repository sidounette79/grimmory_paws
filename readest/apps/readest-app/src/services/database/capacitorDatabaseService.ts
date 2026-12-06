import { DatabaseService, DatabaseExecResult, DatabaseRow, DatabaseOpts } from '@/types/database';

// 23.08 — real native SQLite for the Capacitor Android shell, replacing the
// WASM/OPFS-backed WebDatabaseService. This is the actual root-cause fix for
// the `dbLock.ts` cross-tab/cross-process lock saga: OPFS's SQLite VFS only
// allows one exclusive access handle per file in the whole browser, which is
// what forced building a lock in the first place. A real native SQLite file
// (via @capacitor-community/sqlite) has no such restriction — there's only
// ever one native app process, no other "tab" that could contend for it.
//
// NOT verified on a real device yet — @capacitor-community/sqlite's exact
// method signatures/error shapes are implemented from its documented API,
// not confirmed against a live run. Needs real testing before trusting this
// under real usage (large imports, concurrent reads during a write, etc.).

// Turso's sqlite dialect uses `?`/`?1` positional params the same way
// better-sqlite3/capacitor-sqlite do, so params pass through unchanged.

let sqliteConnection: import('@capacitor-community/sqlite').SQLiteConnection | null = null;
const getSQLiteConnection = async () => {
  if (!sqliteConnection) {
    const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite');
    sqliteConnection = new SQLiteConnection(CapacitorSQLite);
    // Real bug found live (25.08, Sid: "CreateConnection: Connection
    // Readest_grimmory already exists" on every launch, database effectively
    // unusable). The plugin's own docs call this out: its JS-side connection
    // registry lives in this WebView's JS context, but the *native* side
    // (Kotlin/Java) can keep a connection open across a JS-context reload
    // (remote-URL mode reloads the page on every deploy/navigation, without a
    // full process kill) — so `isConnection()` wrongly reports "unknown" and
    // `createConnection()` then collides with a connection that natively
    // never closed. `checkConnectionsConsistency()` reconciles the two,
    // clearing stale native connections — must run once, before any other
    // connection call, or every open() throws forever.
    try {
      await sqliteConnection.checkConnectionsConsistency();
    } catch (error) {
      console.warn('SQLite checkConnectionsConsistency failed:', error);
    }
  }
  return sqliteConnection;
};

// SQLite connection names can't contain path separators — flatten the same
// way the web backend flattens its OPFS handle name (see webAppService.ts).
const toConnectionName = (fullPath: string) =>
  fullPath.replace(/[/\\]+/g, '_').replace(/^_+/, '');

export class CapacitorDatabaseService implements DatabaseService {
  private db: import('@capacitor-community/sqlite').SQLiteDBConnection;
  private name: string;

  private constructor(db: import('@capacitor-community/sqlite').SQLiteDBConnection, name: string) {
    this.db = db;
    this.name = name;
  }

  static async open(path: string, opts?: DatabaseOpts): Promise<CapacitorDatabaseService> {
    const name = toConnectionName(path);
    const sqlite = await getSQLiteConnection();
    const readonly = opts?.readonly ?? false;
    const isConsistent = (await sqlite.isConnection(name, readonly)).result;
    let db: import('@capacitor-community/sqlite').SQLiteDBConnection;
    if (isConsistent) {
      db = await sqlite.retrieveConnection(name, readonly);
    } else {
      try {
        db = await sqlite.createConnection(name, false, 'no-encryption', 1, readonly);
      } catch (error) {
        // Second layer of defense on top of checkConnectionsConsistency()
        // above — belt-and-suspenders for the same native/JS registry
        // mismatch, in case a connection races the startup consistency
        // check. If it's genuinely "already exists" the native side has one
        // ready to hand back; anything else is a real failure, rethrow.
        if (error instanceof Error && /already exists/i.test(error.message)) {
          db = await sqlite.retrieveConnection(name, readonly);
        } else {
          throw error;
        }
      }
    }
    await db.open();
    return new CapacitorDatabaseService(db, name);
  }

  async execute(sql: string, params: unknown[] = []): Promise<DatabaseExecResult> {
    const result = await this.db.run(sql, params as unknown[]);
    return {
      rowsAffected: result.changes?.changes ?? 0,
      lastInsertId: result.changes?.lastId ?? 0,
    };
  }

  async select<T extends DatabaseRow = DatabaseRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const result = await this.db.query(sql, params as unknown[]);
    return (result.values ?? []) as T[];
  }

  async batch(statements: string[]): Promise<void> {
    await this.db.execute('BEGIN TRANSACTION;', false);
    try {
      for (const sql of statements) {
        await this.db.execute(sql, false);
      }
      await this.db.execute('COMMIT;', false);
    } catch (error) {
      await this.db.execute('ROLLBACK;', false);
      throw error;
    }
  }

  async close(): Promise<void> {
    const sqlite = await getSQLiteConnection();
    await this.db.close();
    await sqlite.closeConnection(this.name, false);
  }
}
