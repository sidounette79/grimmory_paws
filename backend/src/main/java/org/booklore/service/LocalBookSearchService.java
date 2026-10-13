package org.booklore.service;

import tools.jackson.databind.ObjectMapper;
import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.exception.ApiError;
import org.booklore.model.dto.BookMetadata;
import org.booklore.model.dto.request.BookdropFinalizeRequest;
import org.booklore.model.dto.response.BookdropFinalizeResult;
import org.booklore.model.entity.AuthorEntity;
import org.booklore.model.entity.BookMetadataEntity;
import org.booklore.model.entity.BookdropFileEntity;
import org.booklore.model.entity.LibraryEntity;
import org.booklore.repository.AuthorRepository;
import org.booklore.repository.BookMetadataRepository;
import org.booklore.repository.BookdropFileRepository;
import org.booklore.repository.LibraryRepository;
import org.booklore.service.bookdrop.BookDropService;
import org.booklore.util.TextMatching;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;

/**
 * "Chercher en local" for a missing book (18.08, mirrors the same feature
 * already built and verified working for Meelo's missing tracks). Grimmory
 * differs from Meelo in one key way: both places a matching file could be
 * "hiding" — the real library (`/books`) and the Bookdrop staging folder
 * (`/bookdrop`) — are already fully tracked in the DB (continuously scanned,
 * or captured row-by-row by BookdropMonitoringService), so this is a DB
 * search, not a filesystem walk like Meelo needed.
 *
 * Two candidate sources, two different meanings for "found it":
 *   - "library": the book is already fully imported, just filed under a
 *     title/author that didn't match — informational only, Sid dismisses
 *     the missing-book row herself with the existing reject button.
 *   - "bookdrop": the file was already downloaded but never finalized into
 *     the real library — actionable, {@link #finalizeBookdropCandidate}
 *     reuses the exact same finalize-import path as her manual Bookdrop
 *     review screen, with the metadata already fetched for that file.
 */
@Slf4j
@Service
@AllArgsConstructor
public class LocalBookSearchService {

    private final BookMetadataRepository bookMetadataRepository;
    private final BookdropFileRepository bookdropFileRepository;
    private final BookDropService bookDropService;
    private final LibraryRepository libraryRepository;
    private final AuthorRepository authorRepository;
    private final ObjectMapper objectMapper;

    public record LocalSearchCandidate(String source, Long id, String title, String author, String path) {}

    // Both loops below touch lazily-loaded state (BookMetadataEntity.authors,
    // a collection; BookdropFileEntity.fetchedMetadata, a lazy @Lob) that
    // Hibernate refuses to resolve once the session backing the repository
    // call has closed — confirmed live (18.08): the first real request threw
    // LazyInitializationException on both, not hypothetical.
    @Transactional
    public List<LocalSearchCandidate> search(String query) {
        List<LocalSearchCandidate> results = new ArrayList<>();
        if (TextMatching.squash(query).isBlank()) return results;

        for (BookMetadataEntity m : bookMetadataRepository.findAll()) {
            if (m.getTitle() == null || !TextMatching.squashedContainsEitherWay(m.getTitle(), query)) continue;
            String author = m.getAuthors() != null && !m.getAuthors().isEmpty()
                    ? m.getAuthors().get(0).getName() : null;
            results.add(new LocalSearchCandidate("library", m.getBookId(), m.getTitle(), author, null));
        }

        for (BookdropFileEntity f : bookdropFileRepository.findAllByStatus(BookdropFileEntity.Status.PENDING_REVIEW, Pageable.unpaged())) {
            BookMetadata parsed = parseMetadata(f);
            String title = parsed != null && parsed.getTitle() != null ? parsed.getTitle() : f.getFileName();
            String author = parsed != null && parsed.getAuthors() != null && !parsed.getAuthors().isEmpty()
                    ? parsed.getAuthors().getFirst() : null;
            if (!TextMatching.squashedContainsEitherWay(title, query) && !TextMatching.squashedContainsEitherWay(f.getFileName(), query)) continue;
            results.add(new LocalSearchCandidate("bookdrop", f.getId(), title, author, f.getFilePath()));
        }

        return results;
    }

