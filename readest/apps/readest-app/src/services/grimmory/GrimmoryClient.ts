import { GrimmorySettings } from '@/types/settings';

export interface GrimmoryBookFile {
  id: number;
  bookType: string;
  extension: string;
  fileName: string;
  fileSizeKb: number;
}

// Mirrors org.booklore.model.enums.ReadStatus (confirmed 2026-08-06 by
// decompiling the live app.jar) — richer than Readest's 4-value ReadingStatus,
// see services/grimmory/readStatus.ts for the mapping down.
export type GrimmoryReadStatus =
  | 'UNSET'
  | 'UNREAD'
  | 'READING'
  | 'PARTIALLY_READ'
  | 'PAUSED'
  | 'READ'
  | 'RE_READING'
  | 'ABANDONED'
  | 'WONT_READ';

export interface GrimmoryBook {
  id: number;
  metadata: {
    title: string;
    // Grimmory omits this entirely (not `[]`) for books with no author
    // metadata assigned — confirmed live (2026-08-05 crash: `.authors[0]`
    // threw "reading '0'" on undefined). Always guard, never index directly.
    authors?: string[];
    language: string | null;
    publishedDate: string | null;
  };
  primaryFile: GrimmoryBookFile | null;
  readStatus: GrimmoryReadStatus | null;
  // ISO timestamp, only meaningful when readStatus is 'READ' — the one
  // status transition the REST API exposes a per-field timestamp for (no
  // equivalent for when READING/PAUSED/etc. was last set), used as the LWW
  // anchor in readStatusSync.ts.
  dateFinished: string | null;
}

export interface GrimmoryBookSearchResult {
  provider: 'hardcover' | 'google' | 'goodreads' | 'openlibrary';
  externalId: string;
  title: string;
  authorName: string | null;
  releaseDate: string | null;
  imageUrl: string | null;
  externalUrl: string | null;
  ownedInGrimmory: boolean;
}

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expires: number;
}

export interface GrimmoryTokens {
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: number;
}

/**
 * Native Grimmory (BookLore fork) REST client — browsing + downloading only,
 * deliberately no reading-progress sync (Sid already uses KOReader for
 * that). Every endpoint used here (`/api/v1/auth/login`, `/api/v1/books`,
 * `/api/v1/books/{id}/download`) was verified live to send
 * Access-Control-Allow-Origin for an arbitrary Origin, so this talks to
 * Grimmory directly from the browser — no server-side proxy needed, unlike
 * KOSyncClient.
 */
export class GrimmoryClient {
  private config: GrimmorySettings;

  constructor(config: GrimmorySettings) {
    this.config = { ...config, serverUrl: config.serverUrl.replace(/\/$/, '') };
  }

