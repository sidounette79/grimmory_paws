package org.booklore.service;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.model.entity.AuthorEntity;
import org.booklore.model.entity.AuthorReleaseCandidateEntity;
import org.booklore.model.entity.BookMetadataEntity;
import org.booklore.model.entity.WatchedAuthorEntity;
import org.booklore.repository.AuthorReleaseCandidateRepository;
import org.booklore.repository.AuthorRepository;
import org.booklore.repository.WatchedAuthorRepository;
import org.booklore.service.bnf.BnfBook;
import org.booklore.service.bnf.BnfSruService;
import org.booklore.service.goodreads.GoodreadsAuthorHit;
import org.booklore.service.goodreads.GoodreadsAuthorSearchService;
import org.booklore.service.metadata.parser.GoogleParser;
import org.booklore.model.dto.BookMetadata;
import org.booklore.service.metadata.parser.hardcover.GraphQLResponse;
import org.booklore.service.metadata.parser.hardcover.HardcoverBookSearchService;
import org.booklore.service.openlibrary.OpenLibraryService;
import org.booklore.service.openlibrary.OpenLibraryWork;
import org.booklore.service.prowlarr.ProwlarrSearchResult;
import org.booklore.service.prowlarr.ProwlarrService;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Native-to-Grimmory replacement for Sofa's watched-authors feature (see
 * roadmap, 17-18.08) — same "watch an author, detect missing books, grab via
 * Prowlarr" idea, but with direct access to the real book/author tables
 * instead of a read-only cross-app bridge. Step 1: data model + seeding the
 * watch list from Grimmory's own authors, matched against Hardcover. No
 * migration from Sofa's SQLite — the old watch list there was itself just a
 * "watch everyone in Grimmory" pass gone stale (authors from since-removed
 * multi-author books lingering), so regenerating fresh from the live author
 * table is strictly more correct than importing it.
 */
@Slf4j
@Service
@AllArgsConstructor
public class WatchedAuthorService {

    // "Petite fenêtre" (28.08, Sid) — small on purpose, a manual-pick menu,
    // not a full results dump.
    private static final int CANDIDATE_WINDOW = 8;

    private final AuthorRepository authorRepository;
    private final WatchedAuthorRepository watchedAuthorRepository;
    private final AuthorReleaseCandidateRepository releaseCandidateRepository;
    private final HardcoverBookSearchService hardcoverBookSearchService;
    private final ProwlarrService prowlarrService;
    private final GoogleParser googleParser;
    private final GoodreadsAuthorSearchService goodreadsAuthorSearchService;
    private final OpenLibraryService openLibraryService;
    private final BnfSruService bnfSruService;

    public record WatchAllResult(int checked, int watched, int alreadyWatched, int noMatch) {}

    /**
     * Watch every Grimmory author with at least one book that isn't already
     * watched, matched to Hardcover by name (first search result,
     * best-effort — same convention Sofa used). autoGrab defaults to false:
     * this is an unattended bulk pass, a newly-watched author's backlog
     * shouldn't start downloading without an explicit opt-in per author.
     *
     * Runs on the app's existing platform-thread pool ("taskExecutor", see
     * TaskExecutorConfig — already used elsewhere, e.g. HardcoverSyncService)
     * rather than the calling Tomcat virtual thread. Confirmed live (17.08):
     * running this 109-author, ~2-minute rate-limited loop directly on a
     * request-handling virtual thread caused it to hang indefinitely with no
     * outbound connection, no DB lock, and no exception — twice, both times
     * stalling right at the very last author regardless of read/connect
     * timeouts on the HTTP client itself, which pointed at virtual-thread
     * pinning rather than a real network stall. Each save commits in its own
     * short transaction (no class-level @Transactional) instead of one
     * ~2-minute transaction holding a connection the whole time.
     */
    @Async("taskExecutor")
    public CompletableFuture<WatchAllResult> watchAllUnwatchedAuthors() {
        List<AuthorEntity> candidates = authorRepository.findAllWithBookCount().stream()
                .filter(row -> ((Number) row[1]).longValue() > 0)
                .map(row -> (AuthorEntity) row[0])
                .filter(author -> !watchedAuthorRepository.existsByAuthorId(author.getId()))
                .toList();

        log.info("Watching authors: {} candidates with at least one book, not yet watched", candidates.size());

        int watched = 0;
        int noMatch = 0;
        int index = 0;

        for (AuthorEntity author : candidates) {
            index++;
            log.info("Watching authors: [{}/{}] checking '{}'", index, candidates.size(), author.getName());
            try {
                List<GraphQLResponse.Hit> hits = hardcoverBookSearchService.searchAuthors(author.getName());
                GraphQLResponse.Hit best = hits.isEmpty() ? null : hits.getFirst();
                String hardcoverAuthorId = best != null && best.getDocument() != null ? best.getDocument().getId() : null;

                // No Hardcover match still gets watched (Sid's call, 18.08,
                // after the Sandrine Arnaud case: Hardcover had 0 books for
                // her, but Goodreads alone had 4) — buildCatalog's Google
                // Books/Goodreads/Open Library passes run unconditionally by
                // author name regardless of `provider`, so a Hardcover
                // anchor isn't required for the missing-books merge to be
                // useful. "none" is a sentinel, not a real provider.
                if (hardcoverAuthorId == null) {
                    log.debug("No Hardcover match for author '{}' — watching anyway via name-searched providers", author.getName());
                    noMatch++;
                }

                watchedAuthorRepository.save(WatchedAuthorEntity.builder()
                        .author(author)
                        .provider(hardcoverAuthorId != null ? "hardcover" : "none")
                        .externalAuthorId(hardcoverAuthorId != null ? hardcoverAuthorId : "none")
                        .autoGrab(false)
                        .addedAt(LocalDateTime.now())
                        .build());
                watched++;
            } catch (Exception e) {
                log.error("Failed to watch author '{}': {}", author.getName(), e.getMessage());
            }
        }

        log.info("Watching authors: done — {} watched ({} with no Hardcover match, name-search only), {} checked", watched, noMatch, candidates.size());
        return CompletableFuture.completedFuture(new WatchAllResult(candidates.size(), watched, 0, noMatch));
    }

