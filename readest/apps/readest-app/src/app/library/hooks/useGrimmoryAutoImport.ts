import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { AppService } from '@/types/system';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useWindowActiveChanged } from '@/app/reader/hooks/useWindowActiveChanged';
import { useTranslation } from '@/hooks/useTranslation';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { GrimmoryClient, GrimmoryReadStatus } from '@/services/grimmory/GrimmoryClient';
import { useLibraryStore } from '@/store/libraryStore';
import {
	getKnownGrimmoryBookIds,
	getGrimmoryHashByBookId,
	upsertGrimmorySourceMapping,
} from '@/services/grimmory/sourceMap';
import { computeGrimmorySync } from '@/services/grimmory/sync';
import {
	buildGrimmoryStreamBook,
	computeGrimmoryStreamTokenRefresh,
} from '@/services/grimmory/streamRegister';
import {
  normalizeGrimmoryTitle as normalize,
  buildLocalTitleAuthorIndex,
  isGrimmoryBookOwned,
  downloadOneGrimmoryBook,
} from '@/services/grimmory/autoImport';

/** Same quiet window as useAutoImportFolders, for the analogous mount + focus triggers. */
const AUTO_IMPORT_DEBOUNCE_MS = 800;

export interface UseGrimmoryAutoImportOptions {
  /** Master gate — compose from library-loaded + Grimmory configured checks. */
  enabled: boolean;
  appService: AppService | null;
  settings: SystemSettings;
  library: Book[];
  setLibrary: (books: Book[]) => void;
}

/**
 * Pulls any Grimmory book not yet in the local library — on mount and
 * whenever the app regains focus/visibility, no manual "Download All
 * Missing" click required. Grimmory-integration counterpart of
 * useAutoImportFolders. Silent when there's nothing new; a single toast
 * summarizes a batch when it downloads at least one book, since this runs
 * unattended and Sid otherwise has no way to notice it happened.
 */
