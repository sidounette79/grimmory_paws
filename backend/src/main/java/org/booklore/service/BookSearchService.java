package org.booklore.service;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.model.dto.BookMetadata;
import org.booklore.model.entity.AuthorEntity;
import org.booklore.model.entity.AuthorReleaseCandidateEntity;
import org.booklore.model.entity.WatchedAuthorEntity;
import org.booklore.repository.AuthorReleaseCandidateRepository;
import org.booklore.repository.AuthorRepository;
import org.booklore.repository.WatchedAuthorRepository;
import org.booklore.service.browse.BookBrowseService;
import org.booklore.service.goodreads.GoodreadsAuthorHit;
import org.booklore.service.goodreads.GoodreadsAuthorSearchService;
import org.booklore.service.metadata.parser.GoogleParser;
import org.booklore.service.metadata.parser.hardcover.GraphQLResponse;
import org.booklore.service.metadata.parser.hardcover.HardcoverBookSearchService;
import org.booklore.service.openlibrary.OpenLibraryBookHit;
import org.booklore.service.openlibrary.OpenLibraryService;
import org.booklore.service.openlibrary.OpenLibraryWork;
import org.booklore.service.prowlarr.ProwlarrSearchResult;
import org.booklore.service.prowlarr.ProwlarrService;
import org.booklore.util.AuthorNameFormat;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * General-purpose, stateless book/author search across the same four
 * providers as the watched-authors merge (Hardcover, Google Books,
 * Goodreads, Open Library) — step 7 of the books-migration plan (18.08),
 * built for Readest's search bar ("Ajouter" on any result). Deliberately
 * independent of WatchedAuthorService: no watched_author row is created or
 * required — per Sid's call, "Ajouter" just searches Prowlarr and grabs that
 * one book, it doesn't start tracking the author. Every result is also
 * cross-checked against Grimmory's own library (BookBrowseService) so a book
 * already owned shows as such instead of an "Ajouter" button — deliberately
 * includes already-read books (BookBrowseService's default search isn't
 * scoped to Readest's "hide already read" preference, which is a Readest-
 * side display filter, not a Grimmory-side data restriction).
 */
@Slf4j
@Service
@AllArgsConstructor
public class BookSearchService {

    private final HardcoverBookSearchService hardcoverBookSearchService;
    private final GoogleParser googleParser;
    private final GoodreadsAuthorSearchService goodreadsAuthorSearchService;
    private final OpenLibraryService openLibraryService;
    private final ProwlarrService prowlarrService;
    private final BookBrowseService bookBrowseService;
    private final AuthorRepository authorRepository;
    private final WatchedAuthorRepository watchedAuthorRepository;
    private final AuthorReleaseCandidateRepository releaseCandidateRepository;

    public record BookSearchResult(String provider, String externalId, String title, String authorName,
                                    LocalDate releaseDate, String imageUrl, String externalUrl,
                                    boolean ownedInGrimmory) {}

    public record GrabResult(boolean queued, String matchedTitle, String matchedIndexer, boolean addedToWanted) {}

    private static String normalizeTitle(String title) {
        return title == null ? "" : title.toLowerCase().trim().replaceAll("\\s+", " ");
    }

    private boolean isOwned(String title) {
        try {
            return !bookBrowseService.findAllIds(null, null, null, title).isEmpty();
        } catch (Exception e) {
            log.error("Grimmory ownership check failed for '{}': {}", title, e.getMessage());
            return false;
        }
    }

    public List<BookSearchResult> searchByTitle(String title) {
        List<BookSearchResult> results = new ArrayList<>();
        Set<String> seenTitles = new HashSet<>();

        try {
            for (GraphQLResponse.Hit hit : hardcoverBookSearchService.searchBooks(title)) {
                GraphQLResponse.Document doc = hit.getDocument();
                if (doc == null || doc.getTitle() == null) continue;
                addResult(results, seenTitles, "hardcover", doc.getId(), doc.getTitle(), firstAuthor(doc.getAuthorNames()),
                        parseDate(doc.getReleaseDate()), doc.getImage() != null ? doc.getImage().getUrl() : null,
                        doc.getSlug() != null ? "https://hardcover.app/books/" + doc.getSlug() : null);
            }
        } catch (Exception e) {
            log.error("Hardcover title search failed for '{}': {}", title, e.getMessage());
        }

        try {
            for (BookMetadata bm : googleParser.getMetadataListByTerm("intitle:\"" + title + "\"")) {
                if (bm.getTitle() == null) continue;
                String author = bm.getAuthors() != null && !bm.getAuthors().isEmpty() ? bm.getAuthors().getFirst() : null;
                addResult(results, seenTitles, "google", bm.getGoogleId(), bm.getTitle(), author,
                        bm.getPublishedDate(), bm.getThumbnailUrl(), bm.getExternalUrl());
            }
        } catch (Exception e) {
            log.error("Google Books title search failed for '{}': {}", title, e.getMessage());
        }

        try {
            for (GoodreadsAuthorHit hit : goodreadsAuthorSearchService.searchByTitle(title)) {
                addResult(results, seenTitles, "goodreads", hit.bookId(), hit.title(), hit.authorName(),
                        null, hit.imageUrl(), "https://www.goodreads.com/book/show/" + hit.bookId());
            }
        } catch (Exception e) {
            log.error("Goodreads title search failed for '{}': {}", title, e.getMessage());
        }

        try {
            for (OpenLibraryBookHit hit : openLibraryService.searchByTitle(title)) {
                LocalDate releaseDate = hit.firstPublishYear() != null ? LocalDate.of(hit.firstPublishYear(), 1, 1) : null;
                addResult(results, seenTitles, "openlibrary", hit.key(), hit.title(), hit.authorName(),
                        releaseDate, hit.coverUrl(), "https://openlibrary.org" + hit.key());
            }
        } catch (Exception e) {
            log.error("Open Library title search failed for '{}': {}", title, e.getMessage());
        }

        return results;
    }