    public record CatalogBook(String externalBookId, String title, LocalDate releaseDate, boolean owned, Long bookId, List<String> languages, String imageUrl, String externalUrl, String provider, boolean wanted) {}

    private static String externalUrl(GraphQLResponse.BookWithEditions pb) {
        return pb.getSlug() != null ? "https://hardcover.app/books/" + pb.getSlug() : null;
    }

    public record WatchedAuthorSummary(Long id, Long authorId, String provider, boolean autoGrab, Integer missingCount, LocalDateTime missingCountCheckedAt) {}

    // Strips trailing "(French Edition)" / "(English Edition)" / etc. — a
    // Goodreads/Google Books convention that otherwise stops an owned book
    // ("La voisine d'à côté") from deduping against the same title tagged
    // with an edition suffix ("La voisine d'à côté (French Edition)"),
    // confirmed live on the Sandrine Arnaud case (18.08).
    private static final java.util.regex.Pattern EDITION_SUFFIX = java.util.regex.Pattern.compile("\\s*\\([a-z]+ edition\\)\\s*$", java.util.regex.Pattern.CASE_INSENSITIVE);

    // Strips a generic marketing subtitle ("La reine de la Baltique : roman")
    // that only one provider's edition carries — confirmed live (23.08) as
    // the cause of a real duplicate-WANTED bug: Hardcover's "La reine de la
    // Baltique : roman" and Google Books' bare "La Reine de la Baltique"
    // normalized to two different strings, so buildCatalog's per-call dedup
    // (catalogTitles) never caught them, and Sid could mark both "Attendu"
    // as what looked like the same book.
    private static final java.util.regex.Pattern MARKETING_SUBTITLE = java.util.regex.Pattern.compile(
            "\\s*:\\s*(a novel|a thriller|roman|novel|thriller)\\s*$", java.util.regex.Pattern.CASE_INSENSITIVE);

    // Curly/smart apostrophe variants a provider's raw title might use, all
    // folded to a plain "'" before comparison — same duplicate-WANTED bug
    // class as EDITION_SUFFIX/MARKETING_SUBTITLE above, confirmed live
    // (30.08): "Ce que ma mère m’a fait" (Readest-origin WANTED
    // candidate, U+2019 RIGHT SINGLE QUOTATION MARK) vs "Ce que ma mère
    // m'a fait" (already-owned book_metadata row, added 27.08, plain
    // U+0027 apostrophe) never matched in reconcileWantedAgainstOwnership,
    // so the WANTED row survived and the nightly auto-grab re-downloaded a
    // book Sid already had, obtained outside the grabBook()->Bookdrop path.
    private static final java.util.regex.Pattern APOSTROPHE_VARIANTS = java.util.regex.Pattern.compile(
            "[‘’ʼ`]");

    private static String normalizeTitle(String title) {
        if (title == null) return "";
        return APOSTROPHE_VARIANTS.matcher(cleanTitleForSearch(title).toLowerCase()).replaceAll("'")
                .replaceAll("\\s+", " ");
    }

