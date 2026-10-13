package org.booklore.model.dto.response;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserActivitySummaryResponse {
    private Long userId;
    private String username;
    private String name;
    private String currentlyReadingTitle;
    private long booksReadCount;
    private int currentStreak;
    // Derived from the most recent refresh token issued to this user (login
    // or silent token refresh) rather than a dedicated last-login column —
    // reflects "last time the app was active" more than a strict login
    // event, which is what an admin glancing at this actually wants to know.
    private Instant lastActiveDate;
}
