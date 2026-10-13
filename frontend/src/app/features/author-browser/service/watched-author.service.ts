import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, Observable, of } from 'rxjs';
import { API_CONFIG } from '../../../core/config/api-config';
import { CatalogBook, DismissRequest, GrabCandidateRequest, GrabRequest, GrabResult, ProwlarrCandidate, WantedBook, WantRequest, WatchedAuthorSummary } from '../model/watched-author.model';

@Injectable({
  providedIn: 'root'
})
export class WatchedAuthorService {

  private http = inject(HttpClient);
  private readonly baseUrl = `${API_CONFIG.BASE_URL}/api/v1/watched-authors`;

  getByAuthor(authorId: number): Observable<WatchedAuthorSummary | null> {
    return this.http.get<WatchedAuthorSummary>(`${this.baseUrl}/by-author/${authorId}`).pipe(
      catchError(() => of(null))
    );
  }

  getCatalog(watchedAuthorId: number): Observable<CatalogBook[]> {
    return this.http.get<CatalogBook[]>(`${this.baseUrl}/${watchedAuthorId}/catalog`);
  }

  dismiss(watchedAuthorId: number, request: DismissRequest): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/${watchedAuthorId}/dismiss`, request);
  }

  grab(watchedAuthorId: number, request: GrabRequest): Observable<GrabResult> {
    return this.http.post<GrabResult>(`${this.baseUrl}/${watchedAuthorId}/grab`, request);
  }

  grabCandidate(watchedAuthorId: number, request: GrabCandidateRequest): Observable<GrabResult> {
    return this.http.post<GrabResult>(`${this.baseUrl}/${watchedAuthorId}/grab-candidate`, request);
  }

  searchProwlarr(query: string): Observable<ProwlarrCandidate[]> {
    return this.http.post<ProwlarrCandidate[]>(`${this.baseUrl}/prowlarr-search`, { query });
  }

  watchAuthor(authorId: number): Observable<WatchedAuthorSummary> {
    return this.http.post<WatchedAuthorSummary>(`${this.baseUrl}/watch/${authorId}`, null);
  }

  unwatchAuthor(watchedAuthorId: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${watchedAuthorId}`);
  }

  setWanted(watchedAuthorId: number, request: WantRequest): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/${watchedAuthorId}/want`, request);
  }

  getWantedBooks(): Observable<WantedBook[]> {
    return this.http.get<WantedBook[]>(`${this.baseUrl}/wanted`);
  }
}