    // Strips the same provider-metadata noise (edition suffix, marketing
    // subtitle) from the title actually sent to Prowlarr's search endpoint
    // (grabBook) — until now the raw title went out unchecked (confirmed by
    // reading ProwlarrService.searchBooks/grabBook, 23.08, Sid asked whether
    // this was already handled — it wasn't). Case/accents are left alone:
    // this only feeds a free-text search query, not a dedup key, so there's
    // no reason to lowercase it — most indexers are case-insensitive anyway,
    // and keeping the original casing makes the Prowlarr query log readable.
    private static String cleanTitleForSearch(String title) {
        if (title == null) return "";
        String stripped = EDITION_SUFFIX.matcher(title).replaceAll("");
        stripped = MARKETING_SUBTITLE.matcher(stripped).replaceAll("");
        return stripped.trim();
    }

    private static List<String> extractLanguages(GraphQLResponse.BookWithEditions pb) {
        if (pb.getEditions() == null) return List.of();
        return pb.getEditions().stream()
                .map(GraphQLResponse.Edition::getLanguage)
                .filter(java.util.Objects::nonNull)
                .map(GraphQLResponse.Language::getCode2)
                .filter(java.util.Objects::nonNull)
                .distinct()
                .toList();
    }

    public Optional<WatchedAuthorSummary> getByAuthorId(Long authorId) {
        return watchedAuthorRepository.findByAuthorId(authorId)
                .map(wa -> new WatchedAuthorSummary(wa.getId(), authorId, wa.getProvider(), wa.isAutoGrab(), wa.getMissingCount(), wa.getMissingCountCheckedAt()));
    }

