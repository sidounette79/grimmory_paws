package org.booklore.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.AllArgsConstructor;
import org.booklore.model.dto.response.BookdropFinalizeResult;
import org.booklore.service.LocalBookSearchService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Tag(name = "Local Book Search", description = "Search Grimmory's own library and pending Bookdrop files for a missing book, before resorting to a fresh download.")
@AllArgsConstructor
@RestController
@RequestMapping("/api/v1/local-book-search")
public class LocalBookSearchController {

    private final LocalBookSearchService localBookSearchService;

    @Operation(summary = "Search the library and pending Bookdrop files by title")
    @GetMapping
    public List<LocalBookSearchService.LocalSearchCandidate> search(@RequestParam String query) {
        return localBookSearchService.search(query);
    }

    @Operation(summary = "Finalize a matched Bookdrop candidate into the real library")
    @PostMapping("/bookdrop/{bookdropFileId}/finalize")
    public ResponseEntity<BookdropFinalizeResult> finalizeBookdropCandidate(@PathVariable Long bookdropFileId) {
        return ResponseEntity.ok(localBookSearchService.finalizeBookdropCandidate(bookdropFileId));
    }

    @Operation(summary = "Attach an author to an already-owned library book found via local search")
    @PostMapping("/library/{bookId}/reassign-author/{authorId}")
    public ResponseEntity<Void> reassignAuthor(@PathVariable Long bookId, @PathVariable Long authorId) {
        localBookSearchService.reassignAuthor(bookId, authorId);
        return ResponseEntity.ok().build();
    }
}
