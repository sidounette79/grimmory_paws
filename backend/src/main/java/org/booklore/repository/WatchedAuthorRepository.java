package org.booklore.repository;

import org.booklore.model.entity.WatchedAuthorEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface WatchedAuthorRepository extends JpaRepository<WatchedAuthorEntity, Long> {

    Optional<WatchedAuthorEntity> findByAuthorId(Long authorId);

    @Query("SELECT wa FROM WatchedAuthorEntity wa JOIN FETCH wa.author a LEFT JOIN FETCH a.bookMetadataEntityList WHERE wa.id = :id")
    Optional<WatchedAuthorEntity> findByIdWithBooks(@Param("id") Long id);

    boolean existsByAuthorId(Long authorId);

    @Query("SELECT wa FROM WatchedAuthorEntity wa WHERE wa.autoGrab = true")
    List<WatchedAuthorEntity> findAllWithAutoGrabEnabled();

    @Query("SELECT wa.author.id, wa.missingCount FROM WatchedAuthorEntity wa")
    List<Object[]> findAllAuthorIdAndMissingCount();
}
