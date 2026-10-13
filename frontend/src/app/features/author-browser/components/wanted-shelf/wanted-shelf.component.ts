import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { Button } from '@openng/optimus-ui/button';
import { InputText } from '@openng/optimus-ui/inputtext';
import { ProgressSpinner } from '@openng/optimus-ui/progressspinner';
import { MessageService } from '@openng/optimus-ui/api';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { WatchedAuthorService } from '../../service/watched-author.service';
import { WantedBooksService } from '../../service/wanted-books.service';
import { ProwlarrCandidate, WantedBook } from '../../model/watched-author.model';
import { PageTitleService } from '../../../../shared/service/page-title.service';
import { ProwlarrCandidatesDialogComponent } from '../prowlarr-candidates-dialog/prowlarr-candidates-dialog.component';

/**
 * "Attendu" shelf (18.08, Sid) — every book currently marked WANTED across
 * all watched authors, with a live count that shrinks as the nightly
 * auto-grab cron (or a manual grab) succeeds. Never existed as a page
 * before tonight — `GET /watched-authors/wanted` was built during the step
 * 6 redesign but nothing in the frontend ever called it; the only way to
 * see a wanted book was on its own author's page.
 */
@Component({
  selector: 'app-wanted-shelf',
  standalone: true,
  templateUrl: './wanted-shelf.component.html',
  styleUrls: ['./wanted-shelf.component.scss'],
  imports: [Button, InputText, FormsModule, ProgressSpinner, TranslocoDirective, ProwlarrCandidatesDialogComponent]
})
export class WantedShelfComponent implements OnInit {

  private watchedAuthorService = inject(WatchedAuthorService);
  private wantedBooksService = inject(WantedBooksService);
  private pageTitle = inject(PageTitleService);
  private messageService = inject(MessageService);
  private t = inject(TranslocoService);

  books = signal<WantedBook[] | null>(null);
  removingIds = signal<Set<string>>(new Set());
  searchingIds = signal<Set<string>>(new Set());

  // 28.08, Sid — "un champ de recherche... filtrer par auteur ou par nom" :
  // 125+ books quickly gets unwieldy to scroll through. Client-side filter
  // (the full list is already loaded for the count badge) rather than a
  // round-trip — same reasoning as the author-browser's own search field.
  searchQuery = signal('');

  filteredBooks = computed(() => {
    const all = this.books() ?? [];
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) return all;
    return all.filter(b =>
      b.title.toLowerCase().includes(query) || b.authorName.toLowerCase().includes(query)
    );
  });

  // Prowlarr near-matches dialog (28.08) — same shared component and same
  // "strict auto-match came back empty, let her pick manually" idea as the
  // author page's "Télécharger" button. See ProwlarrCandidatesDialogComponent
  // and ProwlarrService.findCandidates's own doc comments.
  prowlarrDialogOpen = signal(false);
  prowlarrDialogBook = signal<WantedBook | null>(null);
  prowlarrDialogCandidates = signal<ProwlarrCandidate[]>([]);
  prowlarrGrabbingGuid = signal<string | null>(null);
  prowlarrGrabbedGuid = signal<string | null>(null);

  ngOnInit(): void {
    this.pageTitle.setPageTitle(this.t.translate('authorBrowser.wanted.pageTitle'));
    this.load();
  }

  private load(): void {
    this.watchedAuthorService.getWantedBooks().subscribe({
      next: books => this.books.set(books),
      error: () => this.books.set([])
    });
  }

  isRemoving(book: WantedBook): boolean {
    return this.removingIds().has(book.externalBookId);
  }

  isSearching(book: WantedBook): boolean {
    return this.searchingIds().has(book.externalBookId);
  }

  closeProwlarrDialog(): void {
    this.prowlarrDialogOpen.set(false);
  }

  /**
   * "Relancer une recherche" — the nightly auto-grab already retries every
   * WANTED book on its own, but Sid asked for a manual trigger (23.08) so
   * she doesn't have to wait until the next cron run. Reuses the same
   * grab() endpoint the nightly cron itself calls.
   */
  retrySearch(book: WantedBook): void {
    if (this.isSearching(book) || this.isRemoving(book)) return;
    this.searchingIds.update(ids => new Set(ids).add(book.externalBookId));

    this.watchedAuthorService.grab(book.watchedAuthorId, {
      externalBookId: book.externalBookId,
      title: book.title
    }).subscribe({
      next: result => {
        this.searchingIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        if (result.status === 'QUEUED') {
          this.books.update(current => (current ?? []).filter(b => b.externalBookId !== book.externalBookId));
          this.messageService.add({
            severity: 'success',
            summary: this.t.translate('authorBrowser.wanted.toast.searchQueuedSummary'),
            detail: this.t.translate('authorBrowser.wanted.toast.searchQueuedDetail', {title: result.matchedTitle ?? book.title})
          });
          this.wantedBooksService.refresh();
        } else {
          // 28.08, Sid — real bug found live: the strict auto-match
          // failing here used to be a dead end, same as on the author
          // page — a plain "nothing found" toast even when a real,
          // pickable release existed (confirmed live: "Tu n'aurais pas
          // dû survivre" had a genuine Generation-Free match, invisible
          // only because of ProwlarrService's category bug, now fixed —
          // but the picker is worth keeping regardless for the cases
          // that still fail the strict rule on purpose).
          this.prowlarrDialogBook.set(book);
          this.prowlarrDialogCandidates.set(result.candidates ?? []);
          this.prowlarrDialogOpen.set(true);
          this.messageService.add({
            severity: 'info',
            summary: this.t.translate('authorBrowser.wanted.toast.searchNoMatch')
          });
        }
      },
      error: () => {
        this.searchingIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.wanted.toast.searchFailed')
        });
      }
    });
  }

  grabCandidate(candidate: ProwlarrCandidate): void {
    const book = this.prowlarrDialogBook();
    if (!book || this.prowlarrGrabbingGuid()) return;

    this.prowlarrGrabbingGuid.set(candidate.guid);
    this.watchedAuthorService.grabCandidate(book.watchedAuthorId, {
      externalBookId: book.externalBookId,
      title: book.title,
      candidate
    }).subscribe({
      next: result => {
        this.prowlarrGrabbingGuid.set(null);
        if (result.status === 'QUEUED') {
          this.prowlarrGrabbedGuid.set(candidate.guid);
          this.books.update(current => (current ?? []).filter(b => b.externalBookId !== book.externalBookId));
          this.messageService.add({
            severity: 'success',
            summary: this.t.translate('authorBrowser.wanted.toast.searchQueuedSummary'),
            detail: this.t.translate('authorBrowser.wanted.toast.searchQueuedDetail', {title: result.matchedTitle ?? book.title})
          });
          this.wantedBooksService.refresh();
        }
      },
      error: () => {
        this.prowlarrGrabbingGuid.set(null);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.wanted.toast.searchFailed')
        });
      }
    });
  }

  removeFromWanted(book: WantedBook): void {
    if (this.isRemoving(book)) return;
    this.removingIds.update(ids => new Set(ids).add(book.externalBookId));

    this.watchedAuthorService.setWanted(book.watchedAuthorId, {
      externalBookId: book.externalBookId,
      title: book.title,
      releaseDate: book.releaseDate,
      wanted: false
    }).subscribe({
      next: () => {
        this.books.update(current => (current ?? []).filter(b => b.externalBookId !== book.externalBookId));
        this.removingIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.wantedBooksService.refresh();
      },
      error: () => {
        this.removingIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.wanted.toast.removeFailed')
        });
      }
    });
  }
}