    /**
     * "Search by author, see their books, pick one" (Sid's secondary search
     * mode, 18.08) — each provider best-effort-resolves the author by name
     * (same convention as the watched-authors merge) then returns their
     * bibliography. No ownership anchor in Grimmory's author table needed —
     * this works even for an author Grimmory has never heard of.
     */
    public List<BookSearchResult> searchByAuthor(String authorName) {
        List<BookSearchResult> results = new ArrayList<>();
        Set<String> seenTitles = new HashSet<>();

        try {
            List<GraphQLResponse.Hit> authorHits = hardcoverBookSearchService.searchAuthors(authorName);
            if (!authorHits.isEmpty() && authorHits.getFirst().getDocument() != null) {
                int hardcoverAuthorId = Integer.parseInt(authorHits.getFirst().getDocument().getId());
                for (GraphQLResponse.BookWithEditions pb : hardcoverBookSearchService.getBooksByAuthorId(hardcoverAuthorId)) {
                    if (pb.getTitle() == null) continue;
                    addResult(results, seenTitles, "hardcover", String.valueOf(pb.getId()), pb.getTitle(), authorName,
                            parseDate(pb.getReleaseDate()), pb.getImage() != null ? pb.getImage().getUrl() : null,
                            pb.getSlug() != null ? "https://hardcover.app/books/" + pb.getSlug() : null);
                }
            }
        } catch (Exception e) {
            log.error("Hardcover author search failed for '{}': {}", authorName, e.getMessage());
        }

        try {
            for (BookMetadata bm : googleParser.getMetadataListByTerm("inauthor:\"" + authorName + "\"")) {
                if (bm.getTitle() == null) continue;
                if (bm.getAuthors() == null || bm.getAuthors().stream().noneMatch(a -> normalizeTitle(a).equals(normalizeTitle(authorName)))) {
                    continue;
                }
                addResult(results, seenTitles, "google", bm.getGoogleId(), bm.getTitle(), authorName,
                        bm.getPublishedDate(), bm.getThumbnailUrl(), bm.getExternalUrl());
            }
        } catch (Exception e) {
            log.error("Google Books author search failed for '{}': {}", authorName, e.getMessage());
        }

        try {
            for (GoodreadsAuthorHit hit : goodreadsAuthorSearchService.searchByAuthorName(authorName)) {
                addResult(results, seenTitles, "goodreads", hit.bookId(), hit.title(), hit.authorName() != null ? hit.authorName() : authorName,
                        null, hit.imageUrl(), "https://www.goodreads.com/book/show/" + hit.bookId());
            }
        } catch (Exception e) {
            log.error("Goodreads author search failed for '{}': {}", authorName, e.getMessage());
        }

        try {
            Optional<String> authorKey = openLibraryService.findAuthorKey(authorName);
            if (authorKey.isPresent()) {
                for (OpenLibraryWork work : openLibraryService.getWorksByAuthor(authorKey.get())) {
                    addResult(results, seenTitles, "openlibrary", work.key(), work.title(), authorName,
                            null, work.coverUrl(), "https://openlibrary.org" + work.key());
                }
            }
        } catch (Exception e) {
            log.error("Open Library author search failed for '{}': {}", authorName, e.getMessage());
        }

        return results;
    }

