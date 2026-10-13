import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_CONFIG } from '../../../core/config/api-config';

export interface LocalSearchCandidate {
  source: 'library' | 'bookdrop';
  id: number;
  title: string;
  author: string | null;
  path: string | null;
}

// Mirrors BookdropFinalizeResult (backend) — a 200 response does not mean
// the file was actually imported: Grimmory's own finalize logic can refuse
// per-file (e.g. "File already exists in the library"), reported only in
// `results[].success`/`.message`, not the HTTP status. Confirmed live
// (18.08): a candidate that turned out to already be owned returned 200
// with `successfullyImported: 0`, and the UI silently showed "Ajouté"
// before this type/check existed — never trust the HTTP status alone here.
export interface BookdropFinalizeResult {
  totalFiles: number;
  successfullyImported: number;
  failed: number;
  results: { fileName: string; success: boolean; message: string | null }[];
}

@Injectable({
  providedIn: 'root'
})
export class LocalBookSearchService {

  private http = inject(HttpClient);
  private readonly baseUrl = `${API_CONFIG.BASE_URL}/api/v1/local-book-search`;

  search(query: string): Observable<LocalSearchCandidate[]> {
    return this.http.get<LocalSearchCandidate[]>(this.baseUrl, { params: { query } });
  }

  finalizeBookdropCandidate(bookdropFileId: number): Observable<BookdropFinalizeResult> {
    return this.http.post<BookdropFinalizeResult>(`${this.baseUrl}/bookdrop/${bookdropFileId}/finalize`, null);
  }

  reassignAuthor(bookId: number, authorId: number): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/library/${bookId}/reassign-author/${authorId}`, null);
  }
}