    /**
     * Finalizes one Bookdrop file found by {@link #search}, using its own
     * already-fetched metadata (the same JSON Sid would see/edit on the
     * manual Bookdrop review screen — not re-guessed here). Targets her one
     * real library/path (confirmed live: id 2 "ebooks" -> path id 2
     * "/books") rather than hardcoding those ids, since a second library
     * would silently misfile otherwise.
     */
    // Same lazy-loading hazard as `search()` — `parseMetadata` below reads
    // the lazy `fetchedMetadata`/`originalMetadata` fields.
    @Transactional
    public BookdropFinalizeResult finalizeBookdropCandidate(Long bookdropFileId) {
        BookdropFileEntity file = bookdropFileRepository.findById(bookdropFileId)
                .orElseThrow(() -> ApiError.GENERIC_NOT_FOUND.createException("Bookdrop file not found: " + bookdropFileId));
        List<LibraryEntity> libraries = libraryRepository.findAllWithPaths();
        if (libraries.size() != 1 || libraries.getFirst().getLibraryPaths().isEmpty()) {
            throw ApiError.GENERIC_BAD_REQUEST.createException(
                    "Expected exactly one library with one path to auto-target for local-search finalize, found " + libraries.size());
        }
        LibraryEntity library = libraries.getFirst();
        Long pathId = library.getLibraryPaths().getFirst().getId();

        BookMetadata metadata = parseMetadata(file);
        if (metadata == null) {
            throw ApiError.GENERIC_BAD_REQUEST.createException("Bookdrop file " + bookdropFileId + " has no metadata to finalize with");
        }

        BookdropFinalizeRequest.BookdropFinalizeFile fileReq = new BookdropFinalizeRequest.BookdropFinalizeFile();
        fileReq.setFileId(bookdropFileId);
        fileReq.setLibraryId(library.getId());
        fileReq.setPathId(pathId);
        fileReq.setMetadata(metadata);

        BookdropFinalizeRequest request = new BookdropFinalizeRequest();
        request.setSelectAll(false);
        request.setFiles(List.of(fileReq));
        return bookDropService.finalizeImport(request);
    }

    /**
     * Sid, 19.08: "Chercher en local" telling her a missing book is
     * "déjà dans ta bibliothèque" was a dead end — real case, Céline
     * Denjean's "Le cheptel" is genuinely already imported, just with no
     * author linked at all (a pre-existing metadata gap, confirmed 26 books
     * across her library have this), so it never showed up under the
     * author's own page and the missing-book flow could only tell her it
     * existed, not fix it. Lets her attach the watched author directly from
     * that same "already in library" result instead of a separate manual
     * edit. Replaces whatever authors the book currently has, matching
     * "réattribuer" (reassign), not "add another author" — the real target
     * case is a book with none at all.
     */
    @Transactional
    public void reassignAuthor(Long bookId, Long authorId) {
        BookMetadataEntity metadata = bookMetadataRepository.findById(bookId)
                .orElseThrow(() -> ApiError.GENERIC_NOT_FOUND.createException("Book not found: " + bookId));
        if (Boolean.TRUE.equals(metadata.getAuthorsLocked())) {
            throw ApiError.GENERIC_BAD_REQUEST.createException("Authors field is locked for book " + bookId + " — unlock it first");
        }
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));

        metadata.getAuthors().clear();
        metadata.getAuthors().add(author);
        bookMetadataRepository.save(metadata);
    }

    private BookMetadata parseMetadata(BookdropFileEntity file) {
        String json = file.getFetchedMetadata() != null ? file.getFetchedMetadata() : file.getOriginalMetadata();
        if (json == null) return null;
        try {
            return objectMapper.readValue(json, BookMetadata.class);
        } catch (Exception e) {
            log.warn("Failed to parse metadata for bookdrop file {}: {}", file.getId(), e.getMessage());
            return null;
        }
    }
}
