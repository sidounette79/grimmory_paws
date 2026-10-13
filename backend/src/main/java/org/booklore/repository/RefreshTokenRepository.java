package org.booklore.repository;
import org.springframework.data.repository.query.Param;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.data.jpa.repository.Modifying;

import org.booklore.model.entity.BookLoreUserEntity;
import org.booklore.model.entity.RefreshTokenEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface RefreshTokenRepository extends JpaRepository<RefreshTokenEntity, Long> {
    Optional<RefreshTokenEntity> findByToken(String token);
    List<RefreshTokenEntity> findAllByUserAndRevokedFalse(BookLoreUserEntity user);

    // No dedicated "last login" column exists — every login or silent token
    // refresh issues a fresh refresh_token row with a 30-day expiry
    // (JwtUtils.refreshTokenExpirationMs), so its issuance time is
    // (expiryDate - 30 days). Callers subtract that constant themselves.
    @Query("SELECT MAX(t.expiryDate) FROM RefreshTokenEntity t WHERE t.user.id = :userId")
    Optional<Instant> findMaxExpiryDateByUserId(@Param("userId") Long userId);
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("DELETE FROM RefreshTokenEntity t WHERE t.user = :user")
    void deleteByUser(@Param("user") BookLoreUserEntity user);
}
