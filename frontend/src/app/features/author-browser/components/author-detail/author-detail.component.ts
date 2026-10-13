import { AfterViewChecked, Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DatePipe, NgClass } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Tab, TabList, TabPanel, TabPanels, Tabs } from '@openng/optimus-ui/tabs';
import { ProgressSpinner } from '@openng/optimus-ui/progressspinner';
import { Button } from '@openng/optimus-ui/button';
import { Tag } from '@openng/optimus-ui/tag';
import { InputText } from '@openng/optimus-ui/inputtext';
import { Select } from '@openng/optimus-ui/select';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { MessageService } from '@openng/optimus-ui/api';
import { Tooltip } from '@openng/optimus-ui/tooltip';
import { Divider } from '@openng/optimus-ui/divider';
import { AuthorService } from '../../service/author.service';
import { AuthorDetails } from '../../model/author.model';
import { BookService } from '../../../book/service/book.service';
import { BookCardComponent } from '../../../book/components/book-browser/book-card/book-card.component';
import { CoverScalePreferenceService } from '../../../book/components/book-browser/cover-scale-preference.service';
import { BookCardOverlayPreferenceService } from '../../../book/components/book-browser/book-card-overlay-preference.service';
import { UserService } from '../../../settings/user-management/user.service';
import { AuthorMatchComponent } from '../author-match/author-match.component';
import { AuthorEditorComponent } from '../author-editor/author-editor.component';
import { PageTitleService } from '../../../../shared/service/page-title.service';
import { createVirtualGrid } from '../../../../shared/util/virtual-grid.util';
import { WatchedAuthorService } from '../../service/watched-author.service';
import { WantedBooksService } from '../../service/wanted-books.service';
import { AuthorPhotoCacheService } from '../../service/author-photo-cache.service';
import { LocalStorageService } from '../../../../shared/service/local-storage.service';
import { CatalogBook, ProwlarrCandidate, WatchedAuthorSummary } from '../../model/watched-author.model';
import { LocalBookSearchService, LocalSearchCandidate } from '../../service/local-book-search.service';
import { ProwlarrCandidatesDialogComponent } from '../prowlarr-candidates-dialog/prowlarr-candidates-dialog.component';

@Component({
  selector: 'app-author-detail',
  standalone: true,
  templateUrl: './author-detail.component.html',
  styleUrls: ['./author-detail.component.scss'],
  imports: [
    NgClass,
    DatePipe,
    FormsModule,
    InputText,
    Select,
    Tabs,
    TabList,
    Tab,
    TabPanels,
    TabPanel,
    ProgressSpinner,
    Button,
    Tag,
    TranslocoDirective,
    Tooltip,
    Divider,
    BookCardComponent,
    AuthorMatchComponent,
    AuthorEditorComponent,
    ProwlarrCandidatesDialogComponent
  ]
})
export class AuthorDetailComponent implements OnInit, AfterViewChecked {

  private static readonly GRID_GAP = 21;

  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private authorService = inject(AuthorService);
  private bookService = inject(BookService);
  private watchedAuthorService = inject(WatchedAuthorService);
  private wantedBooksService = inject(WantedBooksService);
  private authorPhotoCache = inject(AuthorPhotoCacheService);
  private localBookSearchService = inject(LocalBookSearchService);
  private localStorage = inject(LocalStorageService);
  private messageService = inject(MessageService);
  protected coverScalePreferenceService = inject(CoverScalePreferenceService);
  protected bookCardOverlayPreferenceService = inject(BookCardOverlayPreferenceService);
  protected userService = inject(UserService);
  private pageTitle = inject(PageTitleService);
  private t = inject(TranslocoService);

  readonly descriptionContentRef = viewChild<ElementRef<HTMLElement>>('descriptionContent');
  private readonly scrollElement = viewChild<ElementRef<HTMLElement>>('scrollElement');

  loading = signal(true);
  tab = 'books';
  isExpanded = false;
  isOverflowing = false;
  hasPhoto = true;
  photoTimestamp = Date.now();
  quickMatching = false;
  private authorState = signal<AuthorDetails | null>(null);
  author = this.authorState.asReadonly();
  authorBooks = computed(() => {
    const authorName = this.author()?.name?.toLowerCase();
    if (!authorName) {
      return [];
    }

    return this.bookService.books().filter(book =>
      book.metadata?.authors?.some(author => author.toLowerCase() === authorName)
    );
  });