    /**
     * "Ajouter" — searches Prowlarr for this exact title + author and grabs
     * the first conservative match (same French-preference heuristic as the
     * missing-books "Télécharger" button).
     *
     * 20.08 (Sid): no match used to just fail ("Introuvable — réessayer"),
     * a dead end for a request coming from someone who can't do anything
     * else about it (her mother, requesting books through Readest). Now
     * falls back to watch-and-want instead: find-or-create the Grimmory
     * author, find-or-create a watched_author for them (provider "none" —
     * same sentinel as an unmatched Hardcover author elsewhere in this
     * service, this isn't anchored to any provider), and mark this one book
     * WANTED. That's the exact same state a "★ Attendu" toggle produces on
     * the missing-books page, so it's picked up by the existing nightly
     * auto-grab cron (WatchedAuthorService.runNightlyAutoGrab, 03:17) and
     * visible on the "Attendu" shelf without her having to do anything.
     */
    @Transactional
    public GrabResult grabBook(String title, String authorName) {
        // 26.08, Sid — same fix as WatchedAuthorService.grabBook: combining
        // author+title into one query hurt recall against real indexer
        // release names (confirmed live against Prowlarr directly). Title
        // alone for the search, findBestMatch still verifies the author
        // name is present in the candidate afterward.
        List<ProwlarrSearchResult> results = prowlarrService.searchBooks(title);
        Optional<ProwlarrSearchResult> match = prowlarrService.findBestMatch(results, title, authorName);
        if (match.isPresent()) {
            prowlarrService.grabRelease(match.get());
            return new GrabResult(true, match.get().getTitle(), match.get().getIndexer(), false);
        }

        WatchedAuthorEntity watchedAuthor = findOrCreateWatchedAuthor(authorName);

        // Deterministic from the normalized title (not a random UUID) so a
        // second failed "Ajouter" on the same book updates the same
        // candidate row instead of piling up duplicates on the Attendu shelf.
        String externalBookId = "readest-" + normalizeTitle(title).replaceAll("[^a-z0-9]+", "-");
        AuthorReleaseCandidateEntity candidate = releaseCandidateRepository
                .findByWatchedAuthorIdAndExternalBookId(watchedAuthor.getId(), externalBookId)
                .orElseGet(() -> AuthorReleaseCandidateEntity.builder()
                        .watchedAuthor(watchedAuthor)
                        .externalBookId(externalBookId)
                        .createdAt(LocalDateTime.now())
                        .build());
        candidate.setTitle(title);
        candidate.setStatus(AuthorReleaseCandidateEntity.Status.WANTED);
        candidate.setUpdatedAt(LocalDateTime.now());
        releaseCandidateRepository.save(candidate);

        return new GrabResult(false, null, null, true);
    }

    private WatchedAuthorEntity findOrCreateWatchedAuthor(String authorName) {
        String normalizedAuthorName = AuthorNameFormat.toFirstLast(authorName);
        AuthorEntity author = authorRepository.findByNameIgnoreCase(normalizedAuthorName)
                .orElseGet(() -> authorRepository.save(AuthorEntity.builder().name(normalizedAuthorName).build()));

        return watchedAuthorRepository.findByAuthorId(author.getId())
                .orElseGet(() -> watchedAuthorRepository.save(WatchedAuthorEntity.builder()
                        .author(author)
                        .provider("none")
                        .externalAuthorId("none")
                        .autoGrab(false)
                        .addedAt(LocalDateTime.now())
                        .build()));
    }

    public record AddAuthorResult(boolean alreadyWatched, String authorName) {}

    /**
     * 28.08, Sid — "si le livre qu'on cherche n'est pas référencé, que
     * l'auteur se mette quand même dans Grimmory": a standalone way to watch
     * an author by name straight from the search UI, independent of any
     * specific book match. Same find-or-create + watch (provider "none") as
     * grabBook's own no-match fallback above, just without needing a failed
     * Prowlarr search first — for when she already knows the book itself
     * isn't referenced by any of the 4 metadata providers, so a title/author
     * search never even returns a result to click "Ajouter" on.
     */
    @Transactional
    public AddAuthorResult addAuthor(String authorName) {
        String normalizedAuthorName = AuthorNameFormat.toFirstLast(authorName);
        boolean alreadyWatched = authorRepository.findByNameIgnoreCase(normalizedAuthorName)
                .flatMap(a -> watchedAuthorRepository.findByAuthorId(a.getId()))
                .isPresent();
        findOrCreateWatchedAuthor(authorName);
        return new AddAuthorResult(alreadyWatched, normalizedAuthorName);
    }

    private void addResult(List<BookSearchResult> results, Set<String> seenTitles, String provider, String externalId,
                            String title, String authorName, LocalDate releaseDate, String imageUrl, String externalUrl) {
        if (title == null || title.isBlank() || externalId == null) return;
        String normalized = normalizeTitle(title);
        if (seenTitles.contains(normalized)) return;
        seenTitles.add(normalized);
        results.add(new BookSearchResult(provider, externalId, title, authorName, releaseDate, imageUrl, externalUrl, isOwned(title)));
    }

    private static String firstAuthor(Set<String> authorNames) {
        return authorNames != null && !authorNames.isEmpty() ? authorNames.iterator().next() : null;
    }

    private static LocalDate parseDate(String date) {
        if (date == null) return null;
        try {
            return LocalDate.parse(date);
        } catch (DateTimeParseException ignored) {
            return null;
        }
    }
}
