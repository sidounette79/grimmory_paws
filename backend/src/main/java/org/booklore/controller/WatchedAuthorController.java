package org.booklore.controller;

import org.booklore.service.WatchedAuthorService;
import org.booklore.service.prowlarr.ProwlarrSearchResult;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.AllArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;

@Tag(name = "Watched Authors", description = "Endpoints for watching authors and tracking their missing books")
@RequestMapping("/api/v1/watched-authors")
@RestController
@AllArgsConstructor
public class WatchedAuthorController {

    private final WatchedAuthorService watchedAuthorService;

    @Operation(summary = "Watch all unwatched authors", description = "Kick off watching every author with at least one book that isn't already watched, matched to Hardcover by name. Runs in the background — poll GET /watched-authors to see rows appear as it progresses, or check the server logs for per-author progress.")
    @ApiResponse(responseCode = "202", description = "Watch pass started")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/watch-all")
    public ResponseEntity<Void> watchAllUnwatchedAuthors() {
        watchedAuthorService.watchAllUnwatchedAuthors();
        return ResponseEntity.accepted().build();
    }

    @Operation(summary = "Get catalog for a watched author", description = "Full provider catalog cross-referenced with ownership status, including owned books the provider doesn't know about.")
    @ApiResponse(responseCode = "200", description = "Catalog returned successfully")
    @GetMapping("/{watchedAuthorId}/catalog")
    public ResponseEntity<List<WatchedAuthorService.CatalogBook>> getCatalog(
            @Parameter(description = "ID of the watched author") @PathVariable Long watchedAuthorId) {
        return ResponseEntity.ok(watchedAuthorService.getCatalog(watchedAuthorId));
    }

