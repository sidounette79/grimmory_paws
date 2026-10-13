package org.booklore.model.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.Hibernate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Objects;

/**
 * One candidate title surfaced by a provider for a watched author. `status`
 * covers the whole lifecycle a Sofa-era title went through — seen, queued,
 * downloaded, skipped (already owned under a different match) — plus
 * dismissed, which used to be its own separate table (catalogRejections)
 * across the Sofa/Grimmory boundary. No boundary here, so one table does it.
 */
@Entity
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Table(name = "author_release_candidate")
public class AuthorReleaseCandidateEntity {

    public enum Status {
        // WANTED (18.08, step 6 redesign): Sid's Sonarr-style opt-in model —
        // the nightly cron only ever searches WANTED books, never the full
        // missing-books catalog, so cleanup of noise/duplicates isn't a
        // prerequisite for auto-grab to be useful. Stays WANTED (not moved
        // to SEEN) after a failed match, so it's retried on the next pass —
        // only QUEUED/DISMISSED stop it from being searched again.
        SEEN, QUEUED, DOWNLOADED, SKIPPED, DISMISSED, WANTED
    }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "watched_author_id", nullable = false)
    private WatchedAuthorEntity watchedAuthor;

    @Column(name = "external_book_id", nullable = false, length = 100)
    private String externalBookId;

    @Column(name = "title", nullable = false, length = 500)
    private String title;

    @Column(name = "release_date")
    private LocalDate releaseDate;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 20)
    private Status status;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "book_id")
    private BookEntity book;

    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    @Override
    public final boolean equals(Object o) {
        if (this == o) return true;
        if (o == null || Hibernate.getClass(this) != Hibernate.getClass(o)) return false;
        AuthorReleaseCandidateEntity that = (AuthorReleaseCandidateEntity) o;
        return getId() != null && Objects.equals(getId(), that.getId());
    }

    @Override
    public final int hashCode() {
        return Hibernate.getClass(this).hashCode();
    }
}
