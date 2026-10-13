-- Per-user "keep this one book visible despite its author being hidden"
-- (22.08, Sid: "si ma mère aime pas Stephen King ... mais elle veut quand
-- même lire Cujo"). user_hidden_author (V150) is all-or-nothing per author;
-- this is the narrow exception on top of it — found via search (unaffected
-- by the author hide either way), then explicitly un-hidden book by book.
-- Presence of a row here means "show this book even though its author is
-- hidden"; it has no effect once the author isn't hidden at all.
CREATE TABLE user_visible_book_override (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    book_id BIGINT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_uvbo_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_uvbo_book FOREIGN KEY (book_id) REFERENCES book(id) ON DELETE CASCADE,
    CONSTRAINT uk_user_visible_book_override UNIQUE (user_id, book_id)
);

CREATE INDEX idx_uvbo_user_id ON user_visible_book_override(user_id);