export const useGrimmoryAutoImport = ({
  enabled,
  appService,
  settings,
  library,
  setLibrary,
}: UseGrimmoryAutoImportOptions) => {
  const _ = useTranslation();
  const runningRef = useRef(false);
  // Read the latest values at fire time, same rationale as useAutoImportFolders:
  // a settings/library change between schedule and fire shouldn't use stale data.
  const stateRef = useRef({ enabled, appService, settings, library, setLibrary, _ });
  useEffect(() => {
    stateRef.current = { enabled, appService, settings, library, setLibrary, _ };
  });

  const run = useCallback(async () => {
    const { enabled, appService, settings, library, setLibrary, _ } = stateRef.current;
    if (!enabled || runningRef.current || !appService) return;
    if (!settings.grimmory.accessToken) return;
    // Shared lock (see libraryStore.ts) — also guards against GrimmoryLibrary's
    // "Download All Missing" button running at the same time, not just a
    // second call to this same hook.
    if (!useLibraryStore.getState().acquireGrimmoryImportLock()) return;
    runningRef.current = true;
    try {
      const client = new GrimmoryClient(settings.grimmory);
      const serverUrl = settings.grimmory.serverUrl;
      const [books, knownIds, hiddenAuthorNames, hashByGrimmoryId] = await Promise.all([
        client.listBooks(),
        getKnownGrimmoryBookIds(appService, serverUrl, library),
        // Best-effort: a fetch failure here shouldn't block auto-import, it
        // just means nothing gets filtered out this pass.
        client.getHiddenAuthorNames().catch(() => []),
        getGrimmoryHashByBookId(appService, serverUrl),
      ]);
      const hiddenAuthorSet = new Set(hiddenAuthorNames.map((name) => name.toLowerCase()));
      // 25.08, Sid — same crash class as the "Download All Missing" screen
      // (see GrimmoryLibrary.tsx's own comment): a book too large/broken for
      // this device must stay skipped here too, or the background pass just
      // re-triggers the same crash the manual ignore was meant to stop.
      const ignoredBookIds = new Set(settings.grimmory.ignoredBookIds ?? []);
      const localIndex = buildLocalTitleAuthorIndex(library);
      const missing = books
        .filter((b) => !isGrimmoryBookOwned(b, knownIds, localIndex))
        // Hidden in Grimmory (22.08, Sid) — stop pulling these in passively;
        // her explicit book-request search (BookRequestSearch.tsx) is a
        // separate flow and still finds them regardless.
        .filter(
          (b) => !(b.metadata.authors ?? []).some((author) => hiddenAuthorSet.has(author.toLowerCase())),
        )
        .filter((b) => !ignoredBookIds.has(b.id));

      // Per-device choice (22.08, Sid — "vraie option comme Meelo"):
      // - true (default): full download+import, unchanged since before.
      // - false: register a lightweight streaming entry instead (reads
      //   directly from Grimmory via HTTP Range on open, see
      //   streamRegister.ts) — the book shows up and is readable right
      //   away without a full local copy. "Garder hors-ligne" in
      //   GrimmoryLibrary.tsx upgrades a specific one to a real download.
      // Streaming "débranché" temporairement (24.08, demande explicite de Sid,
      // diagnostic) — force le vrai téléchargement systématiquement, pour lever
      // toute ambiguïté sur l'origine des livres pendant qu'elle repart d'une
      // bibliothèque purgée à zéro. Remettre `settings.grimmory.autoDownloadAll
      // !== false` pour réactiver le choix streaming/téléchargement.
      const autoDownloadAll = true;

      // 25.08 — same diagnostic gap as the per-book error toast in
      // autoImport.ts: without this, there's no way to tell "the loop hasn't
      // started", "it started but thinks 0 books are missing" (would point
      // right back at the owned-book dedup check, not the download itself),
      // and "it's working through a real backlog" apart from one another.
      if (missing.length > 0) {
        eventDispatcher.dispatch('toast', {
          message: `Nala Biblio: starting import of ${missing.length} missing book(s)...`,
          type: 'info',
        });
      }

      let currentLibrary = library;
      let downloaded = 0;
      let streamed = 0;
      if (autoDownloadAll) {
        // 25.08, Sid — reverted back to 1 (sequential). Tried 3 for the
        // "beaucoup trop long" complaint, but the Capacitor shell's
        // downloadFile() (see libs/storage.ts) takes the memory-heavy web
        // path per book — full chunk array -> Blob -> arrayBuffer() before
        // it's ever written to disk, already documented as memory-heavy for
        // a SINGLE book. Running 3 at once triples that peak heap use, and
        // the app started closing itself constantly right after this went
        // live (Android's own crash history confirmed 10+ crashes that
        // week) — consistent with an OOM-kill, not a code exception. Back to
        // 1 in flight; the real speed fix is the refreshGroups() throttle
        // below, which is unrelated to memory and stays.
        const DOWNLOAD_CONCURRENCY = 1;
        let unsaved = 0;
        for (let i = 0; i < missing.length; i += DOWNLOAD_CONCURRENCY) {
          const batch = missing.slice(i, i + DOWNLOAD_CONCURRENCY);
          const results = await Promise.all(
            batch.map((book) =>
              downloadOneGrimmoryBook(appService, client, serverUrl, book, currentLibrary),
            ),
          );
          for (const importedBook of results) {
            if (!importedBook) continue;
            currentLibrary = [...currentLibrary, importedBook];
            downloaded += 1;
            unsaved += 1;
          }
          // setLibraryFast, not setLibrary — see its own comment in
          // libraryStore.ts. Real perf bug found live (25.08, Sid: "beaucoup
          // trop long", ~5min for a plain file copy of the same library vs.
          // hours here): setLibrary's refreshGroups() re-MD5-hashes the
          // *entire* library on every call, and this loop used to call it
          // every batch — quadratic-ish total cost as the library grew
          // across the run. refreshGroups() itself still runs, just only
          // every SAVE_BATCH_SIZE batch (alongside the disk save) and once
          // more at the very end, not on every single one.
          useLibraryStore.getState().setLibraryFast(currentLibrary);
          if (unsaved >= 10) {
            await appService.saveLibraryBooks(currentLibrary);
            useLibraryStore.getState().refreshGroups();
            unsaved = 0;
          }
        }
        // No extra refreshGroups() here — the final setLibrary() call below
        // (after the metadata-sync pass) already does one full pass once the
        // whole run is done, covering the normal case. The batch-interval
        // one above (every SAVE_BATCH_SIZE) is what keeps `groups` from
        // going too stale for too long during a big run.
      } else if (missing.length > 0) {
        const accessToken = await client.getFreshAccessToken();
        for (const book of missing) {
          const streamBook = buildGrimmoryStreamBook(book, serverUrl, accessToken);
          if (!streamBook) continue;
          currentLibrary = [...currentLibrary, streamBook];
          await upsertGrimmorySourceMapping(appService, {
            serverUrl,
            grimmoryBookId: book.id,
            bookHash: streamBook.hash,
          });
          streamed += 1;
        }
      }

      // Metadata + read-status sync (22.08, Sid): pulls Grimmory's current
      // title/author onto already-imported books, silently — a big Grimmory
      // cleanup (author unification, title cleanup) had no path to reach
      // books imported before it, since nothing ever revisited their
      // metadata afterward. Also pulls read status ("en cours"/"déjà lu")
      // the same way GrimmoryLibrary.tsx already did manually — previously
      // only ran when Sid opened that screen herself, so a fresh device
      // (streaming mode registering books here, never through that screen)
      // never picked it up until she happened to open it. Runs every pass,
      // not just when something new downloaded; no toast (unlike
      // downloads) — this is invisible housekeeping.
      // Own try/catch (22.08, found during a live cover-not-loading
      // investigation): this used to share the outer try/catch with the
      // token refresh below. A single failed updateReadStatus call (or any
      // other throw in here) silently killed the token refresh too, on
      // every pass, forever — which is exactly how a stream-registered
      // book's embedded token goes stale and its cover stops loading even
      // though the refresh logic itself is correct. Each phase must be able
      // to fail independently.
      let syncUpdatesCount = 0;
      try {
        const { updates: syncUpdates, pushBacks, newMappings } = computeGrimmorySync(
          books,
          currentLibrary,
          hashByGrimmoryId,
          localIndex,
          normalize,
        );
        for (const mapping of newMappings) {
          await upsertGrimmorySourceMapping(appService, {
            serverUrl,
            grimmoryBookId: mapping.grimmoryBookId,
            bookHash: mapping.bookHash,
          });
        }
        if (syncUpdates.length > 0) {
          const updatesByHash = new Map(syncUpdates.map((b) => [b.hash, b]));
          currentLibrary = currentLibrary.map((b) => updatesByHash.get(b.hash) ?? b);
        }
        if (pushBacks.length > 0) {
          const idsByStatus = new Map<GrimmoryReadStatus, number[]>();
          for (const { bookId, status } of pushBacks) {
            idsByStatus.set(status, [...(idsByStatus.get(status) ?? []), bookId]);
          }
          for (const [status, bookIds] of idsByStatus) {
            await client.updateReadStatus(bookIds, status);
          }
        }
        syncUpdatesCount = syncUpdates.length;
      } catch (e) {
        console.error('Grimmory auto-import: metadata/read-status sync failed', e);
      }

      // Refresh the embedded token on already-stream-registered books — the
      // JWT expires (24h) and this device's own token rotates over a long
      // session; a stale one would fail to fetch not-yet-cached pages
      // mid-read, or a cover from ever loading again. Cheap and silent, same
      // reasoning as metadata sync above. Own try/catch, see note above.
      if (!autoDownloadAll) {
        try {
          const freshAccessToken = await client.getFreshAccessToken();
          const tokenUpdates = computeGrimmoryStreamTokenRefresh(
            currentLibrary,
            hashByGrimmoryId,
            serverUrl,
            freshAccessToken,
          );
          if (tokenUpdates.length > 0) {
            const updatesByHash = new Map(tokenUpdates.map((b) => [b.hash, b]));
            currentLibrary = currentLibrary.map((b) => updatesByHash.get(b.hash) ?? b);
          }
        } catch (e) {
          console.error('Grimmory auto-import: stream token refresh failed', e);
        }
      }

      if (downloaded > 0 || streamed > 0 || syncUpdatesCount > 0) {
        setLibrary(currentLibrary);
        await appService.saveLibraryBooks(currentLibrary);
        if (downloaded > 0) {
          eventDispatcher.dispatch('toast', {
            message: _('{{count}} new book(s) imported from Nala Biblio', { count: downloaded }),
            type: 'info',
          });
        } else if (streamed > 0) {
          eventDispatcher.dispatch('toast', {
            message: _('{{count}} new book(s) from Nala Biblio, ready to stream', { count: streamed }),
            type: 'info',
          });
        }
      }
    } catch (e) {
      console.error('Grimmory auto-import: pull failed', e);
    } finally {
      runningRef.current = false;
      useLibraryStore.getState().releaseGrimmoryImportLock();
    }
  }, []);

  const debouncedRun = useMemo(() => debounce(() => void run(), AUTO_IMPORT_DEBOUNCE_MS), [run]);

  useEffect(() => {
    if (enabled) debouncedRun();
    return () => debouncedRun.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, debouncedRun]);

  useWindowActiveChanged((isActive) => {
    if (isActive) debouncedRun();
  });
};