  async login(): Promise<
    { success: true; tokens: GrimmoryTokens } | { success: false; message: string }
  > {
    try {
      const response = await fetch(`${this.config.serverUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: this.config.username,
          password: this.config.password,
        }),
      });
      if (!response.ok) {
        return { success: false, message: `Login failed (HTTP ${response.status})` };
      }
      const data: LoginResponse = await response.json();
      const tokens: GrimmoryTokens = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        tokenExpiresAt: Date.now() + data.expires * 1000,
      };
      this.config.accessToken = tokens.accessToken;
      this.config.refreshToken = tokens.refreshToken;
      this.config.tokenExpiresAt = tokens.tokenExpiresAt;
      return { success: true, tokens };
    } catch (e) {
      return { success: false, message: e instanceof Error ? e.message : 'Connection error.' };
    }
  }

  /** Re-logs in with username/password when the cached access token is missing or stale. */
  private async ensureValidToken(): Promise<void> {
    const freshEnough =
      this.config.accessToken &&
      this.config.tokenExpiresAt &&
      this.config.tokenExpiresAt > Date.now() + 30_000;
    if (freshEnough) return;
    const result = await this.login();
    if (!result.success) throw new Error(result.message);
  }

  /**
   * The current, guaranteed-valid access token — for callers building a
   * `?token=`-authenticated URL themselves (streamed book/cover URLs, 22.08)
   * rather than issuing a request through this client. `this.config` is a
   * private copy taken at construction time and refreshed tokens are never
   * written back to the caller's own settings object, so always go through
   * this (or another client method) rather than reading
   * `settings.grimmory.accessToken` directly — that copy can be stale.
   */
  async getFreshAccessToken(): Promise<string> {
    await this.ensureValidToken();
    return this.config.accessToken!;
  }

  async listBooks(): Promise<GrimmoryBook[]> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/books`, {
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Failed to list Grimmory books (HTTP ${response.status})`);
    }
    return response.json();
  }

  /**
   * Lowercased names of authors the current Grimmory user has hidden
   * (22.08) — scoped server-side to the authenticated user, same as
   * updateReadStatus below. Used to keep passive auto-import from silently
   * pulling in books whose author was hidden in Grimmory; Readest's own
   * explicit book-request search deliberately doesn't consult this.
   */
  async getHiddenAuthorNames(): Promise<string[]> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/authors/hidden`, {
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Failed to list Grimmory hidden authors (HTTP ${response.status})`);
    }
    return response.json();
  }

  /**
   * The users who only ever touch Readest (never Grimmory's own web UI,
   * 22.08 — Sid confirmed only she has Grimmory access) still need a way to
   * hide an author for themselves. Readest only has author *names* (from
   * GrimmoryBook.metadata.authors), not ids, so resolve by name first — the
   * same GET /api/v1/authors/by-name Grimmory's own frontend already uses.
   * Returns null if no author matches (nothing to hide/unhide).
   */
  async getAuthorIdByName(name: string): Promise<number | null> {
    await this.ensureValidToken();
    const response = await fetch(
      `${this.config.serverUrl}/api/v1/authors/by-name?name=${encodeURIComponent(name)}`,
      { headers: { Authorization: `Bearer ${this.config.accessToken}` } },
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`Failed to look up Grimmory author "${name}" (HTTP ${response.status})`);
    }
    const details = (await response.json()) as { id: number };
    return details.id;
  }

  async setAuthorHidden(authorId: number, hidden: boolean): Promise<void> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/authors/${authorId}/hide`, {
      method: hidden ? 'POST' : 'DELETE',
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Failed to ${hidden ? 'hide' : 'unhide'} Grimmory author ${authorId} (HTTP ${response.status})`);
    }
  }

  /**
   * Per-book exception on top of a hidden author (22.08, Sid: "si ma mère
   * aime pas Stephen King ... mais elle veut quand même lire Cujo") — a book
   * found via search (unaffected by the author hide either way) can be
   * revealed on its own without un-hiding the whole author. A no-op
   * server-side if the author isn't actually hidden.
   */
  async setBookRevealed(bookId: number, revealed: boolean): Promise<void> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/books/${bookId}/reveal`, {
      method: revealed ? 'POST' : 'DELETE',
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(
        `Failed to ${revealed ? 'reveal' : 'un-reveal'} Grimmory book ${bookId} (HTTP ${response.status})`,
      );
    }
  }

  /** IDs of books the current user has revealed despite a hidden author — same scoping as getHiddenAuthorNames. */
  async getRevealedBookIds(): Promise<number[]> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/books/revealed`, {
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Failed to list Grimmory revealed books (HTTP ${response.status})`);
    }
    return response.json();
  }

  /**
   * Batch read-status update — POST /api/v1/books/status, confirmed live
   * against the running app.jar (2026-08-06). Status is scoped server-side
   * to the authenticated user (ReadingProgressService resolves userId off
   * the bearer token), so distinct Grimmory accounts never see each other's
   * status even when browsing the same shared book catalog.
   */
  async updateReadStatus(bookIds: number[], status: GrimmoryReadStatus): Promise<void> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/books/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.accessToken}`,
      },
      body: JSON.stringify({ bookIds, status }),
    });
    if (!response.ok) {
      throw new Error(`Failed to update Grimmory read status (HTTP ${response.status})`);
    }
  }

  /** Resolves a download URL + the auth header needed to fetch it. */
  async getDownload(bookId: number): Promise<{ url: string; headers: Record<string, string> }> {
    await this.ensureValidToken();
    return {
      url: `${this.config.serverUrl}/api/v1/books/${bookId}/download`,
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    };
  }

  /**
   * Multi-provider search (Hardcover/Google Books/Goodreads/Open Library,
   * merged server-side) — powers the "Rechercher un livre" search bar entry
   * point. Sid's rule (18.08): books only ever enter the library through
   * Grimmory, never injected into Readest directly — "Ajouter" below just
   * tells Grimmory to grab the file via Prowlarr; Readest picks it up the
   * normal way (listBooks/download) once it lands in Grimmory's library.
   */
  async searchBooksByTitle(title: string): Promise<GrimmoryBookSearchResult[]> {
    await this.ensureValidToken();
    const url = new URL(`${this.config.serverUrl}/api/v1/book-search/by-title`);
    url.searchParams.set('title', title);
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Grimmory title search failed (HTTP ${response.status})`);
    }
    return response.json();
  }

  async searchBooksByAuthor(name: string): Promise<GrimmoryBookSearchResult[]> {
    await this.ensureValidToken();
    const url = new URL(`${this.config.serverUrl}/api/v1/book-search/by-author`);
    url.searchParams.set('name', name);
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
    });
    if (!response.ok) {
      throw new Error(`Grimmory author search failed (HTTP ${response.status})`);
    }
    return response.json();
  }

  /** "Ajouter" — searches Prowlarr for this exact book and grabs it. */
  async grabSearchResult(
    title: string,
    authorName: string | null,
  ): Promise<{
    queued: boolean;
    matchedTitle: string | null;
    matchedIndexer: string | null;
    addedToWanted: boolean;
  }> {
    await this.ensureValidToken();
    const response = await fetch(`${this.config.serverUrl}/api/v1/book-search/grab`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.accessToken}`,
      },
      body: JSON.stringify({ title, authorName }),
    });
    if (!response.ok) {
      throw new Error(`Grimmory grab failed (HTTP ${response.status})`);
    }
    return response.json();
  }

  getTokens(): GrimmoryTokens | null {
    if (!this.config.accessToken || !this.config.refreshToken || !this.config.tokenExpiresAt) {
      return null;
    }
    return {
      accessToken: this.config.accessToken,
      refreshToken: this.config.refreshToken,
      tokenExpiresAt: this.config.tokenExpiresAt,
    };
  }
}
