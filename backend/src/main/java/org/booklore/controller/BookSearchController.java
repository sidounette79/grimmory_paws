package org.booklore.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.AllArgsConstructor;
import org.booklore.service.BookSearchService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@Tag(name = "Book Search", description = "General-purpose multi-provider book/author search, independent of watched authors — powers Readest's search bar (step 7, books-migration plan)")
@RequestMapping("/api/v1/book-search")
@RestController
@AllArgsConstructor
public class BookSearchController {

    private final BookSearchService bookSearchService;

    @Operation(summary = "Search books by title across Hardcover, Google Books, Goodreads, and Open Library", description = "Each result is tagged with whether it's already owned in Grimmory.")
    @GetMapping("/by-title")
    public ResponseEntity<List<BookSearchService.BookSearchResult>> searchByTitle(
            @Parameter(description = "Book title to search for") @RequestParam String title) {
        return ResponseEntity.ok(bookSearchService.searchByTitle(title));
    }

    @Operation(summary = "Search an author's bibliography across providers", description = "Best-effort author match per provider, then that author's books — no Grimmory author record required.")
    @GetMapping("/by-author")
    public ResponseEntity<List<BookSearchService.BookSearchResult>> searchByAuthor(
            @Parameter(description = "Author name to search for") @RequestParam String name) {
        return ResponseEntity.ok(bookSearchService.searchByAuthor(name));
    }

    public record GrabRequest(String title, String authorName) {}

    @Operation(summary = "Search Prowlarr and grab a specific book", description = "\"Ajouter\" — searches by title + author and grabs the first conservative match. Doesn't touch watched-author state.")
    @PostMapping("/grab")
    public ResponseEntity<BookSearchService.GrabResult> grab(@RequestBody GrabRequest request) {
        return ResponseEntity.ok(bookSearchService.grabBook(request.title(), request.authorName()));
    }

    public record AddAuthorRequest(String authorName) {}

    @Operation(summary = "Watch an author by name, independent of any book match", description = "28.08, Sid — for when the book being searched isn't referenced by any provider at all, but she still wants the author tracked in Grimmory. Same find-or-create + watch as grab's own no-match fallback, callable directly.")
    @PostMapping("/add-author")
    public ResponseEntity<BookSearchService.AddAuthorResult> addAuthor(@RequestBody AddAuthorRequest request) {
        return ResponseEntity.ok(bookSearchService.addAuthor(request.authorName()));
    }
}
