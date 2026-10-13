-- Author watching + missing-book tracking, native to Grimmory (replaces the
-- equivalent feature in Sofa, which had to bridge to Grimmory's DB read-only
-- and kept two extra tables just to patch over provider/Grimmory matching
-- gaps). Native here means no bridge, no ghost authors, no override table.

CREATE TABLE IF NOT EXISTS watched_author
(
    id                               BIGINT AUTO_INCREMENT PRIMARY KEY,
    author_id                        BIGINT       NOT NULL,
    provider                         VARCHAR(20)  NOT NULL,
    external_author_id               VARCHAR(100) NOT NULL,
    auto_grab                        BOOLEAN      NOT NULL DEFAULT FALSE,
    external_total_books             INT,
    external_total_books_fetched_at  DATETIME,
    added_at                         DATETIME     NOT NULL,
    UNIQUE (author_id)
);

CREATE INDEX IF NOT EXISTS idx_watched_author_author_id ON watched_author (author_id);

ALTER TABLE watched_author
    ADD CONSTRAINT fk_watched_author_author
        FOREIGN KEY (author_id) REFERENCES author (id) ON DELETE CASCADE;

-- One row per candidate title surfaced by a provider for a watched author.
-- `status` folds Sofa's separate trackedReleases + catalogRejections tables
-- into a single lifecycle: seen -> queued -> downloaded, or skipped/dismissed
-- along the way. `book_id` is set once matched to (or already existing as) a
-- real Grimmory book — direct FK, no title-normalization guesswork needed
-- for "is this owned" the way Sofa had to do across the DB boundary.
CREATE TABLE IF NOT EXISTS author_release_candidate
(
    id                 BIGINT AUTO_INCREMENT PRIMARY KEY,
    watched_author_id  BIGINT       NOT NULL,
    external_book_id   VARCHAR(100) NOT NULL,
    title              VARCHAR(500) NOT NULL,
    release_date       DATE,
    status             VARCHAR(20)  NOT NULL,
    book_id            BIGINT,
    created_at         DATETIME     NOT NULL,
    updated_at         DATETIME     NOT NULL,
    UNIQUE (watched_author_id, external_book_id)
);

CREATE INDEX IF NOT EXISTS idx_release_candidate_watched_author ON author_release_candidate (watched_author_id);
CREATE INDEX IF NOT EXISTS idx_release_candidate_status ON author_release_candidate (status);

ALTER TABLE author_release_candidate
    ADD CONSTRAINT fk_release_candidate_watched_author
        FOREIGN KEY (watched_author_id) REFERENCES watched_author (id) ON DELETE CASCADE;

ALTER TABLE author_release_candidate
    ADD CONSTRAINT fk_release_candidate_book
        FOREIGN KEY (book_id) REFERENCES book (id) ON DELETE SET NULL;
