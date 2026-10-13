package org.booklore.model.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.Hibernate;

import java.time.LocalDateTime;
import java.util.Objects;

@Entity
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Table(name = "watched_author")
public class WatchedAuthorEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "author_id", nullable = false)
    private AuthorEntity author;

    @Column(name = "provider", nullable = false, length = 20)
    private String provider;

    @Column(name = "external_author_id", nullable = false, length = 100)
    private String externalAuthorId;

    @Column(name = "auto_grab", nullable = false)
    private boolean autoGrab;

    @Column(name = "external_total_books")
    private Integer externalTotalBooks;

    @Column(name = "external_total_books_fetched_at")
    private LocalDateTime externalTotalBooksFetchedAt;

    @Column(name = "missing_count")
    private Integer missingCount;

    @Column(name = "missing_count_checked_at")
    private LocalDateTime missingCountCheckedAt;

    @Column(name = "added_at", nullable = false)
    private LocalDateTime addedAt;

    @Override
    public final boolean equals(Object o) {
        if (this == o) return true;
        if (o == null || Hibernate.getClass(this) != Hibernate.getClass(o)) return false;
        WatchedAuthorEntity that = (WatchedAuthorEntity) o;
        return getId() != null && Objects.equals(getId(), that.getId());
    }

    @Override
    public final int hashCode() {
        return Hibernate.getClass(this).hashCode();
    }
}
