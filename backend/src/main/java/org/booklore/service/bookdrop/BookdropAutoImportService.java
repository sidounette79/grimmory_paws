package org.booklore.service.bookdrop;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.model.dto.BookMetadata;
import org.booklore.model.dto.request.BookdropFinalizeRequest;
import org.booklore.model.dto.response.BookdropFinalizeResult;
import org.booklore.model.entity.AuthorEntity;
import org.booklore.model.entity.AuthorReleaseCandidateEntity;
import org.booklore.model.entity.BookdropFileEntity;
import org.booklore.model.entity.BookEntity;
import org.booklore.model.entity.LibraryEntity;
import org.booklore.repository.AuthorRepository;
import org.booklore.repository.AuthorReleaseCandidateRepository;
import org.booklore.repository.BookRepository;
import org.booklore.repository.BookdropFileRepository;
import org.booklore.repository.LibraryRepository;
import org.booklore.util.AuthorNameFormat;
import org.booklore.util.TextMatching;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

/**
 * Steps 2.1 and 2.2 of the books-migration priority list (18.08, Sid): a
 * book that finishes downloading and lands in Bookdrop shouldn't need her
 * manual "Chercher en local"/Bookdrop-review click to actually enter the
 * library. Runs once per file, right after its metadata is attached (see
 * {@link BookdropEventHandlerService}).
 *
 * Two trust levels, both auto-imported:
 * - A title+author match against a {@code QUEUED} release-candidate (step
 *   2.1) — the strongest signal, since she explicitly requested that exact
 *   book through the watched-author flow.
 * - (Step 2.2, 18.08) Anything else, as long as real online metadata was
 *   actually fetched for it ({@code fetchedMetadata != null}) — everything
 *   landing in this folder came from a qBittorrent category she manages
 *   herself, so a title match to a specific candidate isn't a prerequisite
 *   any more. A file that only ever got a filename-derived title (metadata
 *   fetch skipped/failed) stays a normal {@code PENDING_REVIEW} row for
 *   manual review — too low-confidence to auto-file.
 *
 * Author names are normalized to "Prénom Nom" before finalizing (Sid, 18.08:
 * "tous mes auteurs sont enregistrés sous Prénom Nom, ça doit donc être la
 * norme") — mandatory, not a filter. On top of that, each normalized name is
 * resolved against her real author table by an accent/case/punctuation-
 * insensitive squash match (Sid, 18.08: "je ne sais pas comment empêcher la
 * création d'un nouvel auteur s'il existe déjà") — {@code
 * AuthorRepository.findByName}, called downstream during import, matches on
 * the literal string, so even a same-order name that merely differs by an
 * accent or stray space would otherwise silently create a duplicate
 * {@code AuthorEntity} instead of attaching to the real one. A match rewrites
 * the name to the existing author's exact stored string; no match leaves it
 * as the normalized "Prénom Nom" form, a genuinely new author.
 */
@Slf4j
@Service
@AllArgsConstructor
public class BookdropAutoImportService {

    private final BookdropFileRepository bookdropFileRepository;
    private final AuthorReleaseCandidateRepository releaseCandidateRepository;
    private final AuthorRepository authorRepository;
    private final LibraryRepository libraryRepository;
    private final BookDropService bookDropService;
    private final BookRepository bookRepository;
    private final ObjectMapper objectMapper;

