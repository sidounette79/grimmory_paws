export interface WatchedAuthorSummary {
  id: number;
  authorId: number;
  provider: string;
  autoGrab: boolean;
  missingCount?: number;
  missingCountCheckedAt?: string;
}

export type CatalogProvider = 'hardcover' | 'google' | 'goodreads' | 'openlibrary' | 'bnf' | 'grimmory';

export interface CatalogBook {
  externalBookId: string;
  title: string;
  releaseDate?: string;
  owned: boolean;
  bookId?: number;
  languages: string[];
  imageUrl?: string;
  externalUrl?: string;
  provider: CatalogProvider;
  wanted: boolean;
}

export interface DismissRequest {
  externalBookId: string;
  title: string;
  releaseDate?: string;
}

export interface GrabRequest {
  externalBookId: string;
  title: string;
}

export type GrabStatus = 'QUEUED' | 'NO_MATCH';

// Mirrors backend's ProwlarrSearchResult — passed back verbatim to
// /grab-candidate so the server doesn't need to re-search Prowlarr.
export interface ProwlarrCandidate {
  guid: string;
  indexerId: number;
  indexer: string;
  title: string;
  size?: number;
  publishDate?: string;
  downloadUrl?: string;
  infoUrl?: string;
  seeders?: number;
  leechers?: number;
}

export interface GrabResult {
  status: GrabStatus;
  matchedTitle?: string;
  matchedIndexer?: string;
  // Only populated on NO_MATCH (28.08, Sid) — small window of near-matches
  // to pick from manually instead of the strict auto-match's dead end.
  candidates?: ProwlarrCandidate[];
}

export interface GrabCandidateRequest {
  externalBookId: string;
  title: string;
  candidate: ProwlarrCandidate;
}

export interface WantRequest {
  externalBookId: string;
  title: string;
  releaseDate?: string;
  wanted: boolean;
}

export interface WantedBook {
  watchedAuthorId: number;
  authorName: string;
  externalBookId: string;
  title: string;
  releaseDate?: string;
}
