package org.booklore.service;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.exception.ApiError;
import org.booklore.config.security.service.AuthenticationService;
import org.booklore.model.dto.AuthorDetails;
import org.booklore.model.dto.AuthorSearchResult;
import org.booklore.model.dto.AuthorSummary;
import org.booklore.model.dto.BookLoreUser;
import org.booklore.model.dto.CoverImage;
import org.booklore.model.dto.Library;
import org.booklore.model.dto.request.AuthorMatchRequest;
import org.booklore.model.dto.request.AuthorUpdateRequest;
import org.booklore.model.dto.settings.AppSettings;
import org.booklore.model.entity.AuthorEntity;
import org.booklore.model.entity.BookLoreUserEntity;
import org.booklore.model.entity.BookMetadataEntity;
import org.booklore.model.entity.BookEntity;
import org.booklore.model.entity.UserHiddenAuthorEntity;
import org.booklore.model.entity.UserVisibleBookOverrideEntity;
import org.booklore.model.enums.AuditAction;
import org.booklore.model.enums.AuthorMetadataSource;
import org.booklore.repository.AuthorRepository;
import org.booklore.repository.BookRepository;
import org.booklore.repository.UserHiddenAuthorRepository;
import org.booklore.repository.UserVisibleBookOverrideRepository;
import org.booklore.repository.WatchedAuthorRepository;
import org.booklore.service.appsettings.AppSettingService;
import org.booklore.service.audit.AuditService;
import org.booklore.service.metadata.DuckDuckGoCoverService;
import org.booklore.service.metadata.parser.AuthorParser;
import org.booklore.util.FileService;
import org.booklore.util.HtmlToPlainText;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.web.multipart.MultipartFile;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.MalformedURLException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.Stream;

@Slf4j
@Service
@AllArgsConstructor
@Transactional(readOnly = true)
public class AuthorMetadataService {

    private final AuthorRepository authorRepository;
    private final Map<AuthorMetadataSource, AuthorParser> authorParserMap;
    private final AuditService auditService;
    private final FileService fileService;
    private final DuckDuckGoCoverService duckDuckGoCoverService;
    private final AuthenticationService authenticationService;
    private final AppSettingService appSettingService;
    private final WatchedAuthorRepository watchedAuthorRepository;
    private final UserHiddenAuthorRepository userHiddenAuthorRepository;
    private final UserVisibleBookOverrideRepository userVisibleBookOverrideRepository;
    private final BookRepository bookRepository;

    public List<AuthorSummary> getAllAuthors() {
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        List<Object[]> results;
        if (user.getPermissions().isAdmin()) {
            results = authorRepository.findAllWithBookCount();
        } else {
            Set<Long> libraryIds = user.getAssignedLibraries().stream()
                    .map(Library::getId)
                    .collect(Collectors.toSet());
            results = authorRepository.findAllWithBookCountByLibraryIds(libraryIds);
        }
        Map<Long, Integer> missingCountByAuthorId = watchedAuthorRepository.findAllAuthorIdAndMissingCount().stream()
                .filter(row -> row[1] != null)
                .collect(Collectors.toMap(row -> (Long) row[0], row -> (Integer) row[1]));
        Set<Long> hiddenAuthorIds = userHiddenAuthorRepository.findAuthorIdsByUserId(user.getId());
        List<AuthorSummary> summaries = new ArrayList<>();
        for (Object[] row : results) {
            AuthorEntity author = (AuthorEntity) row[0];
            long bookCount = (Long) row[1];
            summaries.add(AuthorSummary.builder()
                    .id(author.getId())
                    .name(author.getName())
                    .asin(author.getAsin())
                    .bookCount((int) bookCount)
                    .hasPhoto(Files.exists(Paths.get(fileService.getAuthorThumbnailFile(author.getId()))))
                    .missingBookCount(missingCountByAuthorId.get(author.getId()))
                    .hidden(hiddenAuthorIds.contains(author.getId()))
                    .build());
        }
        return summaries;
    }