    @Transactional
    public void tryAutoImport(Long bookdropFileId) {
        BookdropFileEntity entity = bookdropFileRepository.findById(bookdropFileId).orElse(null);
        if (entity == null || entity.getStatus() != BookdropFileEntity.Status.PENDING_REVIEW) {
            return;
        }

        BookMetadata metadata = parseMetadata(entity);
        if (metadata == null || metadata.getTitle() == null || metadata.getTitle().isBlank()) {
            return;
        }

        List<AuthorReleaseCandidateEntity> queued =
                releaseCandidateRepository.findByStatusWithAuthor(AuthorReleaseCandidateEntity.Status.QUEUED);
        AuthorReleaseCandidateEntity match = queued.isEmpty() ? null : findMatch(queued, metadata);

        if (match == null && entity.getFetchedMetadata() == null) {
            // Neither a specific candidate she asked for, nor real fetched
            // metadata to trust — leave it PENDING_REVIEW for her to handle
            // by hand, same as today.
            return;
        }

        if (match == null && !isFetchedTitlePlausible(entity, metadata)) {
            // Real bug found live (19.08): a downloaded "Une nounou trop
            // curieuse" got silently finalized under the completely wrong
            // title/author ("Une fille trop curieuse" / Stéphanie Gauthier)
            // — Grimmory's own pre-existing auto-metadata-search (not this
            // service) picked the wrong online result for a generic-enough
            // title, and with no watched-author candidate to anchor against,
            // step 2.2's "trust any real fetched metadata" rule had nothing
            // to catch it before finalizing straight into the library. Sanity
            // check the fetched title against the file's own
            // filename/embedded-derived title (entity.originalMetadata,
            // captured before any online search ran) before trusting an
            // unanchored fetch; too different and this stays PENDING_REVIEW
            // for her to catch by hand, same as before 2.2 existed.
            log.warn("Bookdrop auto-import: fetched title '{}' doesn't resemble the file's own original title for '{}' — too risky without a watched-author match, leaving PENDING_REVIEW",
                    metadata.getTitle(), entity.getFileName());
            return;
        }

        List<LibraryEntity> libraries = libraryRepository.findAllWithPaths();
        if (libraries.size() != 1 || libraries.getFirst().getLibraryPaths().isEmpty()) {
            log.warn("Bookdrop auto-import: expected exactly one library with one path to auto-target, found {} — skipping '{}'",
                    libraries.size(), entity.getFileName());
            return;
        }
        LibraryEntity library = libraries.getFirst();
        Long pathId = library.getLibraryPaths().getFirst().getId();

        if (match != null) {
            log.info("Bookdrop auto-import: '{}' matches queued candidate '{}' (watched author '{}')",
                    entity.getFileName(), match.getTitle(), match.getWatchedAuthor().getAuthor().getName());
        } else {
            log.info("Bookdrop auto-import: '{}' has real fetched metadata, importing without a queued candidate", entity.getFileName());
        }

        BookMetadata normalizedMetadata = primaryAuthorOnly(resolveExistingAuthors(normalizeAuthors(metadata)));

        BookdropFinalizeRequest.BookdropFinalizeFile fileReq = new BookdropFinalizeRequest.BookdropFinalizeFile();
        fileReq.setFileId(bookdropFileId);
        fileReq.setLibraryId(library.getId());
        fileReq.setPathId(pathId);
        fileReq.setMetadata(normalizedMetadata);

        BookdropFinalizeRequest request = new BookdropFinalizeRequest();
        request.setSelectAll(false);
        request.setFiles(List.of(fileReq));

        BookdropFinalizeResult result = bookDropService.finalizeImport(request);

        if (result.getSuccessfullyImported() > 0) {
            if (match != null) {
                match.setStatus(AuthorReleaseCandidateEntity.Status.DOWNLOADED);
                match.setUpdatedAt(LocalDateTime.now());
                releaseCandidateRepository.save(match);
            }
            Long importedBookId = result.getResults().isEmpty() ? null : result.getResults().get(0).getBookId();
            if (importedBookId != null) {
                bookRepository.findById(importedBookId).ifPresent(book -> {
                    book.setAutoImported(true);
                    bookRepository.save(book);
                });
            }
            log.info("Bookdrop auto-import: '{}' imported{}", entity.getFileName(),
                    match != null ? ", candidate '" + match.getTitle() + "' marked DOWNLOADED" : "");
        } else {
            String reason = result.getResults().isEmpty() ? "unknown reason" : result.getResults().get(0).getMessage();
            log.warn("Bookdrop auto-import: finalize did not succeed for '{}' — {}", entity.getFileName(), reason);
        }
    }

