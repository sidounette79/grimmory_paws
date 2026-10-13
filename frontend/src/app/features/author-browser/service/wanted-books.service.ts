import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { WatchedAuthorService } from './watched-author.service';
import { AuthService } from '../../../shared/service/auth.service';
import { UserService } from '../../settings/user-management/user.service';

/**
 * Live count for the "Attendu" shelf (18.08, Sid: "ça peut être sympa de
 * voir le nombre que j'attends et le chiffre qui diminue quand ça avance").
 * Mirrors BookdropFileService's shape (login-triggered effect + a `refresh`
 * any actor can call after a want/un-want toggle) rather than a websocket
 * push — the WANTED shelf only ever changes from an explicit user action or
 * a successful grab, both of which already run through this app instance,
 * so a push channel isn't needed here.
 */
@Injectable({
  providedIn: 'root'
})
export class WantedBooksService {
  private readonly countState = signal(0);
  readonly count = this.countState.asReadonly();
  readonly hasWantedBooks = computed(() => this.count() > 0);

  private readonly watchedAuthorService = inject(WatchedAuthorService);
  private readonly authService = inject(AuthService);
  private readonly userService = inject(UserService);

  constructor() {
    effect(() => {
      const user = this.userService.currentUser();
      const token = this.authService.token();
      if (!user || !token) return;
      this.refresh();
    });
  }

  refresh(): void {
    this.watchedAuthorService.getWantedBooks().subscribe({
      next: books => this.countState.set(books.length),
      error: err => console.warn('Failed to refresh wanted-books count:', err)
    });
  }
}
