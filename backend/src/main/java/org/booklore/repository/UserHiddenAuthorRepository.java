package org.booklore.repository;

import org.booklore.model.entity.UserHiddenAuthorEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Set;

public interface UserHiddenAuthorRepository extends JpaRepository<UserHiddenAuthorEntity, Long> {

    List<UserHiddenAuthorEntity> findByUserId(Long userId);

    @Query("SELECT h.author.id FROM UserHiddenAuthorEntity h WHERE h.user.id = :userId")
    Set<Long> findAuthorIdsByUserId(@Param("userId") Long userId);

    @Query("SELECT LOWER(h.author.name) FROM UserHiddenAuthorEntity h WHERE h.user.id = :userId")
    Set<String> findAuthorNamesByUserId(@Param("userId") Long userId);

    boolean existsByUserIdAndAuthorId(Long userId, Long authorId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("DELETE FROM UserHiddenAuthorEntity h WHERE h.user.id = :userId AND h.author.id = :authorId")
    void deleteByUserIdAndAuthorId(@Param("userId") Long userId, @Param("authorId") Long authorId);
}
