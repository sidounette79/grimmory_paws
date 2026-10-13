package org.booklore.service.openlibrary;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Free, public, no-key-required — the cheapest of the four merged missing-
 * books providers (step 5, books-migration plan, 18.08). No per-work
 * language field at this list-endpoint granularity (would need one extra
 * request per work to get it), so Open Library entries always come through
 * the merge with an empty language list ("unknown"), same graceful
 * degradation the catalog UI already has for that case.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OpenLibraryService {

    private static final String SEARCH_AUTHORS_URL = "https://openlibrary.org/search/authors.json";
    private static final String WORKS_URL_TEMPLATE = "https://openlibrary.org/authors/%s/works.json";
    private static final String SEARCH_BOOKS_URL = "https://openlibrary.org/search.json";
    private static final String COVER_URL_TEMPLATE = "https://covers.openlibrary.org/b/id/%d-M.jpg";

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;

    public Optional<String> findAuthorKey(String name) {
        try {
            URI uri = UriComponentsBuilder.fromUriString(SEARCH_AUTHORS_URL)
                    .queryParam("q", name)
                    .build()
                    .toUri();
            JsonNode root = get(uri);
            if (root == null) return Optional.empty();
            JsonNode docs = root.get("docs");
            if (docs == null || !docs.isArray() || docs.isEmpty()) return Optional.empty();
            String key = docs.get(0).path("key").asText(null);
            return Optional.ofNullable(key);
        } catch (Exception e) {
            log.error("Open Library author search failed for '{}': {}", name, e.getMessage());
            return Optional.empty();
        }
    }

    public List<OpenLibraryWork> getWorksByAuthor(String authorKey) {
        try {
            URI uri = UriComponentsBuilder.fromUriString(String.format(WORKS_URL_TEMPLATE, authorKey))
                    .queryParam("limit", 200)
                    .build()
                    .toUri();
            JsonNode root = get(uri);
            if (root == null) return List.of();
            JsonNode entries = root.get("entries");
            if (entries == null || !entries.isArray()) return List.of();

            List<OpenLibraryWork> works = new ArrayList<>();
            for (JsonNode entry : entries) {
                String key = entry.path("key").asText(null);
                String title = entry.path("title").asText(null);
                if (key == null || title == null) continue;

                String coverUrl = null;
                JsonNode covers = entry.get("covers");
                if (covers != null && covers.isArray() && !covers.isEmpty()) {
                    int coverId = covers.get(0).asInt(-1);
                    if (coverId > 0) {
                        coverUrl = String.format(COVER_URL_TEMPLATE, coverId);
                    }
                }

                works.add(new OpenLibraryWork(key, title, coverUrl));
            }
            return works;
        } catch (Exception e) {
            log.error("Open Library works lookup failed for author '{}': {}", authorKey, e.getMessage());
            return List.of();
        }
    }

    /**
     * General title search (step 7, Readest "Ajouter" flow) — distinct from
     * findAuthorKey/getWorksByAuthor, which are scoped to one known author.
     */
    public List<OpenLibraryBookHit> searchByTitle(String title) {
        try {
            URI uri = UriComponentsBuilder.fromUriString(SEARCH_BOOKS_URL)
                    .queryParam("title", title)
                    .queryParam("limit", 20)
                    .build()
                    .toUri();
            JsonNode root = get(uri);
            if (root == null) return List.of();
            JsonNode docs = root.get("docs");
            if (docs == null || !docs.isArray()) return List.of();

            List<OpenLibraryBookHit> hits = new ArrayList<>();
            for (JsonNode doc : docs) {
                String key = doc.path("key").asText(null);
                String docTitle = doc.path("title").asText(null);
                if (key == null || docTitle == null) continue;

                JsonNode authorNames = doc.get("author_name");
                String authorName = authorNames != null && authorNames.isArray() && !authorNames.isEmpty()
                        ? authorNames.get(0).asText(null) : null;

                Integer year = doc.hasNonNull("first_publish_year") ? doc.path("first_publish_year").asInt() : null;

                String coverUrl = null;
                if (doc.hasNonNull("cover_i")) {
                    int coverId = doc.path("cover_i").asInt(-1);
                    if (coverId > 0) coverUrl = String.format(COVER_URL_TEMPLATE, coverId);
                }

                hits.add(new OpenLibraryBookHit(key, docTitle, authorName, year, coverUrl));
            }
            return hits;
        } catch (Exception e) {
            log.error("Open Library title search failed for '{}': {}", title, e.getMessage());
            return List.of();
        }
    }

    private JsonNode get(URI uri) throws Exception {
        HttpRequest request = HttpRequest.newBuilder()
                .uri(uri)
                .timeout(Duration.ofSeconds(15))
                .GET()
                .build();
        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            log.warn("Open Library API returned HTTP {} for {}", response.statusCode(), uri);
            return null;
        }
        return objectMapper.readTree(response.body());
    }
}
