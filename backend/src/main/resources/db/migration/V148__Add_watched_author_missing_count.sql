ALTER TABLE watched_author
    ADD COLUMN missing_count INT NULL,
    ADD COLUMN missing_count_checked_at DATETIME NULL;
