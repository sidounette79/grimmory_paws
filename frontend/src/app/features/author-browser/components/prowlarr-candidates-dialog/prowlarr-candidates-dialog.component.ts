import { Component, EventEmitter, inject, Input, OnChanges, Output, signal, SimpleChanges } from '@angular/core';
import { Dialog } from '@openng/optimus-ui/dialog';
import { Button } from '@openng/optimus-ui/button';
import { InputText } from '@openng/optimus-ui/inputtext';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ProwlarrCandidate } from '../../model/watched-author.model';
import { WatchedAuthorService } from '../../service/watched-author.service';

/**
 * "Grosse fenêtre" (28.08, Sid) — the Prowlarr near-match picker, promoted
 * from a small inline panel to a real modal (same idea as Readest's
 * "Rechercher un livre" dialog), and shared between the author page's
 * "Télécharger" flow and the "Attendu" shelf's "Relancer la recherche" flow
 * so the two don't grow two independent copies of the same picker.
 *
 * 28.08, Sid — "un moyen que je puisse modifier le nom de la recherche" :
 * the auto-cleaned title Grimmory sends to Prowlarr still fails for books
 * whose title carries a long marketing subtitle the regex-based cleanup
 * (WatchedAuthorService's MARKETING_SUBTITLE) doesn't catch — confirmed
 * live on multiple books, not a one-off. Owns its own re-search here
 * (query input prefilled from bookTitle, editable, hits the new free-text
 * /prowlarr-search endpoint) so both host pages get it for free instead of
 * each wiring their own copy.
 */
@Component({
  selector: 'app-prowlarr-candidates-dialog',
  standalone: true,
  templateUrl: './prowlarr-candidates-dialog.component.html',
  styleUrls: ['./prowlarr-candidates-dialog.component.scss'],
  imports: [Dialog, Button, InputText, FormsModule, TranslocoDirective]
})
export class ProwlarrCandidatesDialogComponent implements OnChanges {
  private watchedAuthorService = inject(WatchedAuthorService);

  @Input() visible = false;
  @Input() bookTitle = '';
  @Input() candidates: ProwlarrCandidate[] = [];
  @Input() grabbingGuid: string | null = null;
  @Input() grabbedGuid: string | null = null;

  @Output() visibleChange = new EventEmitter<boolean>();
  @Output() choose = new EventEmitter<ProwlarrCandidate>();

  // Internal, re-searchable copy — starts as the parent's initial
  // candidates, replaced in place once she runs her own query.
  displayedCandidates = signal<ProwlarrCandidate[]>([]);
  searchQuery = signal('');
  searching = signal(false);
  searchError = signal(false);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['candidates']) {
      this.displayedCandidates.set(this.candidates);
    }
    // Reset the query field to the book title each time the dialog opens
    // for a (possibly different) book — not on every candidates update,
    // so her own edits during a session aren't clobbered by a stray
    // change-detection pass.
    if (changes['visible']?.currentValue === true) {
      this.searchQuery.set(this.bookTitle);
      this.searchError.set(false);
    }
  }

  search(): void {
    const query = this.searchQuery().trim();
    if (!query || this.searching()) return;
    this.searching.set(true);
    this.searchError.set(false);
    this.watchedAuthorService.searchProwlarr(query).subscribe({
      next: results => {
        this.searching.set(false);
        this.displayedCandidates.set(results);
      },
      error: () => {
        this.searching.set(false);
        this.searchError.set(true);
      }
    });
  }

  isGrabbing(candidate: ProwlarrCandidate): boolean {
    return this.grabbingGuid === candidate.guid;
  }

  isGrabbed(candidate: ProwlarrCandidate): boolean {
    return this.grabbedGuid === candidate.guid;
  }

  onChoose(candidate: ProwlarrCandidate): void {
    if (this.isGrabbing(candidate) || this.isGrabbed(candidate)) return;
    this.choose.emit(candidate);
  }
}