  get currentCardSize() {
    return this.coverScalePreferenceService.currentCardSize();
  }

  readonly virtualGrid = createVirtualGrid({
    items: this.authorBooks,
    scrollElement: this.scrollElement,
    minItemWidth: computed(() => this.currentCardSize.width),
    estimateItemHeight: () => this.currentCardSize.height,
    gap: AuthorDetailComponent.GRID_GAP,
  });

  get photoUrl(): string {
    const author = this.author();
    if (!author) return '';
    return this.authorService.getAuthorPhotoUrl(author.id) + '&t=' + this.photoTimestamp;
  }

  get canEditMetadata(): boolean {
    const user = this.userService.getCurrentUser();
    return !!user?.permissions?.admin || !!user?.permissions?.canEditMetadata;
  }

  private static readonly OWNED_EXPANDED_KEY = 'author_detail_owned_section_expanded';
  private static readonly MISSING_EXPANDED_KEY = 'author_detail_missing_section_expanded';
  private static readonly MISSING_LANGUAGE_FILTER_KEY = 'author_detail_missing_language_filter';

  watchedAuthor = signal<WatchedAuthorSummary | null>(null);
  missingBooks = signal<CatalogBook[]>([]);
  loadingMissingBooks = signal(false);
  dismissingBookIds = signal<Set<string>>(new Set());
  grabbingBookIds = signal<Set<string>>(new Set());
  queuedBookIds = signal<Set<string>>(new Set());
  ownedExpanded = signal(this.localStorage.get<boolean>(AuthorDetailComponent.OWNED_EXPANDED_KEY) ?? true);
  missingExpanded = signal(this.localStorage.get<boolean>(AuthorDetailComponent.MISSING_EXPANDED_KEY) ?? true);
  missingSearchQuery = signal('');
  // Persisted across authors on purpose — Sid mostly wants French-only, and
  // re-picking it on every author page would defeat the point (18.08).
  missingLanguageFilter = signal(this.localStorage.get<string>(AuthorDetailComponent.MISSING_LANGUAGE_FILTER_KEY) ?? 'all');

  availableMissingLanguages = computed(() => {
    const codes = new Set<string>();
    let hasUnknown = false;
    for (const book of this.missingBooks()) {
      if (!book.languages?.length) {
        hasUnknown = true;
      } else {
        book.languages.forEach(l => codes.add(l));
      }
    }
    const options = Array.from(codes).sort().map(code => ({label: code.toUpperCase(), value: code}));
    if (hasUnknown) {
      options.push({label: this.t.translate('authorBrowser.detail.missing.unknownLanguage'), value: 'unknown'});
    }
    return [{label: this.t.translate('authorBrowser.detail.missing.allLanguages'), value: 'all'}, ...options];
  });

  filteredMissingBooks = computed(() => {
    const query = this.missingSearchQuery().trim().toLowerCase();
    const language = this.missingLanguageFilter();
    return this.missingBooks().filter(book => {
      if (query && !book.title.toLowerCase().includes(query)) return false;
      if (language === 'all') return true;
      if (language === 'unknown') return !book.languages?.length;
      return !!book.languages?.includes(language);
    });
  });

  ngOnInit(): void {
    const authorId = Number(this.route.snapshot.paramMap.get('authorId'));
    const tabParam = this.route.snapshot.queryParamMap.get('tab');
    if (tabParam) {
      this.tab = tabParam;
    }
    this.loadAuthor(authorId);
    this.loadWatchedAuthor(authorId);
  }

  toggleOwnedExpanded(): void {
    this.ownedExpanded.update(v => !v);
    this.localStorage.set(AuthorDetailComponent.OWNED_EXPANDED_KEY, this.ownedExpanded());
  }

  toggleMissingExpanded(): void {
    this.missingExpanded.update(v => !v);
    this.localStorage.set(AuthorDetailComponent.MISSING_EXPANDED_KEY, this.missingExpanded());
  }

