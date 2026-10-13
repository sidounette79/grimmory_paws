import {inject, Injectable} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {Observable} from 'rxjs';
import {API_CONFIG} from '../../../core/config/api-config';

export interface AdminHiddenAuthor {
  id: number;
  name: string;
}

/**
 * 28.08, Sid — admin-scoped counterpart of the self-only "Masquer cet
 * auteur" feature (AuthorController's /authors/{id}/hide), same shape as
 * ContentRestrictionService for the equivalent per-user preference.
 */
@Injectable({
  providedIn: 'root'
})
export class AdminHiddenAuthorsService {
  private readonly baseUrl = `${API_CONFIG.BASE_URL}/api/v1/users`;
  private http = inject(HttpClient);

  getHiddenAuthors(userId: number): Observable<AdminHiddenAuthor[]> {
    return this.http.get<AdminHiddenAuthor[]>(`${this.baseUrl}/${userId}/hidden-authors`);
  }

  hideAuthor(userId: number, authorId: number): Observable<AdminHiddenAuthor> {
    return this.http.post<AdminHiddenAuthor>(`${this.baseUrl}/${userId}/hidden-authors/${authorId}`, {});
  }

  unhideAuthor(userId: number, authorId: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${userId}/hidden-authors/${authorId}`);
  }
}
