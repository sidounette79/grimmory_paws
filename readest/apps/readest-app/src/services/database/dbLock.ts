// OPFS-backed WASM SQLite (Turso) grants at most one exclusive access
// handle per file across the whole browser origin — a second tab/window
// racing to open the same database (e.g. grimmory.db, statistics.db) threw
// NoModificationAllowedError immediately, which propagated as an unhandled
// crash: Sid, 22.08, hit the app's global error page ("aie aie aie") every
// ~2 minutes with readest.sidounette.ch open on two devices/tabs at once.
//
// Serialize opens through the standard Web Locks API instead of racing OPFS
// directly: a second tab now queues and waits for the first to release,
// rather than failing outright. The lock is held for the database
// connection's whole lifetime (released on close(), or automatically by the
// browser when the tab is closed/discarded — no separate cleanup path to
// maintain, and no risk of a permanently stuck lock from a crashed tab).

export class DatabaseLockTimeoutError extends Error {
  constructor(name: string) {
    super(
      `Timed out waiting for exclusive access to database "${name}" — ` +
        `it's likely already open in another tab or window.`,
    );
    this.name = 'DatabaseLockTimeoutError';
  }
}

const LOCK_TIMEOUT_MS = 15_000;

/**
 * Acquires a cross-tab exclusive lock named after the database, waiting if
 * another tab already holds it. Resolves to a `release()` function once
 * acquired; throws `DatabaseLockTimeoutError` if the wait exceeds
 * `LOCK_TIMEOUT_MS`. On browsers without the Web Locks API, resolves
 * immediately with a no-op release (same racy behavior as before this fix).
 */
export async function acquireDatabaseLock(name: string): Promise<() => void> {
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return () => {};
  }

  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LOCK_TIMEOUT_MS);

  try {
    await new Promise<void>((resolveAcquired, rejectAcquired) => {
      navigator.locks
        .request(`readest-db:${name}`, { signal: controller.signal }, () => {
          resolveAcquired();
          // Keep the lock held until `release()` resolves this promise —
          // the Web Locks API releases a lock when its request callback's
          // returned promise settles, not when the callback itself returns.
          return held;
        })
        .catch((e: unknown) => {
          if ((e as Error)?.name === 'AbortError') {
            rejectAcquired(new DatabaseLockTimeoutError(name));
          } else {
            rejectAcquired(e);
          }
        });
    });
  } finally {
    clearTimeout(timeoutId);
  }

  return release;
}
