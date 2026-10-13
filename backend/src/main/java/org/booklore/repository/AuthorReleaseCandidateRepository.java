package org.booklore.repository;

import org.booklore.model.entity.AuthorReleaseCandidateEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface AuthorReleaseCandidateRepository extends JpaRepository<AuthorReleaseCandidateEntity, Long> {

    List<AuthorReleaseCandidateEntity> findByWatchedAuthorId(Long watchedAuthorId);

    Optional<AuthorReleaseCandidateEntity> findByWatchedAuthorIdAndExternalBookId(Long watchedAuthorId, String externalBookId);

    @Query("SELECT c FROM AuthorReleaseCandidateEntity c JOIN FETCH c.watchedAuthor wa JOIN FETCH wa.author WHERE c.status = :status ORDER BY c.updatedAt DESC")
    List<AuthorReleaseCandidateEntity> findByStatusWithAuthor(@Param("status") AuthorReleaseCandidateEntity.Status status);
}
