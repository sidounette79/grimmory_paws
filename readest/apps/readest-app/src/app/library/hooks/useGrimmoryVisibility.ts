import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import type { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { GrimmoryClient } from '@/services/grimmory/GrimmoryClient';
import { getGrimmoryHashByBookId, getGrimmoryIdForHash } from '@/services/grimmory/sourceMap';
import { normalizeGrimmoryTitle } from '@/services/grimmory/autoImport';

export interface UseGrimmoryVisibilityResult {
  /** Lowercased author names hidden by the current Grimmory user. */
  hiddenAuthorNames: Set<string>;
  /** Local book hashes explicitly revealed despite their author being hidden. */
  revealedBookHashes: Set<string>;
  /** True for a book whose author is hidden and not individually revealed — the
   *  main library's own "should this book stay out of normal browsing" check
   *  (22.08, Sid: masquer un auteur depuis la page Auteurs). */
  isBookHiddenForBrowsing: (book: Book) => boolean;
  authorNameIsHidden: (authorName: string) => boolean;
  toggleAuthorHidden: (authorName: string, hidden: boolean) => Promise<void>;
  toggleBookRevealed: (book: Book, revealed: boolean) => Promise<void>;
}

/**
 * Hidden-author state for the MAIN library (Livres et documents / Auteurs) —
 * distinct from GrimmoryLibrary.tsx's own copy of the same idea, which only
 * ever affects its own catalog/download screen. Reuses the same server-side
 * state (Grimmory's `user_hidden_author` + `user_visible_book_override`
 * tables), just consulted here too so an author hidden by Sid's mother
 * actually disappears from her everyday browsing, not only from the
 * dedicated Grimmory import dialog.
 */
export const useGrimmoryVisibility = (
  enabled: boolean,
  appService: AppService | null,
  settings: SystemSettings,
): UseGrimmoryVisibilityResult => {
  const { envConfig } = useEnv();
  const { setSettings, saveSettings } = useSettingsStore();
  const localHidden = useMemo(
    () => new Set((settings.localHiddenAuthors ?? []).map((n) => normalizeGrimmoryTitle(n))),
    [settings.localHiddenAuthors],
  );
  const [hiddenAuthorNames, setHiddenAuthorNames] = useState<Set<string>>(new Set());
  const [revealedBookHashes, setRevealedBookHashes] = useState<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    // `settings.grimmory` can be genuinely undefined at runtime (a settings
    // shape predating this integration, or not yet migrated) even though the
    // type claims otherwise — never dereference it unguarded, the same
    // mistake must not repeat the "Oops" crash class already fixed elsewhere
    // tonight for the OPFS lock.
    if (!enabled || !appService || !settings.grimmory?.accessToken) {
      setHiddenAuthorNames(new Set());
      setRevealedBookHashes(new Set());
      return;
    }
    const client = new GrimmoryClient(settings.grimmory);
    const serverUrl = settings.grimmory.serverUrl;
    const [names, revealedIds, hashByGrimmoryId] = await Promise.all([
      client.getHiddenAuthorNames().catch(() => [] as string[]),
      client.getRevealedBookIds().catch(() => [] as number[]),
      getGrimmoryHashByBookId(appService, serverUrl).catch(() => new Map<number, string>()),
    ]);
    setHiddenAuthorNames(new Set(names.map((n) => normalizeGrimmoryTitle(n))));
    setRevealedBookHashes(
      new Set(
        revealedIds
          .map((id) => hashByGrimmoryId.get(id))
          .filter((hash): hash is string => !!hash),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, appService, settings.grimmory]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const authorNameIsHidden = useCallback(
    (authorName: string) => {
      const key = normalizeGrimmoryTitle(authorName);
      return hiddenAuthorNames.has(key) || localHidden.has(key);
    },
    [hiddenAuthorNames, localHidden],
  );

  const isBookHiddenForBrowsing = useCallback(
    (book: Book) =>
      authorNameIsHidden(book.author || '') && !revealedBookHashes.has(book.hash),
    [authorNameIsHidden, revealedBookHashes],
  );

  const toggleAuthorHidden = useCallback(
    async (authorName: string, hidden: boolean) => {
      if (!settings.grimmory?.accessToken) {
        const key = normalizeGrimmoryTitle(authorName);
        const next = new Set(localHidden);
        if (hidden) next.add(key);
        else next.delete(key);
        const newSettings = { ...settings, localHiddenAuthors: Array.from(next) };
        setSettings(newSettings);
        await saveSettings(envConfig, newSettings);
        return;
      }
      const client = new GrimmoryClient(settings.grimmory);
      const authorId = await client.getAuthorIdByName(authorName);
      if (authorId == null) return;
      await client.setAuthorHidden(authorId, hidden);
      await refresh();
    },
    [settings, localHidden, setSettings, saveSettings, envConfig, refresh],
  );

  const toggleBookRevealed = useCallback(
    async (book: Book, revealed: boolean) => {
      if (!appService || !settings.grimmory?.accessToken) return;
      const grimmoryId = await getGrimmoryIdForHash(
        appService,
        settings.grimmory.serverUrl,
        book.hash,
      );
      if (grimmoryId == null) return;
      const client = new GrimmoryClient(settings.grimmory);
      await client.setBookRevealed(grimmoryId, revealed);
      await refresh();
    },
    [appService, settings.grimmory, refresh],
  );

  return useMemo(
    () => ({
      hiddenAuthorNames,
      revealedBookHashes,
      isBookHiddenForBrowsing,
      authorNameIsHidden,
      toggleAuthorHidden,
      toggleBookRevealed,
    }),
    [
      hiddenAuthorNames,
      revealedBookHashes,
      isBookHiddenForBrowsing,
      authorNameIsHidden,
      toggleAuthorHidden,
      toggleBookRevealed,
    ],
  );
};
