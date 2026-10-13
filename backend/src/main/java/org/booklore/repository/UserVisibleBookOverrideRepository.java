package org.booklore.repository;

import org.booklore.model.entity.UserVisibleBookOverrideEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.util.Set;

public interface UserVisibleBookOverrideRepository extends JpaRepository<UserVisibleBookOverrideEntity, Long> {

    @Query("SELECT o.book.id FROM UserVisibleBookOverrideEntity o WHERE o.user.id = :userId")
    Set<Long> findBookIdsByUserId(@Param("userId") Long userId);

    boolean existsByUserIdAndBookId(Long userId, Long bookId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("DELETE FROM UserVisibleBookOverrideEntity o WHERE o.user.id = :userId AND o.book.id = :bookId")
    void deleteByUserIdAndBookId(@Param("userId") Long userId, @Param("bookId") Long bookId);
}