    /**
     * "Masquer cet auteur" (22.08) — a per-user taste preference, not a
     * content restriction: the author stays in the Auteurs grid (with a
     * crossed-eye badge) and stays fully searchable, this only pulls their
     * books out of passive browsing for the user who hid them.
     */
    @Transactional
    public AuthorDetails hideAuthor(Long authorId) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));
        verifyAuthorAccess(authorId);
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        if (!userHiddenAuthorRepository.existsByUserIdAndAuthorId(user.getId(), authorId)) {
            userHiddenAuthorRepository.save(UserHiddenAuthorEntity.builder()
                    .user(BookLoreUserEntity.builder().id(user.getId()).build())
                    .author(author)
                    .build());
        }
        return toAuthorDetails(author);
    }

    @Transactional
    public AuthorDetails unhideAuthor(Long authorId) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));
        verifyAuthorAccess(authorId);
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        userHiddenAuthorRepository.deleteByUserIdAndAuthorId(user.getId(), authorId);
        return toAuthorDetails(author);
    }

    /** Lowercased hidden author names for the current user — consumed by Readest
     * (a Grimmory client, 22.08) to keep its own passive auto-import from
     * silently pulling in books whose author was hidden here. */
    public Set<String> getHiddenAuthorNames() {
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        return userHiddenAuthorRepository.findAuthorNamesByUserId(user.getId());
    }

    /**
     * 28.08, Sid — "gérer des trucs pour mes utilisateurs sans devoir me
     * connecter avec leur compte": the self-scoped hideAuthor/unhideAuthor
     * above only ever act on the caller's own account, so managing this for
     * her mother/kids meant literally logging in as them. These admin
     * counterparts take an explicit userId instead — same repository calls,
     * just not tied to authenticationService.getAuthenticatedUser(). Access
     * control lives entirely at the controller (@PreAuthorize isAdmin()),
     * same split as ContentRestrictionController's pattern for the
     * equivalent per-user setting.
     */
    @Transactional
    public AuthorDetails hideAuthorForUser(Long userId, Long authorId) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));
        if (!userHiddenAuthorRepository.existsByUserIdAndAuthorId(userId, authorId)) {
            userHiddenAuthorRepository.save(UserHiddenAuthorEntity.builder()
                    .user(BookLoreUserEntity.builder().id(userId).build())
                    .author(author)
                    .build());
        }
        return toAuthorDetails(author);
    }

    @Transactional
    public AuthorDetails unhideAuthorForUser(Long userId, Long authorId) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));
        userHiddenAuthorRepository.deleteByUserIdAndAuthorId(userId, authorId);
        return toAuthorDetails(author);
    }

    /** Every author a given user has hidden, for the admin user-management screen. */
    public List<AuthorDetails> getHiddenAuthorsForUser(Long userId) {
        return userHiddenAuthorRepository.findByUserId(userId).stream()
                .map(h -> toAuthorDetails(h.getAuthor()))
                .toList();
    }

    /**
     * Per-book exception on top of a hidden author (22.08, Sid: "si ma mère
     * aime pas Stephen King ... mais elle veut quand même lire Cujo") — found
     * via search (unaffected by the author hide either way), then explicitly
     * revealed one book at a time without touching the author's hidden state.
     * A no-op (but not an error) if the book's author isn't actually hidden;
     * the override is simply inert until/unless it is.
     */
    @Transactional
    public void revealBook(Long bookId) {
        BookEntity book = bookRepository.findById(bookId)
                .orElseThrow(() -> ApiError.BOOK_NOT_FOUND.createException(bookId));
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        if (!userVisibleBookOverrideRepository.existsByUserIdAndBookId(user.getId(), bookId)) {
            userVisibleBookOverrideRepository.save(UserVisibleBookOverrideEntity.builder()
                    .user(BookLoreUserEntity.builder().id(user.getId()).build())
                    .book(book)
                    .build());
        }
    }

    @Transactional
    public void unrevealBook(Long bookId) {
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        userVisibleBookOverrideRepository.deleteByUserIdAndBookId(user.getId(), bookId);
    }

    /** Book IDs the current user has explicitly revealed despite a hidden
     *  author — consumed by Readest the same way getHiddenAuthorNames is. */
    public Set<Long> getRevealedBookIds() {
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        return userVisibleBookOverrideRepository.findBookIdsByUserId(user.getId());
    }

    public List<AuthorSearchResult> searchAuthorMetadata(String name, String region) {
        return authorParserMap.values().stream()
                .flatMap(provider -> {
                    List<AuthorSearchResult> results = provider.searchAuthors(name, region);
                    return results != null ? results.stream() : Stream.empty();
                })
                .toList();
    }

    public List<AuthorSearchResult> lookupAuthorByAsin(String asin, String region) {
        return authorParserMap.values().stream()
                .map(provider -> provider.getAuthorByAsin(asin, region))
                .filter(Objects::nonNull)
                .toList();
    }

    @Transactional
    public AuthorDetails matchAuthor(Long authorId, AuthorMatchRequest request) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));

        AuthorParser provider = request.getSource() != null ? authorParserMap.get(request.getSource()) : null;
        if (provider == null) {
            throw ApiError.GENERIC_BAD_REQUEST.createException("Unsupported author metadata source: " + request.getSource());
        }

        AuthorSearchResult result = provider.getAuthorByAsin(request.getAsin(), request.getRegion());
        if (result == null) {
            throw ApiError.GENERIC_BAD_REQUEST.createException("Failed to fetch author metadata");
        }

        applyMetadataResult(author, result);
        authorRepository.save(author);

        if (!author.isPhotoLocked() && result.getImageUrl() != null && !result.getImageUrl().isBlank()) {
            fileService.createAuthorThumbnailFromUrl(author.getId(), result.getImageUrl());
        }

        auditService.log(AuditAction.AUTHOR_METADATA_UPDATED, "Author", authorId,
                "Matched author '" + author.getName() + "' via " + result.getSource() + " (ASIN: " + result.getAsin() + ")");

        return toAuthorDetails(author);
    }

    @Transactional
    public AuthorDetails quickMatchAuthor(Long authorId, String region) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));

        for (AuthorParser provider : authorParserMap.values()) {
            AuthorSearchResult result = provider.quickSearch(author.getName(), region);
            if (result != null) {
                applyMetadataResult(author, result);
                authorRepository.save(author);

                if (!author.isPhotoLocked() && result.getImageUrl() != null && !result.getImageUrl().isBlank()) {
                    fileService.createAuthorThumbnailFromUrl(author.getId(), result.getImageUrl());
                }

                auditService.log(AuditAction.AUTHOR_METADATA_UPDATED, "Author", authorId,
                        "Quick-matched author '" + author.getName() + "' via " + result.getSource() + " (ASIN: " + result.getAsin() + ")");

                return toAuthorDetails(author);
            }
        }

        throw ApiError.GENERIC_BAD_REQUEST.createException("No metadata found for author: " + author.getName());
    }

    public Flux<AuthorSummary> autoMatchAuthors(List<Long> authorIds) {
        return Flux.fromIterable(authorIds)
                .concatMap(authorId ->
                        Mono.fromCallable(() -> {
                            AuthorEntity author = authorRepository.findById(authorId).orElse(null);
                            if (author == null) return null;
                            AuthorDetails details = quickMatchAuthor(authorId, "us");
                            return AuthorSummary.builder()
                                    .id(details.getId())
                                    .name(details.getName())
                                    .asin(details.getAsin())
                                    .hasPhoto(Files.exists(Paths.get(fileService.getAuthorThumbnailFile(authorId))))
                                    .matchFound(true)
                                    .build();
                        })
                        .subscribeOn(Schedulers.boundedElastic())
                        .delayElement(Duration.ofMillis(
                                ThreadLocalRandom.current().nextLong(250, 750)))
                        .onErrorResume(e -> {
                            // Previously swallowed entirely (Mono.empty()) —
                            // the SSE stream still completed normally for the
                            // whole batch, so the caller had no way to tell a
                            // real "no provider had anything" failure apart
                            // from a benign "matched fine, just no photo"
                            // (Sid, 18.08). Still emit a summary for this
                            // author, just flagged matchFound=false, so the
                            // frontend gets exactly one event per requested
                            // author either way.
                            log.warn("Failed to auto-match author ID {}: {}", authorId, e.getMessage());
                            return buildFailedMatchSummary(authorId);
                        })
                )
                .filter(Objects::nonNull);
    }

    private Mono<AuthorSummary> buildFailedMatchSummary(Long authorId) {
        return Mono.fromCallable(() -> authorRepository.findById(authorId).orElse(null))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(author -> author == null
                        ? Mono.empty()
                        : Mono.just(AuthorSummary.builder()
                                .id(author.getId())
                                .name(author.getName())
                                .asin(author.getAsin())
                                .hasPhoto(Files.exists(Paths.get(fileService.getAuthorThumbnailFile(authorId))))
                                .matchFound(false)
                                .build()));
    }

    @Transactional
    public void unmatchAuthors(List<Long> authorIds) {
        for (Long authorId : authorIds) {
            AuthorEntity author = authorRepository.findById(authorId).orElse(null);
            if (author == null) continue;

            author.setDescription(null);
            author.setAsin(null);
            authorRepository.save(author);
            fileService.deleteAuthorImages(authorId);

            auditService.log(AuditAction.AUTHOR_METADATA_UPDATED, "Author", authorId,
                    "Unmatched author '" + author.getName() + "'");
        }
    }

    @Transactional
    public void deleteAuthors(List<Long> authorIds) {
        for (Long authorId : authorIds) {
            AuthorEntity author = authorRepository.findById(authorId).orElse(null);
            if (author == null) continue;

            String authorName = author.getName();

            if (author.getBookMetadataEntityList() != null) {
                for (BookMetadataEntity metadata : author.getBookMetadataEntityList()) {
                    metadata.getAuthors().remove(author);
                }
            }

            fileService.deleteAuthorImages(authorId);
            authorRepository.delete(author);

            auditService.log(AuditAction.AUTHOR_DELETED, "Author", authorId,
                    "Deleted author '" + authorName + "'");
        }
    }

    private long getMaxFileUploadSizeMb() {
        AppSettings appSettings = this.appSettingService.getAppSettings();

        Integer maxFileUploadSizeMb = appSettings.getMaxFileUploadSizeInMb();

        if (maxFileUploadSizeMb == null) {
            log.warn("Max File Upload Size is unset, defaulting to 0");
            return 0L;
        }

        return maxFileUploadSizeMb.longValue();
    }

    private void validatePhoto(MultipartFile file) {
        if (file.isEmpty()) {
            throw ApiError.INVALID_INPUT.createException("Uploaded file is empty");
        }
        long maxSizeMb = getMaxFileUploadSizeMb();
        long maxFileSize = maxSizeMb * 1024 * 1024;
        if (file.getSize() > maxFileSize) {
            throw ApiError.FILE_TOO_LARGE.createException(maxSizeMb);
        }
    }

    @Transactional
    public void uploadAuthorPhoto(Long authorId, MultipartFile file) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));

        validatePhoto(file);

        try {
            BufferedImage image = FileService.readImage(file.getInputStream());
            if (image == null) {
                throw ApiError.FILE_READ_ERROR.createException("Failed to decode image");
            }
            fileService.saveAuthorImages(image, authorId);
            image.flush();
        } catch (IOException e) {
            throw ApiError.FILE_READ_ERROR.createException(e.getMessage());
        }
    }

    @Transactional
    public AuthorDetails updateAuthor(Long authorId, AuthorUpdateRequest request) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));

        if (request.getName() != null) {
            author.setName(request.getName());
        }
        if (request.getDescription() != null) {
            author.setDescription(request.getDescription().isBlank() ? null : request.getDescription());
        }
        if (request.getAsin() != null) {
            author.setAsin(request.getAsin().isBlank() ? null : request.getAsin());
        }
        if (request.getNameLocked() != null) {
            author.setNameLocked(request.getNameLocked());
        }
        if (request.getDescriptionLocked() != null) {
            author.setDescriptionLocked(request.getDescriptionLocked());
        }
        if (request.getAsinLocked() != null) {
            author.setAsinLocked(request.getAsinLocked());
        }
        if (request.getPhotoLocked() != null) {
            author.setPhotoLocked(request.getPhotoLocked());
        }

        authorRepository.save(author);

        auditService.log(AuditAction.AUTHOR_METADATA_UPDATED, "Author", authorId,
                "Updated author '" + author.getName() + "'");

        return toAuthorDetails(author);
    }

    public Flux<CoverImage> searchAuthorPhotos(String name) {
        String searchTerm = name + " author photo portrait";
        return duckDuckGoCoverService.searchImages(searchTerm)
                .take(50);
    }

    @Transactional
    public void uploadAuthorPhotoFromUrl(Long authorId, String imageUrl) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));

        fileService.createAuthorThumbnailFromUrl(authorId, imageUrl);
    }

    public AuthorDetails getAuthorByName(String name) {
        AuthorEntity author = authorRepository.findByNameIgnoreCase(name)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(name));
        verifyAuthorAccess(author.getId());
        return toAuthorDetails(author);
    }

    public AuthorDetails getAuthorDetails(Long authorId) {
        AuthorEntity author = authorRepository.findById(authorId)
                .orElseThrow(() -> ApiError.AUTHOR_NOT_FOUND.createException(authorId));
        verifyAuthorAccess(authorId);
        return toAuthorDetails(author);
    }

    public Resource getAuthorPhoto(Long authorId) {
        Path photoPath = Paths.get(fileService.getAuthorPhotoFile(authorId));
        try {
            if (Files.exists(photoPath)) {
                return new UrlResource(photoPath.toUri());
            }
        } catch (MalformedURLException e) {
            log.warn("Malformed URL for author photo path: {}", photoPath);
        }
        return null;
    }

    public Resource getAuthorThumbnail(Long authorId) {
        Path thumbnailPath = Paths.get(fileService.getAuthorThumbnailFile(authorId));
        try {
            if (Files.exists(thumbnailPath)) {
                return new UrlResource(thumbnailPath.toUri());
            }
        } catch (MalformedURLException e) {
            log.warn("Malformed URL for author thumbnail path: {}", thumbnailPath);
        }
        return null;
    }

    private void verifyAuthorAccess(Long authorId) {
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        if (user.getPermissions().isAdmin()) {
            return;
        }
        Set<Long> libraryIds = user.getAssignedLibraries().stream()
                .map(Library::getId)
                .collect(Collectors.toSet());
        if (libraryIds.isEmpty() || !authorRepository.existsByIdAndLibraryIds(authorId, libraryIds)) {
            throw ApiError.AUTHOR_NOT_FOUND.createException(authorId);
        }
    }

    private void applyMetadataResult(AuthorEntity author, AuthorSearchResult result) {
        if (!author.isDescriptionLocked()) {
            author.setDescription(HtmlToPlainText.convert(result.getDescription()));
        }
        if (!author.isAsinLocked()) {
            author.setAsin(result.getAsin());
        }
    }

    private AuthorDetails toAuthorDetails(AuthorEntity author) {
        BookLoreUser user = authenticationService.getAuthenticatedUser();
        boolean hidden = userHiddenAuthorRepository.existsByUserIdAndAuthorId(user.getId(), author.getId());
        return AuthorDetails.builder()
                .id(author.getId())
                .name(author.getName())
                .description(author.getDescription())
                .asin(author.getAsin())
                .nameLocked(author.isNameLocked())
                .descriptionLocked(author.isDescriptionLocked())
                .asinLocked(author.isAsinLocked())
                .photoLocked(author.isPhotoLocked())
                .hidden(hidden)
                .build();
    }
}
