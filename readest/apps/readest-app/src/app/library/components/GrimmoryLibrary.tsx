import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { MdCheckCircle, MdVisibility, MdVisibilityOff, MdBlock, MdReplay } from 'react-icons/md';
import type { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { GrimmoryClient, GrimmoryBook, GrimmoryReadStatus } from '@/services/grimmory/GrimmoryClient';
import {
  getKnownGrimmoryBookIds,
  getGrimmoryHashByBookId,
  upsertGrimmorySourceMapping,
} from '@/services/grimmory/sourceMap';
import { computeGrimmorySync } from '@/services/grimmory/sync';
import { isGrimmoryStreamEntry } from '@/services/grimmory/streamRegister';
import {
  normalizeGrimmoryTitle as normalize,
  buildLocalTitleAuthorIndex,
  isGrimmoryBookOwned,
  downloadOneGrimmoryBook,
} from '@/services/grimmory/autoImport';

type DownloadState = 'idle' | 'downloading' | 'done' | 'error';

const GrimmoryLibrary: React.FC = () => {
  const _ = useTranslation();
  const { appService, envConfig } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const {
    library,
    setLibrary,
    setLibraryFast,
    refreshGroups,
    updateBooks,
    acquireGrimmoryImportLock,
    releaseGrimmoryImportLock,
  } = useLibraryStore();

  const [books, setBooks] = useState<GrimmoryBook[] | null>(null);
  const [knownIds, setKnownIds] = useState<Set<number>>(new Set());
  // grimmoryBookId -> local book hash, kept around (not just used inline in
  // the load effect) so the "streamed, not downloaded" check below and the
  // "Garder hors-ligne" upgrade action can look up the local row.
  const [hashByGrimmoryId, setHashByGrimmoryId] = useState<Map<number, string>>(new Map());
  const [pinningOffline, setPinningOffline] = useState<Set<number>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [downloadStates, setDownloadStates] = useState<Record<number, DownloadState>>({});
  const [isBulkDownloading, setIsBulkDownloading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  // "Masquer cet auteur" (22.08, Sid) — the only Grimmory client her other
  // household readers ever see, so the toggle lives here too, not just in
  // Grimmory's own web UI (which only Sid has access to).
  const [hiddenAuthorNames, setHiddenAuthorNames] = useState<Set<string>>(new Set());
  const [togglingAuthor, setTogglingAuthor] = useState<string | null>(null);
  const [showHiddenAuthors, setShowHiddenAuthors] = useState(false);

  const isConfigured = !!settings.grimmory.accessToken;
  const client = useMemo(
    () => (isConfigured ? new GrimmoryClient(settings.grimmory) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isConfigured],
  );

  // book_hash keyed by normalized "title|author", for the same fallback
  // match isOwned() uses — reused by the read-status merge below to
  // resolve a Grimmory row to a local book even when it was never
  // downloaded through this integration.
  const localHashByTitleAuthorKey = useMemo(() => buildLocalTitleAuthorIndex(library), [library]);

  useEffect(() => {
    if (!client || !appService) return;
    setIsLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const [fetchedBooks, mappedIds, hashByGrimmoryId, hiddenNames] = await Promise.all([
          client.listBooks(),
          getKnownGrimmoryBookIds(appService, settings.grimmory.serverUrl, library),
          getGrimmoryHashByBookId(appService, settings.grimmory.serverUrl),
          client.getHiddenAuthorNames().catch(() => []),
        ]);
        setBooks(fetchedBooks);
        setKnownIds(mappedIds);
        setHashByGrimmoryId(hashByGrimmoryId);
        setHiddenAuthorNames(new Set(hiddenNames.map((n) => n.toLowerCase())));

        // Read-status + metadata sync, best-effort: never blocks the browse
        // screen from rendering, and any single failure (offline mid-push, a
        // book deleted server-side, ...) is swallowed rather than surfaced —
        // this is a background reconciliation pass, not a user action.
        // Metadata sync (22.08, Sid): pulls Grimmory's current title/author
        // onto already-imported books — a big Grimmory metadata cleanup
        // (author unification, title cleanup) had no path to reach books
        // imported before it, since nothing ever revisited their metadata
        // after the one-time import. Automatic and one-way (Grimmory wins),
        // by her explicit choice.
        try {
          const { updates, pushBacks, newMappings } = computeGrimmorySync(
            fetchedBooks,
            library,
            hashByGrimmoryId,
            localHashByTitleAuthorKey,
            normalize,
          );
          for (const mapping of newMappings) {
            await upsertGrimmorySourceMapping(appService, {
              serverUrl: settings.grimmory.serverUrl,
              grimmoryBookId: mapping.grimmoryBookId,
              bookHash: mapping.bookHash,
            });
          }
          if (updates.length > 0) {
            await updateBooks(envConfig, updates);
          }
          const idsByStatus = new Map<GrimmoryReadStatus, number[]>();
          for (const { bookId, status } of pushBacks) {
            idsByStatus.set(status, [...(idsByStatus.get(status) ?? []), bookId]);
          }
          for (const [status, bookIds] of idsByStatus) {
            await client.updateReadStatus(bookIds, status);
          }
        } catch (e) {
          console.error('Grimmory read-status sync failed:', e);
        }
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setIsLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, appService]);

  const isOwned = (book: GrimmoryBook) => isGrimmoryBookOwned(book, knownIds, localHashByTitleAuthorKey);

  // "Owned" per isOwned() above also covers a streamed-only entry (it's a
  // real row in the library, just with no local file) — this narrows to
  // "owned, but only streamed, not actually downloaded", to decide whether
  // to offer "Garder hors-ligne" (22.08, Sid — "vraie option comme Meelo").
  const isStreamedOnly = (book: GrimmoryBook): boolean => {
    const hash = hashByGrimmoryId.get(book.id);
    if (!hash) return false;
    const localBook = library.find((b) => b.hash === hash && !b.deletedAt);
    return !!localBook && isGrimmoryStreamEntry(localBook, settings.grimmory.serverUrl);
  };

  // Upgrades a streamed-only entry to a real local download. The stream row
  // and the eventual downloaded row have different hashes (there's no local
  // file to derive a content hash from until now) — downloadOneGrimmoryBook
  // creates a *new* row via the normal content-hash path, so the old
  // stream-only row has to be explicitly tombstoned or it'd linger as a
  // dead duplicate; the source mapping already self-corrects to the new
  // hash (downloadOneGrimmoryBook upserts it).
  const keepOffline = async (book: GrimmoryBook) => {
    if (!appService || pinningOffline.has(book.id)) return;
    const oldHash = hashByGrimmoryId.get(book.id);
    const oldStreamBook = oldHash ? library.find((b) => b.hash === oldHash && !b.deletedAt) : undefined;
    setPinningOffline((prev) => new Set(prev).add(book.id));
    try {
      const importedBook = await downloadOneAgainst(book, library);
      if (!importedBook) return;
      let updatedLibrary = [...library, importedBook];
      if (oldStreamBook && oldStreamBook.hash !== importedBook.hash) {
        updatedLibrary = updatedLibrary.map((b) =>
          b.hash === oldStreamBook.hash ? { ...b, deletedAt: Date.now() } : b,
        );
      }
      setLibrary(updatedLibrary);
      await appService.saveLibraryBooks(updatedLibrary);
      setHashByGrimmoryId((prev) => new Map(prev).set(book.id, importedBook.hash));
    } finally {
      setPinningOffline((prev) => {
        const next = new Set(prev);
        next.delete(book.id);
        return next;
      });
    }
  };

  const isAuthorHidden = (book: GrimmoryBook) =>
    (book.metadata.authors ?? []).some((a) => hiddenAuthorNames.has(a.toLowerCase()));

  // 25.08, Sid — real crash found live: a handful of Grimmory books turned
  // out to be oversized image-heavy files (80-140MB) that reliably crashed
  // the Capacitor shell's file pipeline, with no way to stop them being
  // retried on every auto-import pass and every "Download All Missing"
  // click. Per-device (GrimmorySettings.ignoredBookIds, see its own
  // comment) — unlike hidden authors, this never calls Grimmory's API; it's
  // purely local, since "too big for this device" isn't a preference to
  // push to every other device on the account.
  const ignoredBookIds = useMemo(
    () => new Set(settings.grimmory.ignoredBookIds ?? []),
    [settings.grimmory.ignoredBookIds],
  );
  const isBookIgnored = (book: GrimmoryBook) => ignoredBookIds.has(book.id);
  const toggleBookIgnored = (book: GrimmoryBook) => {
    const next = new Set(ignoredBookIds);
    if (next.has(book.id)) next.delete(book.id);
    else next.add(book.id);
    const newSettings = {
      ...settings,
      grimmory: { ...settings.grimmory, ignoredBookIds: Array.from(next) },
    };
    setSettings(newSettings);
    void saveSettings(envConfig, newSettings);
  };

  // Targets the first credited author only — good enough for the common
  // single-author case, a co-authored book is a rare edge case here.
  const toggleAuthorHidden = async (book: GrimmoryBook) => {
    const authorName = book.metadata.authors?.[0];
    if (!client || !authorName || togglingAuthor) return;
    const key = authorName.toLowerCase();
    setTogglingAuthor(key);
    try {
      const authorId = await client.getAuthorIdByName(authorName);
      if (authorId == null) return;
      const nextHidden = !hiddenAuthorNames.has(key);
      await client.setAuthorHidden(authorId, nextHidden);
      setHiddenAuthorNames((prev) => {
        const next = new Set(prev);
        if (nextHidden) next.add(key);
        else next.delete(key);
        return next;
      });
    } catch (e) {
      console.error('Grimmory: failed to toggle author visibility', e);
    } finally {
      setTogglingAuthor(null);
    }
  };

  // Imports one book against a given library snapshot without touching
  // React/disk state — the caller decides when to persist. Split out of
  // `downloadOne` so the bulk loop below can persist in batches instead of
  // once per book (see its comment for why that matters).
  const downloadOneAgainst = async (
    book: GrimmoryBook,
    againstLibrary: typeof library,
  ): Promise<Book | null> => {
    if (!appService || !client || !book.primaryFile) return null;
    setDownloadStates((prev) => ({ ...prev, [book.id]: 'downloading' }));
    const importedBook = await downloadOneGrimmoryBook(
      appService,
      client,
      settings.grimmory.serverUrl,
      book,
      againstLibrary,
    );
    setDownloadStates((prev) => ({ ...prev, [book.id]: importedBook ? 'done' : 'error' }));
    if (importedBook) setKnownIds((prev) => new Set(prev).add(book.id));
    return importedBook;
  };

  const downloadOne = async (book: GrimmoryBook): Promise<boolean> => {
    if (!appService) return false;
    const importedBook = await downloadOneAgainst(book, library);
    if (!importedBook) return false;
    // A fresh array, not the same `library` reference — `importBook` never
    // mutates it, and the auto-sync effect (useLibraryFileSync) watches
    // `library` by reference, so re-setting the old array here silently
    // skipped both storing the new book and ever triggering a sync pass.
    const updatedLibrary = [...library, importedBook];
    setLibrary(updatedLibrary);
    await appService.saveLibraryBooks(updatedLibrary);
    return true;
  };

  // Hidden-author books stay out of the list (and out of "Download All
  // Missing") unless explicitly revealed — same masking Grimmory's own web
  // UI applies, but search/explicit book requests elsewhere are untouched.
  const visibleBooks = useMemo(
    () => (showHiddenAuthors ? (books ?? []) : (books ?? []).filter((b) => !isAuthorHidden(b))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [books, hiddenAuthorNames, showHiddenAuthors],
  );
  const hiddenCount = useMemo(
    () => (books ?? []).filter((b) => isAuthorHidden(b)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [books, hiddenAuthorNames],
  );
  const missingBooks = useMemo(
    () =>
      visibleBooks.filter(
        (b) => !isOwned(b) && downloadStates[b.id] !== 'done' && !ignoredBookIds.has(b.id),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleBooks, knownIds, localHashByTitleAuthorKey, downloadStates, ignoredBookIds],
  );

  // Batched, not "one saveLibraryBooks per book" (the previous behavior):
  // that meant re-serializing and rewriting the *entire* library to disk
  // for every single download, an O(n²) amount of work across a bulk run
  // that got worse the more books were already in the library. On a
  // memory-constrained device (Sid's family tablet, 21.08) a run of ~66
  // books crashed the tab outright before finishing. Saving every
  // `SAVE_BATCH_SIZE` books keeps disk/serialization work roughly constant
  // per book while still bounding how much progress a crash can lose.
  const SAVE_BATCH_SIZE = 10;

  const downloadAllMissing = async () => {
    if (!appService) return;
    // Shared lock (24.08, see libraryStore.ts) — useGrimmoryAutoImport runs
    // in the background from the moment the library page mounts, and used to
    // race against this exact loop: both held their own stale snapshot of
    // `library`, so a book could be downloaded twice and one run's save
    // could clobber the other's. Confirmed live: a 1090-book import
    // ballooned to 1777 rows, some books 4x.
    if (!acquireGrimmoryImportLock()) {
      eventDispatcher.dispatch('toast', {
        message: _('An import is already running, try again in a moment'),
        type: 'info',
      });
      return;
    }
    setIsBulkDownloading(true);
    const targets = missingBooks;
    setBulkProgress({ done: 0, total: targets.length });
    let pendingLibrary = library;
    let unsaved = 0;
    try {
      for (const book of targets) {
        const importedBook = await downloadOneAgainst(book, pendingLibrary);
        if (importedBook) {
          pendingLibrary = [...pendingLibrary, importedBook];
          // setLibraryFast, not setLibrary — same real perf bug as
          // useGrimmoryAutoImport (see its own comment): setLibrary's
          // refreshGroups() re-MD5-hashes the *entire* library on every
          // call, which used to run once per book here too.
          setLibraryFast(pendingLibrary);
          unsaved += 1;
          if (unsaved >= SAVE_BATCH_SIZE) {
            await appService.saveLibraryBooks(pendingLibrary);
            refreshGroups();
            unsaved = 0;
          }
        }
        setBulkProgress((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
      }
      if (unsaved > 0) {
        await appService.saveLibraryBooks(pendingLibrary);
      }
      setLibrary(pendingLibrary);
    } finally {
      setIsBulkDownloading(false);
      setBulkProgress(null);
      releaseGrimmoryImportLock();
    }
  };

  // Per-device opt-out (22.08, Sid) — some devices shouldn't hoard the whole
  // Grimmory library (1.5GB of real books ballooning to several GB per
  // device once every book auto-downloads everywhere). Deliberately not on
  // the settings sync whitelist, so this stays a per-device choice — see
  // GrimmorySettings.autoDownloadAll and useGrimmoryAutoImport.
  const autoDownloadAll = settings.grimmory.autoDownloadAll !== false;
  const toggleAutoDownloadAll = () => {
    const newSettings = {
      ...settings,
      grimmory: { ...settings.grimmory, autoDownloadAll: !autoDownloadAll },
    };
    setSettings(newSettings);
    void saveSettings(envConfig, newSettings);
  };

  if (!isConfigured) {
    return (
      <div className='flex flex-col items-center justify-center gap-3 px-6 py-16 text-center'>
        <p className='text-base-content/70 text-sm'>
          {_('Connect Nala Biblio from Settings → Integrations to browse and download your books.')}
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className='flex items-center justify-center py-16'>
        <span className='loading loading-spinner loading-md' />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className='flex flex-col items-center justify-center gap-3 px-6 py-16 text-center'>
        <p className='text-error text-sm'>{loadError}</p>
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-3 px-4 py-3'>
      <div className='flex items-center justify-between'>
        <p className='text-base-content/70 text-sm'>
          {_('{{missing}} of {{total}} not yet in your library', {
            missing: missingBooks.length,
            total: books?.length ?? 0,
          })}
        </p>
        <button
          type='button'
          disabled={isBulkDownloading || missingBooks.length === 0}
          onClick={downloadAllMissing}
          className={clsx(
            'btn btn-primary btn-sm h-9 min-h-9 rounded-lg border-0 px-4 text-sm',
            (isBulkDownloading || missingBooks.length === 0) && 'opacity-60',
          )}
        >
          {isBulkDownloading
            ? _('Downloading {{done}}/{{total}}...', {
                done: bulkProgress?.done ?? 0,
                total: bulkProgress?.total ?? 0,
              })
            : _('Download All Missing')}
        </button>
      </div>

      <label className='text-base-content/70 flex items-center gap-2 text-xs'>
        <input
          type='checkbox'
          className='checkbox checkbox-xs'
          checked={autoDownloadAll}
          onChange={toggleAutoDownloadAll}
        />
        {_(
          "Auto-download every new Nala Biblio book on this device (turn off to stream instead — books read directly from Nala Biblio, use 'Keep offline' per book for the ones you want without a connection)",
        )}
      </label>

      {hiddenCount > 0 && (
        <button
          type='button'
          onClick={() => setShowHiddenAuthors((v) => !v)}
          className='text-base-content/60 hover:text-base-content flex items-center gap-1 self-start text-xs'
        >
          {showHiddenAuthors ? <MdVisibilityOff size={14} /> : <MdVisibility size={14} />}
          {showHiddenAuthors
            ? _('Hide hidden-author books again')
            : _('{{count}} book(s) from hidden authors — show', { count: hiddenCount })}
        </button>
      )}

      {/* Sid's ask (25.08): failed downloads and still-to-do books were
          scattered anywhere in a ~1090-book list, no way to spot a failure
          without scrolling through everything. Stable sort — failed first
          (needs attention), then not-yet-attempted, then already-owned last
          — keeps each group's own relative order untouched. */}
      <div className='divide-base-200 divide-y'>
        {[...visibleBooks]
          .sort((a, b) => {
            const priority = (book: typeof a) => {
              const owned = isOwned(book) || downloadStates[book.id] === 'done';
              if (downloadStates[book.id] === 'error') return 0;
              if (!owned && !isBookIgnored(book)) return 1;
              if (owned) return 2;
              return 3; // ignored — out of the way, but still reachable to un-ignore
            };
            return priority(a) - priority(b);
          })
          .map((book) => {
          const owned = isOwned(book) || downloadStates[book.id] === 'done';
          const state = downloadStates[book.id] ?? 'idle';
          const authorName = book.metadata.authors?.[0];
          const authorHidden = isAuthorHidden(book);
          return (
            <div key={book.id} className='flex items-center gap-3 py-2.5'>
              {authorName && (
                <button
                  type='button'
                  disabled={togglingAuthor === authorName.toLowerCase()}
                  onClick={() => toggleAuthorHidden(book)}
                  title={
                    authorHidden
                      ? _('Show this author again')
                      : _('Hide this author (their books drop out of this list, but stay findable by search)')
                  }
                  className='text-base-content/40 hover:text-base-content shrink-0'
                >
                  {authorHidden ? <MdVisibilityOff size={16} /> : <MdVisibility size={16} />}
                </button>
              )}
              <div className='min-w-0 flex-1'>
                <p className='line-clamp-1 text-sm font-medium'>{book.metadata.title}</p>
                <p className='text-base-content/60 line-clamp-1 text-xs'>
                  {book.metadata.authors?.join(', ') || _('Unknown')}
                </p>
              </div>
              {owned && isStreamedOnly(book) ? (
                <button
                  type='button'
                  disabled={pinningOffline.has(book.id)}
                  onClick={() => keepOffline(book)}
                  title={_(
                    'This book streams from Nala Biblio — download a full copy to read it without a connection',
                  )}
                  className='btn btn-sm h-8 min-h-8 rounded-md border-0 px-3 text-xs btn-outline'
                >
                  {pinningOffline.has(book.id) ? _('Downloading...') : _('Keep offline')}
                </button>
              ) : owned ? (
                <span className='text-success flex shrink-0 items-center gap-1 text-xs font-medium'>
                  <MdCheckCircle size={16} />
                  {_('Owned')}
                </span>
              ) : isBookIgnored(book) ? (
                <button
                  type='button'
                  onClick={() => toggleBookIgnored(book)}
                  title={_('Stop ignoring this book — it will be offered for download again')}
                  className='text-base-content/60 flex shrink-0 items-center gap-1 text-xs font-medium'
                >
                  <MdReplay size={16} />
                  {_('Ignored')}
                </button>
              ) : (
                <>
                  <button
                    type='button'
                    disabled={state === 'downloading' || isBulkDownloading}
                    onClick={() => downloadOne(book)}
                    className={clsx(
                      'btn btn-sm h-8 min-h-8 rounded-md border-0 px-3 text-xs',
                      state === 'error' ? 'btn-error' : 'btn-outline',
                    )}
                  >
                    {state === 'downloading'
                      ? _('Downloading...')
                      : state === 'error'
                        ? _('Retry')
                        : _('Download')}
                  </button>
                  <button
                    type='button'
                    disabled={state === 'downloading' || isBulkDownloading}
                    onClick={() => toggleBookIgnored(book)}
                    title={_(
                      'Ignore this book on this device — stop retrying it on every import (e.g. a file too large/broken to handle)',
                    )}
                    className='text-base-content/40 hover:text-base-content shrink-0'
                  >
                    <MdBlock size={16} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default GrimmoryLibrary;
