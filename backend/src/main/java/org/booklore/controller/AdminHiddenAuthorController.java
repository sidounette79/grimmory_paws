package org.booklore.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.AllArgsConstructor;
import org.booklore.model.dto.AuthorDetails;
import org.booklore.service.AuthorMetadataService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 28.08, Sid — "gérer des trucs pour mes utilisateurs sans devoir me
 * connecter avec leur compte": admin-scoped counterpart of
 * AuthorController's self-only /authors/{id}/hide (which always acts on
 * the caller, per "Masquer cet auteur" being a personal-taste setting, not
 * a content restriction). Same URL-shape convention as
 * ContentRestrictionController's /users/{userId}/content-restrictions for
 * the equivalent kind of per-user preference.
 */
@Tag(name = "Admin — Hidden Authors", description = "Admin endpoints for managing a specific user's hidden-author preferences without impersonating them")
@RequestMapping("/api/v1/users/{userId}/hidden-authors")
@RestController
@AllArgsConstructor
public class AdminHiddenAuthorController {

    private final AuthorMetadataService authorMetadataService;

    @Operation(summary = "List a user's hidden authors")
    @ApiResponse(responseCode = "200", description = "Hidden authors returned successfully")
    @GetMapping
    @PreAuthorize("@securityUtil.isAdmin()")
    public ResponseEntity<List<AuthorDetails>> getHiddenAuthors(
            @Parameter(description = "ID of the user") @PathVariable Long userId) {
        return ResponseEntity.ok(authorMetadataService.getHiddenAuthorsForUser(userId));
    }

    @Operation(summary = "Hide an author for a user")
    @ApiResponse(responseCode = "200", description = "Author hidden successfully")
    @PostMapping("/{authorId}")
    @PreAuthorize("@securityUtil.isAdmin()")
    public ResponseEntity<AuthorDetails> hideAuthor(
            @Parameter(description = "ID of the user") @PathVariable Long userId,
            @Parameter(description = "ID of the author") @PathVariable Long authorId) {
        return ResponseEntity.ok(authorMetadataService.hideAuthorForUser(userId, authorId));
    }

    @Operation(summary = "Unhide an author for a user")
    @ApiResponse(responseCode = "200", description = "Author unhidden successfully")
    @DeleteMapping("/{authorId}")
    @PreAuthorize("@securityUtil.isAdmin()")
    public ResponseEntity<AuthorDetails> unhideAuthor(
            @Parameter(description = "ID of the user") @PathVariable Long userId,
            @Parameter(description = "ID of the author") @PathVariable Long authorId) {
        return ResponseEntity.ok(authorMetadataService.unhideAuthorForUser(userId, authorId));
    }
}