    @Operation(summary = "Get watched-author record for a given Grimmory author", description = "404 if that author isn't being watched.")
    @GetMapping("/by-author/{authorId}")
    public ResponseEntity<WatchedAuthorService.WatchedAuthorSummary> getByAuthor(
            @Parameter(description = "ID of the Grimmory author") @PathVariable Long authorId) {
        return watchedAuthorService.getByAuthorId(authorId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    public record DismissRequest(String externalBookId, String title, LocalDate releaseDate) {}

    @Operation(summary = "Dismiss a missing book", description = "Marks a catalog entry as rejected (e.g. a foreign-language edition) so it stops showing up as missing.")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/{watchedAuthorId}/dismiss")
    public ResponseEntity<Void> dismissCandidate(
            @Parameter(description = "ID of the watched author") @PathVariable Long watchedAuthorId,
            @RequestBody DismissRequest request) {
        watchedAuthorService.dismissCandidate(watchedAuthorId, request.externalBookId(), request.title(), request.releaseDate());
        return ResponseEntity.noContent().build();
    }

    @Operation(summary = "Refresh cached missing-book counts for all watched authors", description = "Runs in the background — poll GET /api/v1/authors for the updated missingBookCount per author.")
    @ApiResponse(responseCode = "202", description = "Refresh started")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/refresh-missing-counts")
    public ResponseEntity<Void> refreshMissingCounts() {
        watchedAuthorService.refreshAllMissingCounts();
        return ResponseEntity.accepted().build();
    }

    @Operation(summary = "Watch an author", description = "Starts watching a single Grimmory author on demand — matched to Hardcover by name if possible, otherwise still watched via the name-searched providers (Google Books, Goodreads, Open Library).")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/watch/{authorId}")
    public ResponseEntity<WatchedAuthorService.WatchedAuthorSummary> watchAuthor(
            @Parameter(description = "ID of the Grimmory author") @PathVariable Long authorId) {
        return ResponseEntity.ok(watchedAuthorService.watchAuthor(authorId));
    }

    @Operation(summary = "Stop watching an author", description = "Removes the watched-author record and its release-candidate history (dismissed/queued books).")
    @PreAuthorize("@securityUtil.isAdmin()")
    @DeleteMapping("/{watchedAuthorId}")
    public ResponseEntity<Void> unwatchAuthor(
            @Parameter(description = "ID of the watched author") @PathVariable Long watchedAuthorId) {
        watchedAuthorService.unwatchAuthor(watchedAuthorId);
        return ResponseEntity.noContent().build();
    }

    public record GrabRequest(String externalBookId, String title) {}

    @Operation(summary = "Search Prowlarr and grab a missing book", description = "Searches by author name + title, applies the same conservative French-match rule as Sofa's original integration, and grabs the first match. Synchronous — a Prowlarr search typically takes a few seconds.")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/{watchedAuthorId}/grab")
    public ResponseEntity<WatchedAuthorService.GrabResult> grabBook(
            @Parameter(description = "ID of the watched author") @PathVariable Long watchedAuthorId,
            @RequestBody GrabRequest request) {
        return ResponseEntity.ok(watchedAuthorService.grabBook(watchedAuthorId, request.externalBookId(), request.title()));
    }

    public record GrabCandidateRequest(String externalBookId, String title, ProwlarrSearchResult candidate) {}

    @Operation(summary = "Grab a manually-picked Prowlarr candidate", description = "28.08, Sid — when /grab returns NO_MATCH, its `candidates` list holds a small window of near-matches straight from Prowlarr; this grabs whichever one she picks instead of the auto-match.")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/{watchedAuthorId}/grab-candidate")
    public ResponseEntity<WatchedAuthorService.GrabResult> grabCandidate(
            @Parameter(description = "ID of the watched author") @PathVariable Long watchedAuthorId,
            @RequestBody GrabCandidateRequest request) {
        return ResponseEntity.ok(watchedAuthorService.grabCandidate(
                watchedAuthorId, request.externalBookId(), request.title(), request.candidate()));
    }

    public record ProwlarrSearchRequest(String query) {}

    @Operation(summary = "Free-text Prowlarr search", description = "28.08, Sid — manual query override from the candidates dialog, for when the auto-cleaned title still finds nothing (long marketing subtitles). No title-anchoring, she's fully in control of the query.")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/prowlarr-search")
    public ResponseEntity<List<ProwlarrSearchResult>> searchProwlarr(@RequestBody ProwlarrSearchRequest request) {
        return ResponseEntity.ok(watchedAuthorService.searchProwlarr(request.query()));
    }

    public record WantRequest(String externalBookId, String title, LocalDate releaseDate, boolean wanted) {}

    @Operation(summary = "Mark or unmark a missing book as wanted", description = "\"★ Attendu\" — only wanted books are ever searched by the nightly auto-grab pass (step 6 redesign, 18.08).")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/{watchedAuthorId}/want")
    public ResponseEntity<Void> setWanted(
            @Parameter(description = "ID of the watched author") @PathVariable Long watchedAuthorId,
            @RequestBody WantRequest request) {
        watchedAuthorService.setWanted(watchedAuthorId, request.externalBookId(), request.title(), request.releaseDate(), request.wanted());
        return ResponseEntity.noContent().build();
    }

    @Operation(summary = "Get the Attendu shelf", description = "Every book currently marked wanted, across all watched authors.")
    @GetMapping("/wanted")
    public ResponseEntity<List<WatchedAuthorService.WantedBook>> getWantedBooks() {
        return ResponseEntity.ok(watchedAuthorService.getWantedBooks());
    }

    @Operation(summary = "Run the nightly auto-grab pass now", description = "Manual trigger for testing — same logic as the 03:17 cron: searches Prowlarr for everything on the Attendu shelf. Runs in the background.")
    @ApiResponse(responseCode = "202", description = "Auto-grab pass started")
    @PreAuthorize("@securityUtil.isAdmin()")
    @PostMapping("/run-auto-grab-now")
    public ResponseEntity<Void> runAutoGrabNow() {
        watchedAuthorService.runNightlyAutoGrab();
        return ResponseEntity.accepted().build();
    }
}
