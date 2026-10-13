package org.booklore.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.AllArgsConstructor;
import org.booklore.model.dto.KoreaderUser;
import org.booklore.service.koreader.KoreaderUserService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 28.08, Sid — "gérer... koreader... sans devoir me connecter avec leur
 * compte": admin-scoped counterpart of KoreaderUserController's self-only
 * /koreader-users/me. Directly closes the chicken-and-egg gap from the
 * 18.08 login rework ("un nouveau compte doit d'abord avoir son mot de
 * passe KOReader réglé à la main côté Grimmory... avant que le login
 * Readest ne fonctionne") — she no longer has to log in as each family
 * member just to set this up for them.
 */
@Tag(name = "Admin — KOReader", description = "Admin endpoints for managing a specific user's KOReader sync credentials without impersonating them")
@RequestMapping("/api/v1/users/{userId}/koreader")
@RestController
@AllArgsConstructor
public class AdminKoreaderController {

    private final KoreaderUserService koreaderUserService;

    @Operation(summary = "Get a user's KOReader profile", description = "Null if the user hasn't set up KOReader sync yet — a normal state, not an error.")
    @ApiResponse(responseCode = "200", description = "KOReader profile returned successfully (may be null)")
    @GetMapping
    @PreAuthorize("@securityUtil.isAdmin()")
    public ResponseEntity<KoreaderUser> getKoreaderUser(
            @Parameter(description = "ID of the user") @PathVariable Long userId) {
        return ResponseEntity.ok(koreaderUserService.getUserForAdmin(userId));
    }

    @Operation(summary = "Create or update a user's KOReader credentials")
    @ApiResponse(responseCode = "200", description = "KOReader profile upserted successfully")
    @PutMapping
    @PreAuthorize("@securityUtil.isAdmin()")
    public ResponseEntity<KoreaderUser> upsertKoreaderUser(
            @Parameter(description = "ID of the user") @PathVariable Long userId,
            @RequestBody Map<String, String> userData) {
        return ResponseEntity.ok(koreaderUserService.upsertUserForAdmin(userId, userData.get("username"), userData.get("password")));
    }
}