    private AuthorReleaseCandidateEntity findMatch(List<AuthorReleaseCandidateEntity> queued, BookMetadata metadata) {
        List<String> authorNames = Optional.ofNullable(metadata.getAuthors()).orElse(List.of());

        for (AuthorReleaseCandidateEntity candidate : queued) {
            if (!TextMatching.squashedContainsEitherWay(metadata.getTitle(), candidate.getTitle())) {
                continue;
            }
            // No author metadata at all (e.g. metadata download disabled,
            // filename-only extraction) — title match against the narrow
            // QUEUED set is still trusted, same leniency the manual local-
            // search flow uses.
            if (authorNames.isEmpty()) {
                return candidate;
            }
            String watchedAuthorName = candidate.getWatchedAuthor().getAuthor().getName();
            boolean authorMatches = authorNames.stream()
                    .anyMatch(a -> TextMatching.squashedContainsEitherWay(AuthorNameFormat.toFirstLast(a), watchedAuthorName));
            if (authorMatches) {
                return candidate;
            }
        }
        return null;
    }

    private BookMetadata normalizeAuthors(BookMetadata metadata) {
        if (metadata.getAuthors() == null || metadata.getAuthors().isEmpty()) {
            return metadata;
        }
        List<String> normalized = metadata.getAuthors().stream()
                .map(AuthorNameFormat::toFirstLast)
                .toList();
        return metadata.toBuilder().authors(normalized).build();
    }

    // Sid, 19.08 (real repro: "Dix ans, noces de sang" — the fetched
    // metadata listed the French translator "Adèle Rolland-Le Dem" as a
    // second entry in the same authors list as Alice Feeney; auto-import
    // filed it under a new combined "Alice Feeney, Adèle Rolland-Le Dem"
    // folder instead of her real, already-existing Alice Feeney one).
    // BookMetadata.authors carries no role info by the time it reaches here
    // — nothing distinguishes a genuine co-author from a translator/narrator
    // the source provider dumped into the same field — so for the fully-
    // unattended auto-import path only (never the manual Bookdrop review
    // screen, which she still fully controls and can keep every credited
    // name on), keep just the first author. Under-attributing a real
    // co-author is a quick manual fix later; silently spawning a bogus
    // combined-name author and filing the book under it is not.
    private BookMetadata primaryAuthorOnly(BookMetadata metadata) {
        if (metadata.getAuthors() == null || metadata.getAuthors().size() <= 1) {
            return metadata;
        }
        return metadata.toBuilder().authors(List.of(metadata.getAuthors().getFirst())).build();
    }

    private boolean isFetchedTitlePlausible(BookdropFileEntity entity, BookMetadata fetchedMetadata) {
        if (entity.getOriginalMetadata() == null || fetchedMetadata.getTitle() == null) {
            return true;
        }
        BookMetadata original;
        try {
            original = objectMapper.readValue(entity.getOriginalMetadata(), BookMetadata.class);
        } catch (Exception e) {
            return true;
        }
        if (original.getTitle() == null || original.getTitle().isBlank()) {
            return true;
        }
        return TextMatching.squashedContainsEitherWay(original.getTitle(), fetchedMetadata.getTitle());
    }

    private BookMetadata resolveExistingAuthors(BookMetadata metadata) {
        if (metadata.getAuthors() == null || metadata.getAuthors().isEmpty()) {
            return metadata;
        }
        List<AuthorEntity> existingAuthors = authorRepository.findAll();
        List<String> resolved = metadata.getAuthors().stream()
                .map(name -> resolveOneAuthorName(name, existingAuthors))
                .toList();
        return metadata.toBuilder().authors(resolved).build();
    }

    // Exact squash equality on purpose, unlike the deliberately loose
    // bidirectional substring match titles use above — an author name is
    // short enough that a substring match risks a false hit (e.g. a bare
    // "King" swallowing "Stephen King"), where a title's marketing
    // subtitle/edition suffix genuinely needs that looseness.
    private String resolveOneAuthorName(String rawName, List<AuthorEntity> existingAuthors) {
        for (AuthorEntity author : existingAuthors) {
            if (TextMatching.squashedEquals(rawName, author.getName())) {
                return author.getName();
            }
        }
        return rawName;
    }

    private BookMetadata parseMetadata(BookdropFileEntity entity) {
        String json = entity.getFetchedMetadata() != null ? entity.getFetchedMetadata() : entity.getOriginalMetadata();
        if (json == null) return null;
        try {
            return objectMapper.readValue(json, BookMetadata.class);
        } catch (Exception e) {
            log.warn("Bookdrop auto-import: failed to parse metadata for file {}: {}", entity.getId(), e.getMessage());
            return null;
        }
    }
}