    @Transactional
    public WatchedAuthorSummary setAutoGrab(Long watchedAuthorId, boolean enabled) {
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findById(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));
        watchedAuthor.setAutoGrab(enabled);
        watchedAuthorRepository.save(watchedAuthor);
        return new WatchedAuthorSummary(watchedAuthor.getId(), watchedAuthor.getAuthor().getId(), watchedAuthor.getProvider(),
                watchedAuthor.isAutoGrab(), watchedAuthor.getMissingCount(), watchedAuthor.getMissingCountCheckedAt());
    }

    /**
     * Manual on-demand equivalent of one iteration of watchAllUnwatchedAuthors
     * — step 5 of the books-migration plan (18.08): a "Suivre cet auteur"
     * button for authors the bulk pass didn't cover yet (added after the
     * fact, or previously skipped — though nothing is skipped anymore, see
     * watchAllUnwatchedAuthors' "none" sentinel). Single Hardcover call, so
     * safe to run synchronously on the calling request thread — no bulk-loop
     * virtual-thread-pinning risk here.
     */
    @Transactional
    public WatchedAuthorSummary watchAuthor(Long authorId) {
        if (watchedAuthorRepository.existsByAuthorId(authorId)) {
            throw new IllegalStateException("Author is already watched: " + authorId);
        }
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> new IllegalArgumentException("Author not found: " + authorId));

        List<GraphQLResponse.Hit> hits = hardcoverBookSearchService.searchAuthors(author.getName());
        GraphQLResponse.Hit best = hits.isEmpty() ? null : hits.getFirst();
        String hardcoverAuthorId = best != null && best.getDocument() != null ? best.getDocument().getId() : null;

        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.save(WatchedAuthorEntity.builder()
                .author(author)
                .provider(hardcoverAuthorId != null ? "hardcover" : "none")
                .externalAuthorId(hardcoverAuthorId != null ? hardcoverAuthorId : "none")
                .autoGrab(false)
                .addedAt(LocalDateTime.now())
                .build());

        return new WatchedAuthorSummary(watchedAuthor.getId(), authorId, watchedAuthor.getProvider(),
                watchedAuthor.isAutoGrab(), watchedAuthor.getMissingCount(), watchedAuthor.getMissingCountCheckedAt());
    }

    /**
     * Stops watching an author — cascades to its release-candidate rows
     * (dismissed/queued history) via the FK's ON DELETE CASCADE, same as
     * Sofa's equivalent "unwatch" feature Sid asked for earlier this
     * session.
     */
    @Transactional
    public void unwatchAuthor(Long watchedAuthorId) {
        if (!watchedAuthorRepository.existsById(watchedAuthorId)) {
            throw new IllegalArgumentException("Watched author not found: " + watchedAuthorId);
        }
        watchedAuthorRepository.deleteById(watchedAuthorId);
    }

    /**
     * Full catalog + ownership status for a watched author, direct-DB
     * version of Sofa's getAuthorCatalogWithStatus. Owned Grimmory books the
     * provider catalog doesn't know about at all are still included as
     * synthetic "owned" entries (id prefixed "gm-") — same fix as tonight's
     * Sofa work (Sandrine Arnaud case), except here it's the natural
     * behavior rather than a patch, since Grimmory's own book table is
     * queried directly instead of bridged from a separate app. Nothing is
     * language-filtered here — every provider edition's language is exposed
     * per book so the UI can show it, per Sid's call (17-18.08): hide
     * nothing automatically, let the future reject/override step (3) do
     * per-book decisions instead of guessing.
     */
    public List<CatalogBook> getCatalog(Long watchedAuthorId) {
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findByIdWithBooks(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));
        return buildCatalog(watchedAuthor);
    }

    /**
     * Merges Hardcover (the watched-author's primary, ID-anchored provider)
     * with four name-searched providers — Google Books, Goodreads, Open
     * Library, BnF SRU (added 18.08, step 2.4 of the books-migration
     * priority list — French legal-deposit translations the other three
     * routinely miss) — added per Sid's call (18.08) after she noticed real
     * coverage gaps in practice: Hardcover had zero books for one author
     * where Goodreads alone had 4. None of the four has Hardcover's "fetch
     * full bibliography by stable author ID" shape (Google Books has no
     * author-ID concept at all; Goodreads' autocomplete endpoint does carry
     * a real numeric author id, used here to filter hits down to the right
     * person, but there's no "list everything by this id" endpoint, only
     * search-by-name; Open Library has stable author keys and a real
     * works-by-author endpoint; BnF SRU is a free-text author search with no
     * stable id at all, self-filtered by exact reconstructed-name match —
     * see {@link org.booklore.service.bnf.BnfSruService}). So Hardcover
     * stays the sole persistent "watch" identity (author_id/
     * external_author_id) for now — the other four are re-searched by name
     * on every catalog build rather than tracked long-term, which is fine
     * since they only need to fill gaps, not anchor the nightly cron (step
     * 6).
     */
    private List<CatalogBook> buildCatalog(WatchedAuthorEntity watchedAuthor) {
        String authorName = watchedAuthor.getAuthor().getName();

        Map<String, BookMetadataEntity> ownedByNormalizedTitle = watchedAuthor.getAuthor().getBookMetadataEntityList().stream()
                .collect(Collectors.toMap(bm -> normalizeTitle(bm.getTitle()), Function.identity(), (a, b) -> a));

        List<AuthorReleaseCandidateEntity> candidates = releaseCandidateRepository.findByWatchedAuthorId(watchedAuthor.getId());
        Set<String> dismissedExternalIds = candidates.stream()
                .filter(c -> c.getStatus() == AuthorReleaseCandidateEntity.Status.DISMISSED)
                .map(AuthorReleaseCandidateEntity::getExternalBookId)
                .collect(Collectors.toSet());
        Set<String> wantedExternalIds = candidates.stream()
                .filter(c -> c.getStatus() == AuthorReleaseCandidateEntity.Status.WANTED)
                .map(AuthorReleaseCandidateEntity::getExternalBookId)
                .collect(Collectors.toSet());

        List<CatalogBook> result = new ArrayList<>();
        Set<String> catalogTitles = new HashSet<>();

        log.info("buildCatalog[{}]: starting Hardcover section", authorName);
        if ("hardcover".equals(watchedAuthor.getProvider())) {
            List<GraphQLResponse.BookWithEditions> hardcoverBooks =
                    hardcoverBookSearchService.getBooksByAuthorId(Integer.parseInt(watchedAuthor.getExternalAuthorId()));
            for (GraphQLResponse.BookWithEditions pb : hardcoverBooks) {
                LocalDate releaseDate = null;
                if (pb.getReleaseDate() != null) {
                    try {
                        releaseDate = LocalDate.parse(pb.getReleaseDate());
                    } catch (DateTimeParseException ignored) {
                        // leave null — some Hardcover release dates are year-only or malformed
                    }
                }
                addCandidate(result, catalogTitles, ownedByNormalizedTitle, dismissedExternalIds, wantedExternalIds,
                        String.valueOf(pb.getId()), pb.getTitle(), releaseDate, extractLanguages(pb),
                        pb.getImage() != null ? pb.getImage().getUrl() : null, externalUrl(pb), "hardcover");
            }
        }

        log.info("buildCatalog[{}]: starting Google Books section", authorName);
        try {
            for (BookMetadata bm : googleParser.getMetadataListByTerm("inauthor:\"" + authorName + "\"")) {
                if (bm.getAuthors() == null || bm.getAuthors().stream().noneMatch(a -> normalizeTitle(a).equals(normalizeTitle(authorName)))) {
                    continue;
                }
                addCandidate(result, catalogTitles, ownedByNormalizedTitle, dismissedExternalIds, wantedExternalIds,
                        "gb-" + bm.getGoogleId(), bm.getTitle(), bm.getPublishedDate(),
                        bm.getLanguage() != null ? List.of(bm.getLanguage()) : List.of(),
                        bm.getThumbnailUrl(), bm.getExternalUrl(), "google");
            }
        } catch (Exception e) {
            log.error("Google Books catalog merge failed for '{}': {}", authorName, e.getMessage());
        }

        log.info("buildCatalog[{}]: starting Goodreads section", authorName);
        try {
            for (GoodreadsAuthorHit hit : goodreadsAuthorSearchService.searchByAuthorName(authorName)) {
                addCandidate(result, catalogTitles, ownedByNormalizedTitle, dismissedExternalIds, wantedExternalIds,
                        "gr-" + hit.bookId(), hit.title(), null, List.of(), hit.imageUrl(),
                        "https://www.goodreads.com/book/show/" + hit.bookId(), "goodreads");
            }
        } catch (Exception e) {
            log.error("Goodreads catalog merge failed for '{}': {}", authorName, e.getMessage());
        }

        log.info("buildCatalog[{}]: starting Open Library section", authorName);
        try {
            openLibraryService.findAuthorKey(authorName).ifPresent(key -> {
                for (OpenLibraryWork work : openLibraryService.getWorksByAuthor(key)) {
                    addCandidate(result, catalogTitles, ownedByNormalizedTitle, dismissedExternalIds, wantedExternalIds,
                            "ol-" + work.key(), work.title(), null, List.of(), work.coverUrl(),
                            "https://openlibrary.org" + work.key(), "openlibrary");
                }
            });
        } catch (Exception e) {
            log.error("Open Library catalog merge failed for '{}': {}", authorName, e.getMessage());
        }

        log.info("buildCatalog[{}]: starting BnF SRU section", authorName);
        try {
            for (BnfBook book : bnfSruService.searchByAuthor(authorName)) {
                addCandidate(result, catalogTitles, ownedByNormalizedTitle, dismissedExternalIds, wantedExternalIds,
                        "bnf-" + book.arkId(), book.title(), book.releaseDate(), List.of("fr"),
                        null, "https://catalogue.bnf.fr/" + book.arkId(), "bnf");
            }
        } catch (Exception e) {
            log.error("BnF catalog merge failed for '{}': {}", authorName, e.getMessage());
        }

        log.info("buildCatalog[{}]: done, {} entries", authorName, result.size());
        for (Map.Entry<String, BookMetadataEntity> entry : ownedByNormalizedTitle.entrySet()) {
            if (catalogTitles.contains(entry.getKey())) continue;
            BookMetadataEntity bm = entry.getValue();
            result.add(new CatalogBook("gm-" + bm.getBookId(), bm.getTitle(), bm.getPublishedDate(), true, bm.getBookId(), List.of(), null, null, "grimmory", false));
        }

        return result;
    }

    private void addCandidate(List<CatalogBook> result, Set<String> catalogTitles,
                               Map<String, BookMetadataEntity> ownedByNormalizedTitle, Set<String> dismissedExternalIds,
                               Set<String> wantedExternalIds,
                               String externalId, String title, LocalDate releaseDate, List<String> languages,
                               String imageUrl, String externalUrl, String provider) {
        if (title == null || title.isBlank()) return;
        String normalized = normalizeTitle(title);
        if (catalogTitles.contains(normalized)) return;
        catalogTitles.add(normalized);

        BookMetadataEntity owned = ownedByNormalizedTitle.get(normalized);
        boolean isOwned = owned != null;
        if (!isOwned && dismissedExternalIds.contains(externalId)) return;

        result.add(new CatalogBook(externalId, title, releaseDate, isOwned, isOwned ? owned.getBookId() : null,
                languages, imageUrl, externalUrl, provider, wantedExternalIds.contains(externalId)));
    }

    /**
     * Marks a missing book as dismissed (Sid's "rejeté" feature, Meelo-style
     * — mainly for foreign-language editions Hardcover doesn't distinguish
     * well). Reuses author_release_candidate rather than a separate
     * rejections table like Sofa had — one row per (watchedAuthor,
     * externalBookId), upserted to DISMISSED. Decrements the cached
     * missing-count locally instead of re-hitting Hardcover, since dismissing
     * one book deterministically removes exactly one from the count.
     */
    @Transactional
    public void dismissCandidate(Long watchedAuthorId, String externalBookId, String title, LocalDate releaseDate) {
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findById(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));

        AuthorReleaseCandidateEntity candidate = releaseCandidateRepository
                .findByWatchedAuthorIdAndExternalBookId(watchedAuthorId, externalBookId)
                .orElseGet(() -> AuthorReleaseCandidateEntity.builder()
                        .watchedAuthor(watchedAuthor)
                        .externalBookId(externalBookId)
                        .createdAt(LocalDateTime.now())
                        .build());

        boolean wasAlreadyDismissed = candidate.getStatus() == AuthorReleaseCandidateEntity.Status.DISMISSED;
        candidate.setTitle(title);
        candidate.setReleaseDate(releaseDate);
        candidate.setStatus(AuthorReleaseCandidateEntity.Status.DISMISSED);
        candidate.setUpdatedAt(LocalDateTime.now());
        releaseCandidateRepository.save(candidate);

        if (!wasAlreadyDismissed && watchedAuthor.getMissingCount() != null && watchedAuthor.getMissingCount() > 0) {
            watchedAuthor.setMissingCount(watchedAuthor.getMissingCount() - 1);
            watchedAuthorRepository.save(watchedAuthor);
        }
    }

    /**
     * Batch-refreshes the cached missing-book count for every watched
     * author, so the author browser cards (Sid's call, 17-18.08: show it on
     * the list, not buried in a tab) can display a "N manquants" badge
     * without hitting Hardcover once per card render. Same async/platform-
     * thread pattern as watchAllUnwatchedAuthors, for the same reason: a
     * ~109-request rate-limited loop must not run on a Tomcat virtual
     * thread. Each author's catalog build + count update commits on its own
     * short read-write pass instead of one long transaction.
     */
    @Async("taskExecutor")
    public void refreshAllMissingCounts() {
        List<WatchedAuthorEntity> watchedAuthors = watchedAuthorRepository.findAll();
        log.info("Refreshing missing-book counts for {} watched authors", watchedAuthors.size());
        int updated = 0;
        for (WatchedAuthorEntity watchedAuthor : watchedAuthors) {
            try {
                refreshMissingCount(watchedAuthor.getId());
                updated++;
            } catch (Exception e) {
                log.error("Failed to refresh missing count for watched author {}: {}", watchedAuthor.getId(), e.getMessage());
            }
        }
        log.info("Refreshing missing-book counts: done — {}/{} updated", updated, watchedAuthors.size());
    }

    public void refreshMissingCount(Long watchedAuthorId) {
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findByIdWithBooks(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));
        List<CatalogBook> catalog = buildCatalog(watchedAuthor);
        int missing = (int) catalog.stream().filter(b -> !b.owned()).count();
        watchedAuthor.setMissingCount(missing);
        watchedAuthor.setMissingCountCheckedAt(LocalDateTime.now());
        watchedAuthorRepository.save(watchedAuthor);
    }

    public enum GrabStatus { QUEUED, NO_MATCH }

    // candidates: only populated on NO_MATCH (28.08, Sid) — a small,
    // title-anchored window of Prowlarr results for her to pick from
    // manually instead of the strict auto-match's dead end. See
    // ProwlarrService.findCandidates's own doc comment.
    public record GrabResult(GrabStatus status, String matchedTitle, String matchedIndexer,
                              List<ProwlarrSearchResult> candidates) {}

    /**
     * On-demand Prowlarr search + grab for one missing book, triggered from
     * the "Télécharger" button on a missing-book card — step 4 of the
     * books-migration plan. Provider-agnostic: searches Prowlarr by title +
     * author name (not by Hardcover's external ID, which Prowlarr indexers
     * don't know about), same as Sofa's searchAndGrabMissingBook. Records a
     * QUEUED release-candidate row on success so a future "already queued"
     * indicator has something to read (nightly auto-grab, step 6, will
     * reuse the same row).
     */
    @Transactional
    public GrabResult grabBook(Long watchedAuthorId, String externalBookId, String title) {
        // findByIdWithBooks (eager-fetches `author`), not plain findById —
        // grabBook is called via self-invocation from runNightlyAutoGrab
        // (same class), which bypasses the @Transactional proxy, so
        // watchedAuthor.getAuthor() below would otherwise be a lazy load
        // outside any session. Confirmed live (18.08): the first real
        // Attendu-shelf cron run threw exactly that LazyInitializationException.
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findByIdWithBooks(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));
        String authorName = watchedAuthor.getAuthor().getName();

        // 26.08, Sid — real blocker found live: searching "<author> <title>"
        // combined returned nothing from Prowlarr's indexers for releases
        // that a plain title-only search found immediately (confirmed
        // directly in Prowlarr's own UI, same indexer — "Thorkael Morra Ce
        // que ma mère m'a fait" found nothing, "Ce que ma mère m'a fait"
        // alone found it). Indexer search engines match the query against
        // real release filenames, which rarely repeat the full author name
        // verbatim next to a differently-punctuated title — cramming both
        // into one query hurts recall for no safety benefit, since
        // findBestMatch already verifies the author name is present in the
        // candidate titles afterward. Broad query, precise filter — not the
        // other way around.
        List<ProwlarrSearchResult> results = prowlarrService.searchBooks(cleanTitleForSearch(title));
        Optional<ProwlarrSearchResult> match = prowlarrService.findBestMatch(results, title, authorName);

        if (match.isEmpty()) {
            List<ProwlarrSearchResult> candidates = prowlarrService.findCandidates(results, title, CANDIDATE_WINDOW);
            return new GrabResult(GrabStatus.NO_MATCH, null, null, candidates);
        }

        prowlarrService.grabRelease(match.get());
        recordQueued(watchedAuthor, externalBookId, title);
        return new GrabResult(GrabStatus.QUEUED, match.get().getTitle(), match.get().getIndexer(), null);
    }

    /**
     * Manual counterpart of grabBook (28.08, Sid) — grabs whichever release
     * she picked herself from GrabResult.candidates instead of the auto
     * match, when the conservative rule above found nothing. Trusts the
     * frontend's guid/indexerId (came straight from a search this same
     * session ran) rather than re-searching Prowlarr.
     */
    @Transactional
    public GrabResult grabCandidate(Long watchedAuthorId, String externalBookId, String title, ProwlarrSearchResult chosen) {
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findByIdWithBooks(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));

        prowlarrService.grabRelease(chosen);
        recordQueued(watchedAuthor, externalBookId, title);
        return new GrabResult(GrabStatus.QUEUED, chosen.getTitle(), chosen.getIndexer(), null);
    }

    /**
     * 28.08, Sid — "un moyen que je puisse modifier le nom de la recherche":
     * lets her retype the Prowlarr query by hand from the candidates dialog
     * when the auto-cleaned title still doesn't find anything (long
     * marketing subtitles the regex-based cleanup doesn't fully strip —
     * confirmed live on multiple books, not an edge case). No title-
     * anchoring here, unlike findCandidates — she's typing the query
     * herself now, trust it directly.
     */
    public List<ProwlarrSearchResult> searchProwlarr(String query) {
        return prowlarrService.searchRanked(query, CANDIDATE_WINDOW);
    }

    private void recordQueued(WatchedAuthorEntity watchedAuthor, String externalBookId, String title) {
        AuthorReleaseCandidateEntity candidate = releaseCandidateRepository
                .findByWatchedAuthorIdAndExternalBookId(watchedAuthor.getId(), externalBookId)
                .orElseGet(() -> AuthorReleaseCandidateEntity.builder()
                        .watchedAuthor(watchedAuthor)
                        .externalBookId(externalBookId)
                        .createdAt(LocalDateTime.now())
                        .build());
        candidate.setTitle(title);
        candidate.setStatus(AuthorReleaseCandidateEntity.Status.QUEUED);
        candidate.setUpdatedAt(LocalDateTime.now());
        releaseCandidateRepository.save(candidate);
    }

    public record WantedBook(Long watchedAuthorId, String authorName, String externalBookId, String title, LocalDate releaseDate) {}

    /**
     * Marks (or unmarks) a missing book as WANTED — the "★ Attendu" toggle,
     * step 6 redesign (18.08): Sid pointed out the original design (search
     * everything not yet dismissed, every night) meant hundreds of wasted
     * Prowlarr searches on noisy catalogs until every duplicate/edition was
     * manually rejected — backwards from how Sonarr works. Opt-in per book
     * instead: only WANTED books are ever searched by the nightly cron.
     * Un-wanting just deletes the candidate row — no other state to
     * preserve for a book that was never dismissed or grabbed.
     */
    @Transactional
    public void setWanted(Long watchedAuthorId, String externalBookId, String title, LocalDate releaseDate, boolean wanted) {
        WatchedAuthorEntity watchedAuthor = watchedAuthorRepository.findById(watchedAuthorId)
                .orElseThrow(() -> new IllegalArgumentException("Watched author not found: " + watchedAuthorId));

        Optional<AuthorReleaseCandidateEntity> existing = releaseCandidateRepository
                .findByWatchedAuthorIdAndExternalBookId(watchedAuthorId, externalBookId);

        if (!wanted) {
            existing.ifPresent(c -> {
                if (c.getStatus() == AuthorReleaseCandidateEntity.Status.WANTED) {
                    releaseCandidateRepository.delete(c);
                }
            });
            return;
        }

        AuthorReleaseCandidateEntity candidate = existing.orElseGet(() -> AuthorReleaseCandidateEntity.builder()
                .watchedAuthor(watchedAuthor)
                .externalBookId(externalBookId)
                .createdAt(LocalDateTime.now())
                .build());
        candidate.setTitle(title);
        candidate.setReleaseDate(releaseDate);
        candidate.setStatus(AuthorReleaseCandidateEntity.Status.WANTED);
        candidate.setUpdatedAt(LocalDateTime.now());
        releaseCandidateRepository.save(candidate);
    }

    /** The "Attendu" shelf — every book currently marked WANTED, across all authors. */
    @Transactional
    public List<WantedBook> getWantedBooks() {
        List<AuthorReleaseCandidateEntity> wanted = reconcileWantedAgainstOwnership(
                releaseCandidateRepository.findByStatusWithAuthor(AuthorReleaseCandidateEntity.Status.WANTED));
        return wanted.stream()
                .map(c -> new WantedBook(c.getWatchedAuthor().getId(), c.getWatchedAuthor().getAuthor().getName(),
                        c.getExternalBookId(), c.getTitle(), c.getReleaseDate()))
                .toList();
    }

    /**
     * Self-heals the Attendu shelf against books that arrived through a
     * route other than this service's own grabBook()->Bookdrop pipeline — a
     * sibling WANTED row for the same book under a different provider (see
     * normalizeTitle's MARKETING_SUBTITLE fix), a manual drop, or Readest's
     * independent search/download chain. None of those paths ever touch
     * AuthorReleaseCandidateEntity, so without this check a WANTED row
     * stays WANTED forever even after its book is owned — confirmed live
     * (23.08): Viveca Sten "La reine de la Baltique : roman" (Hardcover,
     * candidate 679) sat in Attendu for days after "La Reine de la
     * Baltique" (Google Books, candidate 683) was grabbed and downloaded
     * under a different external ID.
     */
    private List<AuthorReleaseCandidateEntity> reconcileWantedAgainstOwnership(List<AuthorReleaseCandidateEntity> wanted) {
        List<AuthorReleaseCandidateEntity> stillWanted = new ArrayList<>();
        for (AuthorReleaseCandidateEntity candidate : wanted) {
            String normalized = normalizeTitle(candidate.getTitle());
            boolean owned = candidate.getWatchedAuthor().getAuthor().getBookMetadataEntityList().stream()
                    .anyMatch(bm -> normalizeTitle(bm.getTitle()).equals(normalized));
            if (owned) {
                log.info("Attendu reconcile: '{}' already owned, clearing WANTED candidate {}", candidate.getTitle(), candidate.getId());
                releaseCandidateRepository.delete(candidate);
            } else {
                stillWanted.add(candidate);
            }
        }
        return stillWanted;
    }

    public record AutoGrabResult(int booksChecked, int booksGrabbed, int booksNoMatch) {}

    /**
     * Nightly auto-grab (step 6, books-migration plan, redesigned 18.08) —
     * only ever touches the WANTED shelf, never the full missing-books
     * catalog. Stays WANTED (not moved to any other status) after a failed
     * match, so it's retried automatically next time a release might exist —
     * only a successful grab (→ QUEUED) or an explicit un-want/dismiss stops
     * it from being searched again.
     */
    @Async("taskExecutor")
    @Transactional
    public CompletableFuture<AutoGrabResult> runNightlyAutoGrab() {
        List<AuthorReleaseCandidateEntity> wanted = reconcileWantedAgainstOwnership(
                releaseCandidateRepository.findByStatusWithAuthor(AuthorReleaseCandidateEntity.Status.WANTED));
        log.info("Nightly auto-grab: {} books on the Attendu shelf", wanted.size());

        int grabbed = 0;
        int noMatch = 0;

        for (AuthorReleaseCandidateEntity candidate : wanted) {
            try {
                Long watchedAuthorId = candidate.getWatchedAuthor().getId();
                log.info("Nightly auto-grab: searching Prowlarr for '{}'", candidate.getTitle());
                GrabResult result = grabBook(watchedAuthorId, candidate.getExternalBookId(), candidate.getTitle());
                log.info("Nightly auto-grab: Prowlarr search for '{}' returned {}", candidate.getTitle(), result.status());
                if (result.status() == GrabStatus.QUEUED) {
                    grabbed++;
                } else {
                    noMatch++;
                }
            } catch (Exception e) {
                log.error("Nightly auto-grab failed for '{}': {}", candidate.getTitle(), e.getMessage());
            }
        }

        log.info("Nightly auto-grab: done — {} checked, {} grabbed, {} no match", wanted.size(), grabbed, noMatch);
        return CompletableFuture.completedFuture(new AutoGrabResult(wanted.size(), grabbed, noMatch));
    }
}
