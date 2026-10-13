package org.booklore.service.openlibrary;

public record OpenLibraryBookHit(String key, String title, String authorName, Integer firstPublishYear, String coverUrl) {}
