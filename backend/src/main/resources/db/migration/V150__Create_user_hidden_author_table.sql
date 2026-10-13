-- Per-user "hide this author" (22.08) — a taste preference, not a content
-- restriction: the author stays visible in the Auteurs grid (with a
-- crossed-eye badge) and their books stay fully searchable, this only pulls
-- their books out of passive browsing (main book grid, home/stats) for the
-- user who hid them. Deliberately separate from user_content_restriction,
-- which is a parental-control-style mechanism wired into BookAccessAspect
-- and applied to search/OPDS/direct access too — the opposite of what's
-- wanted here.
CREATE TABLE user_hidden_author (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    author_id BIGINT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_uha_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_uha_author FOREIGN KEY (author_id) REFERENCES author(id) ON DELETE CASCADE,
    CONSTRAINT uk_user_hidden_author UNIQUE (user_id, author_id)
);

CREATE INDEX idx_uha_user_id ON user_hidden_author(user_id);
