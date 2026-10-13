import {ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Input, OnChanges, OnInit, signal, SimpleChanges} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormsModule} from '@angular/forms';
import {Button} from '@openng/optimus-ui/button';
import {InputText} from '@openng/optimus-ui/inputtext';
import {MessageService} from '@openng/optimus-ui/api';
import {TranslocoDirective, TranslocoService} from '@jsverse/transloco';
import {AdminHiddenAuthor, AdminHiddenAuthorsService} from '../admin-hidden-authors.service';
import {AuthorService} from '../../../author-browser/service/author.service';

/**
 * 28.08, Sid — "gérer... masquer des auteurs... sans devoir me connecter
 * avec leur compte" (admin User Management screen). Same load/add/remove
 * shape as ContentRestrictionsEditorComponent for the equivalent per-user
 * setting, right down to the "ignore a stale response after userId already
 * changed" guard (switching between two users' expanded rows quickly).
 */
@Component({
  selector: 'app-hidden-authors-editor',
  standalone: true,
  imports: [FormsModule, Button, InputText, TranslocoDirective],
  templateUrl: './hidden-authors-editor.component.html',
  styleUrls: ['./hidden-authors-editor.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class HiddenAuthorsEditorComponent implements OnInit, OnChanges {
  @Input() userId!: number;

  private hiddenAuthorsService = inject(AdminHiddenAuthorsService);
  private authorService = inject(AuthorService);
  private messageService = inject(MessageService);
  private t = inject(TranslocoService);
  private destroyRef = inject(DestroyRef);

  readonly hiddenAuthors = signal<AdminHiddenAuthor[]>([]);
  readonly loading = signal(false);
  readonly addingId = signal<number | null>(null);
  readonly removingId = signal<number | null>(null);

  searchQuery = signal('');
  readonly searchResults = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    if (query.length < 2) return [];
    const hiddenIds = new Set(this.hiddenAuthors().map(a => a.id));
    return (this.authorService.allAuthors() ?? [])
      .filter(a => !hiddenIds.has(a.id) && a.name.toLowerCase().includes(query))
      .slice(0, 8);
  });

  ngOnInit() {
    this.load();
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['userId'] && !changes['userId'].firstChange) {
      this.load();
    }
  }

  private load(): void {
    if (!this.userId) return;
    const requestedUserId = this.userId;
    this.loading.set(true);

    this.hiddenAuthorsService.getHiddenAuthors(requestedUserId).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: authors => {
        if (this.userId !== requestedUserId) return;
        this.loading.set(false);
        this.hiddenAuthors.set(authors);
      },
      error: () => {
        if (this.userId !== requestedUserId) return;
        this.loading.set(false);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('common.error'),
          detail: this.t.translate('settingsUsers.hiddenAuthors.loadError')
        });
      }
    });
  }

  hideAuthor(author: {id: number; name: string}): void {
    const requestedUserId = this.userId;
    this.addingId.set(author.id);

    this.hiddenAuthorsService.hideAuthor(requestedUserId, author.id).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: hidden => {
        if (this.userId !== requestedUserId) return;
        this.addingId.set(null);
        this.hiddenAuthors.update(current => [...current, hidden]);
        this.searchQuery.set('');
      },
      error: () => {
        if (this.userId !== requestedUserId) return;
        this.addingId.set(null);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('common.error'),
          detail: this.t.translate('settingsUsers.hiddenAuthors.addError')
        });
      }
    });
  }

  unhideAuthor(author: AdminHiddenAuthor): void {
    const requestedUserId = this.userId;
    this.removingId.set(author.id);

    this.hiddenAuthorsService.unhideAuthor(requestedUserId, author.id).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: () => {
        if (this.userId !== requestedUserId) return;
        this.removingId.set(null);
        this.hiddenAuthors.update(current => current.filter(a => a.id !== author.id));
      },
      error: () => {
        if (this.userId !== requestedUserId) return;
        this.removingId.set(null);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('common.error'),
          detail: this.t.translate('settingsUsers.hiddenAuthors.removeError')
        });
      }
    });
  }
}