  setMissingLanguageFilter(language: string): void {
    this.missingLanguageFilter.set(language);
    this.localStorage.set(AuthorDetailComponent.MISSING_LANGUAGE_FILTER_KEY, language);
  }

  languageLabel(book: CatalogBook): string {
    if (!book.languages?.length) {
      return this.t.translate('authorBrowser.detail.missing.unknownLanguage');
    }
    return book.languages.map(l => l.toUpperCase()).join(' / ');
  }

  private static readonly PROVIDER_LABELS: Record<string, string> = {
    hardcover: 'Hardcover',
    google: 'Google Books',
    goodreads: 'Goodreads',
    openlibrary: 'Open Library',
    bnf: 'BnF',
    grimmory: 'Grimmory'
  };

  providerLabel(book: CatalogBook): string {
    return AuthorDetailComponent.PROVIDER_LABELS[book.provider] ?? book.provider;
  }

  // The `asin` field is shared storage for whichever provider last matched
  // the author (Audnexus/Audible or, since 19.08, Hardcover) — there's no
  // separate "which provider" column. Real Amazon/Audible ASINs are never
  // pure digits (10 alphanumeric chars, e.g. "B07JYTQLPQ"); a Hardcover
  // author id, built via String.valueOf(int) backend-side, always is. Used
  // to avoid building a broken amazon.com/audible.com link out of a
  // Hardcover-sourced id.
  isAudibleAsin(asin: string | undefined | null): boolean {
    return !!asin && !/^\d+$/.test(asin);
  }

  isDismissing(book: CatalogBook): boolean {
    return this.dismissingBookIds().has(book.externalBookId);
  }

