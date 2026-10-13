import {inject, Injectable} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {Observable} from 'rxjs';
import {API_CONFIG} from '../../../core/config/api-config';

export interface AdminKoreaderUser {
  id: number;
  username: string;
  password: string;
  passwordMD5: string;
  syncEnabled: boolean;
  syncWithWebReader: boolean;
}

/**
 * 28.08, Sid — admin-scoped counterpart of the self-only KOReader sync
 * setup (/koreader-users/me), same shape as ContentRestrictionService for
 * the equivalent per-user setting.
 */
@Injectable({
  providedIn: 'root'
})
export class AdminKoreaderService {
  private readonly baseUrl = `${API_CONFIG.BASE_URL}/api/v1/users`;
  private http = inject(HttpClient);

  getKoreaderUser(userId: number): Observable<AdminKoreaderUser | null> {
    return this.http.get<AdminKoreaderUser | null>(`${this.baseUrl}/${userId}/koreader`);
  }

  upsertKoreaderUser(userId: number, username: string, password: string): Observable<AdminKoreaderUser> {
    return this.http.put<AdminKoreaderUser>(`${this.baseUrl}/${userId}/koreader`, {username, password});
  }
}