  dismissBook(book: CatalogBook): void {
    const watchedAuthor = this.watchedAuthor();
    if (!watchedAuthor || this.isDismissing(book)) return;

    this.dismissingBookIds.update(ids => new Set(ids).add(book.externalBookId));
    this.watchedAuthorService.dismiss(watchedAuthor.id, {
      externalBookId: book.externalBookId,
      title: book.title,
      releaseDate: book.releaseDate
    }).subscribe({
      next: () => {
        this.missingBooks.update(books => books.filter(b => b.externalBookId !== book.externalBookId));
        this.dismissingBookIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate('authorBrowser.detail.missing.toast.dismissSuccess'),
          life: 2000
        });
      },
      error: () => {
        this.dismissingBookIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.dismissFailed'),
          life: 3000
        });
      }
    });
  }

  isGrabbing(book: CatalogBook): boolean {
    return this.grabbingBookIds().has(book.externalBookId);
  }

  isQueued(book: CatalogBook): boolean {
    return this.queuedBookIds().has(book.externalBookId);
  }

  grabBook(book: CatalogBook): void {
    const watchedAuthor = this.watchedAuthor();
    if (!watchedAuthor || this.isGrabbing(book) || this.isQueued(book)) return;

    this.grabbingBookIds.update(ids => new Set(ids).add(book.externalBookId));
    this.watchedAuthorService.grab(watchedAuthor.id, {
      externalBookId: book.externalBookId,
      title: book.title
    }).subscribe({
      next: (result) => {
        this.grabbingBookIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        if (result.status === 'QUEUED') {
          this.queuedBookIds.update(ids => new Set(ids).add(book.externalBookId));
          this.messageService.add({
            severity: 'success',
            summary: this.t.translate('authorBrowser.detail.missing.toast.grabSuccess'),
            detail: result.matchedTitle,
            life: 3000
          });
        } else {
          // 26.08, Sid — real blocker found live: the automatic grab only
          // ever tries the conservative findBestMatch (author name AND
          // first title word both present in the release name, plus a
          // French-indexer/language signal). A real release can legitimately
          // fail that — different word order, a subtitle, a stylized name —
          // and until now this was a dead end: a toast and nothing else,
          // even when the book genuinely is available.
          //
          // 28.08, Sid — reverted the Shelfmark redirect that used to sit
          // here: Shelfmark was already judged not worth keeping (see the
          // roadmap's Résolu/Grimmory entry) and she wants to stay on
          // Prowlarr. Opens an in-app "petite fenêtre" of near-matches
          // instead — result.candidates, title-anchored but without the
          // strict author+French-indexer rule (ProwlarrService.
          // findCandidates) — so she can pick one herself without leaving
          // Grimmory.
          this.prowlarrDialogBook.set(book);
          this.prowlarrDialogCandidates.set(result.candidates ?? []);
          this.prowlarrDialogOpen.set(true);
          this.messageService.add({
            severity: 'warn',
            summary: this.t.translate('authorBrowser.detail.missing.toast.grabNoMatch'),
            detail: this.t.translate('authorBrowser.detail.missing.toast.grabNoMatchDetail'),
            life: 8000
          });
        }
      },
      error: () => {
        this.grabbingBookIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.grabFailed'),
          life: 3000
        });
      }
    });
  }

  // Prowlarr near-matches dialog (28.08, promoted from a small inline panel
  // to the shared app-prowlarr-candidates-dialog — see its own doc comment)
  // — shown when grabBook's strict auto-match comes back empty. Only one
  // book's dialog open at a time, tracked separately from the book so the
  // dialog stays populated during its close animation.
  prowlarrDialogOpen = signal(false);
  prowlarrDialogBook = signal<CatalogBook | null>(null);
  prowlarrDialogCandidates = signal<ProwlarrCandidate[]>([]);
  prowlarrGrabbingGuid = signal<string | null>(null);
  prowlarrGrabbedGuid = signal<string | null>(null);

  closeProwlarrDialog(): void {
    this.prowlarrDialogOpen.set(false);
  }

  grabCandidate(candidate: ProwlarrCandidate): void {
    const watchedAuthor = this.watchedAuthor();
    const book = this.prowlarrDialogBook();
    if (!watchedAuthor || !book || this.prowlarrGrabbingGuid()) return;

    this.prowlarrGrabbingGuid.set(candidate.guid);
    this.watchedAuthorService.grabCandidate(watchedAuthor.id, {
      externalBookId: book.externalBookId,
      title: book.title,
      candidate
    }).subscribe({
      next: (result) => {
        this.prowlarrGrabbingGuid.set(null);
        if (result.status === 'QUEUED') {
          this.queuedBookIds.update(ids => new Set(ids).add(book.externalBookId));
          this.prowlarrGrabbedGuid.set(candidate.guid);
          this.messageService.add({
            severity: 'success',
            summary: this.t.translate('authorBrowser.detail.missing.toast.grabSuccess'),
            detail: result.matchedTitle,
            life: 3000
          });
        }
      },
      error: () => {
        this.prowlarrGrabbingGuid.set(null);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.grabFailed'),
          life: 3000
        });
      }
    });
  }

  // "Chercher en local" (18.08) — same UX rule as everything else on this
  // page: show candidates, Sid picks, never auto-import. Two candidate
  // kinds, see LocalBookSearchService: "library" (already fully imported
  // under different metadata — informational, she dismisses the missing
  // row herself) and "bookdrop" (already downloaded, never confirmed —
  // "Choisir" finalizes it via the same path as the manual Bookdrop screen).
  localSearchOpenId = signal<string | null>(null);
  localSearchLoadingIds = signal<Set<string>>(new Set());
  localSearchResults = signal<Map<string, LocalSearchCandidate[]>>(new Map());
  localSearchChoosingIds = signal<Set<number>>(new Set());
  localSearchChosenIds = signal<Set<number>>(new Set());
  // Separate from the two sets above (18.08) — "library" and "bookdrop"
  // candidates come from two different id sequences (book_id vs
  // bookdrop_file id), so sharing one Set risked a same-day id collision
  // between an in-progress Bookdrop finalize and a library reassign.
  localSearchReassigningIds = signal<Set<number>>(new Set());
  localSearchReassignedIds = signal<Set<number>>(new Set());
  // Single shared field, not per-book — only one panel is ever open at a
  // time (toggling one closes any other), so no need to track per-book
  // drafts. Editable on purpose (18.08): the missing-book title is often a
  // full marketing title ("Titre: Sous-titre (French Edition)") that a
  // library/Bookdrop entry's plainer title or filename won't substring-match
  // both ways — confirmed live, "Une nounou trop curieuse" (owned) vs "Une
  // nounou trop curieuse: Thriller psychologique (French Edition)" (missing
  // entry) matched, but a Bookdrop file also prefixed "2025 - " didn't.
  // Rather than chase every real-world title-mangling pattern in the backend
  // match, let Sid just shorten the query herself and re-search — same
  // fallback Meelo's own "Chercher en local" dialog already relies on.
  localSearchQuery = signal('');

  isLocalSearchOpen(book: CatalogBook): boolean {
    return this.localSearchOpenId() === book.externalBookId;
  }

  isLocalSearching(book: CatalogBook): boolean {
    return this.localSearchLoadingIds().has(book.externalBookId);
  }

  localSearchResultsFor(book: CatalogBook): LocalSearchCandidate[] {
    return this.localSearchResults().get(book.externalBookId) ?? [];
  }

  isChoosingLocalCandidate(candidate: LocalSearchCandidate): boolean {
    return this.localSearchChoosingIds().has(candidate.id);
  }

  isLocalCandidateChosen(candidate: LocalSearchCandidate): boolean {
    return this.localSearchChosenIds().has(candidate.id);
  }

  isReassigningLocalCandidate(candidate: LocalSearchCandidate): boolean {
    return this.localSearchReassigningIds().has(candidate.id);
  }

  isLocalCandidateReassigned(candidate: LocalSearchCandidate): boolean {
    return this.localSearchReassignedIds().has(candidate.id);
  }

  toggleLocalSearch(book: CatalogBook): void {
    if (this.isLocalSearchOpen(book)) {
      this.localSearchOpenId.set(null);
      return;
    }
    this.localSearchOpenId.set(book.externalBookId);
    this.localSearchQuery.set(book.title);
    if (this.localSearchResults().has(book.externalBookId)) return;
    this.runLocalSearch(book, book.title);
  }

  onLocalSearchQueryInput(value: string): void {
    this.localSearchQuery.set(value);
  }

  searchLocalAgain(book: CatalogBook): void {
    const query = this.localSearchQuery().trim();
    if (!query || this.isLocalSearching(book)) return;
    this.runLocalSearch(book, query);
  }

  private runLocalSearch(book: CatalogBook, query: string): void {
    this.localSearchLoadingIds.update(ids => new Set(ids).add(book.externalBookId));
    this.localBookSearchService.search(query).subscribe({
      next: (candidates) => {
        this.localSearchResults.update(map => new Map(map).set(book.externalBookId, candidates));
        this.localSearchLoadingIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
      },
      error: () => {
        this.localSearchLoadingIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.localSearchFailed'),
          life: 3000
        });
      }
    });
  }

  chooseLocalCandidate(candidate: LocalSearchCandidate): void {
    if (candidate.source !== 'bookdrop' || this.isChoosingLocalCandidate(candidate)) return;

    this.localSearchChoosingIds.update(ids => new Set(ids).add(candidate.id));
    this.localBookSearchService.finalizeBookdropCandidate(candidate.id).subscribe({
      next: (result) => {
        this.localSearchChoosingIds.update(ids => {
          const next = new Set(ids);
          next.delete(candidate.id);
          return next;
        });
        // A 200 response doesn't mean it actually imported — Grimmory's own
        // finalize can refuse per-file (e.g. already owned) without an HTTP
        // error, only visible in the result body (confirmed live, 18.08:
        // showed "Ajouté" for a file that was in fact rejected as a
        // duplicate — never trust the HTTP status alone here).
        if (result.successfullyImported > 0) {
          this.localSearchChosenIds.update(ids => new Set(ids).add(candidate.id));
          this.messageService.add({
            severity: 'success',
            summary: this.t.translate('authorBrowser.detail.missing.toast.localChooseSuccess'),
            life: 3000
          });
        } else {
          const reason = result.results?.[0]?.message ?? undefined;
          this.messageService.add({
            severity: 'warn',
            summary: this.t.translate('authorBrowser.detail.missing.toast.localChooseFailed'),
            detail: reason,
            life: 4000
          });
        }
      },
      error: () => {
        this.localSearchChoosingIds.update(ids => {
          const next = new Set(ids);
          next.delete(candidate.id);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.localChooseFailed'),
          life: 3000
        });
      }
    });
  }

  reassignLocalCandidate(candidate: LocalSearchCandidate): void {
    const authorId = this.author()?.id;
    if (candidate.source !== 'library' || !authorId || this.isReassigningLocalCandidate(candidate)) return;

    this.localSearchReassigningIds.update(ids => new Set(ids).add(candidate.id));
    this.localBookSearchService.reassignAuthor(candidate.id, authorId).subscribe({
      next: () => {
        this.localSearchReassigningIds.update(ids => {
          const next = new Set(ids);
          next.delete(candidate.id);
          return next;
        });
        this.localSearchReassignedIds.update(ids => new Set(ids).add(candidate.id));
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate('authorBrowser.detail.missing.toast.localReassignSuccess'),
          life: 3000
        });
      },
      error: () => {
        this.localSearchReassigningIds.update(ids => {
          const next = new Set(ids);
          next.delete(candidate.id);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.localReassignFailed'),
          life: 3000
        });
      }
    });
  }

  onMissingSearchInput(value: string): void {
    this.missingSearchQuery.set(value);
  }

  watchingAuthor = signal(false);
  unwatchingAuthor = signal(false);

  watchThisAuthor(): void {
    const authorId = this.author()?.id;
    if (!authorId || this.watchingAuthor()) return;

    this.watchingAuthor.set(true);
    this.watchedAuthorService.watchAuthor(authorId).subscribe({
      next: () => {
        this.watchingAuthor.set(false);
        this.loadWatchedAuthor(authorId);
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate('authorBrowser.detail.missing.toast.watchSuccess'),
          life: 2000
        });
      },
      error: () => {
        this.watchingAuthor.set(false);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.watchFailed'),
          life: 3000
        });
      }
    });
  }

  unwatchThisAuthor(): void {
    const watchedAuthor = this.watchedAuthor();
    if (!watchedAuthor || this.unwatchingAuthor()) return;

    this.unwatchingAuthor.set(true);
    this.watchedAuthorService.unwatchAuthor(watchedAuthor.id).subscribe({
      next: () => {
        this.unwatchingAuthor.set(false);
        this.watchedAuthor.set(null);
        this.missingBooks.set([]);
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate('authorBrowser.detail.missing.toast.unwatchSuccess'),
          life: 2000
        });
      },
      error: () => {
        this.unwatchingAuthor.set(false);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.unwatchFailed'),
          life: 3000
        });
      }
    });
  }

  wantedBookIds = signal<Set<string>>(new Set());
  togglingWantedIds = signal<Set<string>>(new Set());

  isWanted(book: CatalogBook): boolean {
    return this.wantedBookIds().has(book.externalBookId);
  }

  isTogglingWanted(book: CatalogBook): boolean {
    return this.togglingWantedIds().has(book.externalBookId);
  }

  /**
   * "★ Attendu" — step 6 redesign (18.08): opt-in per book instead of a
   * whole-catalog nightly scan, so the auto-grab cron only ever searches
   * what's explicitly wanted, not everything not-yet-rejected.
   */
  toggleWanted(book: CatalogBook): void {
    const watchedAuthor = this.watchedAuthor();
    if (!watchedAuthor || this.isTogglingWanted(book)) return;

    const nextWanted = !this.isWanted(book);
    this.togglingWantedIds.update(ids => new Set(ids).add(book.externalBookId));
    this.watchedAuthorService.setWanted(watchedAuthor.id, {
      externalBookId: book.externalBookId,
      title: book.title,
      releaseDate: book.releaseDate,
      wanted: nextWanted
    }).subscribe({
      next: () => {
        this.togglingWantedIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.wantedBookIds.update(ids => {
          const next = new Set(ids);
          if (nextWanted) next.add(book.externalBookId); else next.delete(book.externalBookId);
          return next;
        });
        this.wantedBooksService.refresh();
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate(nextWanted ? 'authorBrowser.detail.missing.toast.wantedAdded' : 'authorBrowser.detail.missing.toast.wantedRemoved'),
          life: 2000
        });
      },
      error: () => {
        this.togglingWantedIds.update(ids => {
          const next = new Set(ids);
          next.delete(book.externalBookId);
          return next;
        });
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.missing.toast.wantedFailed'),
          life: 3000
        });
      }
    });
  }

  private loadWatchedAuthor(authorId: number): void {
    this.watchedAuthorService.getByAuthor(authorId).subscribe(watchedAuthor => {
      this.watchedAuthor.set(watchedAuthor);
      if (!watchedAuthor) return;

      this.loadingMissingBooks.set(true);
      this.watchedAuthorService.getCatalog(watchedAuthor.id).subscribe({
        next: (catalog) => {
          const missing = catalog.filter(b => !b.owned);
          this.missingBooks.set(missing);
          this.wantedBookIds.set(new Set(missing.filter(b => b.wanted).map(b => b.externalBookId)));
          this.loadingMissingBooks.set(false);
        },
        error: () => this.loadingMissingBooks.set(false)
      });
    });
  }

  ngAfterViewChecked(): void {
    const descriptionContent = this.descriptionContentRef();
    this.updateDescriptionOverflow(descriptionContent?.nativeElement);
  }

  updateDescriptionOverflow(element?: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>): void {
    if (!this.isExpanded && element) {
      this.isOverflowing = element.scrollHeight > element.clientHeight;
    }
  }

  toggleExpand(): void {
    this.isExpanded = !this.isExpanded;
  }

  onPhotoError(): void {
    this.hasPhoto = false;
  }

  onAuthorUpdated(updatedAuthor: AuthorDetails): void {
    this.authorState.set(updatedAuthor);
    this.hasPhoto = true;
    this.photoTimestamp = Date.now();
    // Sid, 18.08: found a photo here, navigated back to the authors grid,
    // still showed the old thumbnail — the grid's own cache-buster is
    // per-author shared state (`AuthorPhotoCacheService`), separate from
    // this page's own `photoTimestamp` above; both need bumping.
    this.authorPhotoCache.bump(updatedAuthor.id);
    this.authorService.patchAuthorInCache(updatedAuthor.id, {
      name: updatedAuthor.name,
      asin: updatedAuthor.asin,
      hasPhoto: true,
    });
  }

  /**
   * "Masquer cet auteur" (22.08, Sid) — pulls this author's books out of
   * passive browsing (main grid, home/stats) for her account only; the
   * author stays listed (with the crossed-eye badge, this button) and
   * search still finds their books regardless. See AuthorService.
   */
  togglingHidden = signal(false);

  toggleHidden(): void {
    const author = this.author();
    if (!author || this.togglingHidden()) return;

    this.togglingHidden.set(true);
    const request$ = author.hidden
      ? this.authorService.unhideAuthor(author.id)
      : this.authorService.hideAuthor(author.id);
    request$.subscribe({
      next: (updated) => {
        this.togglingHidden.set(false);
        // Not onAuthorUpdated() — that one forces hasPhoto: true into the
        // cache (correct for a photo-related update, wrong here: it would
        // make an author with no photo look like it has one).
        this.authorState.update(current => current ? {...current, hidden: updated.hidden} : current);
        this.authorService.patchAuthorInCache(updated.id, {hidden: updated.hidden});
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate(updated.hidden ? 'authorBrowser.detail.hideSuccess' : 'authorBrowser.detail.unhideSuccess'),
          life: 2000
        });
      },
      error: () => {
        this.togglingHidden.set(false);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.detail.hideFailed'),
          life: 3000
        });
      }
    });
  }

  quickMatch(): void {
    const author = this.author();
    if (!author || this.quickMatching) return;
    this.quickMatching = true;
    this.authorService.quickMatchAuthor(author.id).subscribe({
      next: (matched) => {
        this.onAuthorUpdated(matched);
        this.quickMatching = false;
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate('authorBrowser.toast.quickMatchSuccessSummary'),
          detail: this.t.translate('authorBrowser.toast.quickMatchSuccessDetail')
        });
      },
      error: () => {
        this.quickMatching = false;
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('authorBrowser.toast.quickMatchFailedSummary'),
          detail: this.t.translate('authorBrowser.toast.quickMatchFailedDetail')
        });
      }
    });
  }

  private loadAuthor(authorId: number): void {
    this.authorService.getAuthorDetails(authorId).subscribe({
      next: (author) => {
        this.authorState.set(author);
        this.loading.set(false);
        this.pageTitle.setPageTitle(author.name);
      },
      error: () => {
        this.loading.set(false);
      }
    });
  }
}
