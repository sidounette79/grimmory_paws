package org.booklore.service.goodreads;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * Separate, minimal client for Goodreads' public book-autocomplete endpoint
 * (no API key — confirmed live, 18.08), independent of GoodReadsParser's
 * existing ISBN/title-metadata-matching flow so that one isn't touched. Used
 * for the missing-books provider merge (step 5, books-migration plan): the
 * autocomplete response already carries a real, stable numeric Goodreads
 * author id per hit — unlike Google Books, which has no author-level
 * identity at all — so results are filtered down to whichever author id the
 * first hit resolves to, keeping only that author's own books.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class GoodreadsAuthorSearchService {

    private static final String AUTOCOMPLETE_URL = "https://www.goodreads.com/book/auto_complete?format=json&q=";

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;

    public List<GoodreadsAuthorHit> searchByAuthorName(String name) {
        List<GoodreadsAuthorHit> allHits = autocomplete(name);
        if (allHits.isEmpty()) return List.of();

        Long targetAuthorId = allHits.getFirst().authorId();
        if (targetAuthorId == null) return allHits;

        return allHits.stream().filter(hit -> targetAuthorId.equals(hit.authorId())).toList();
    }

    /**
     * Unfiltered autocomplete hits for a free-text query — used by the
     * general book-title search (step 7, Readest "Ajouter" flow) where,
     * unlike searchByAuthorName, results legitimately span multiple authors
     * and shouldn't be narrowed down to just the first hit's author.
     */
    public List<GoodreadsAuthorHit> searchByTitle(String title) {
        return autocomplete(title);
    }

    private List<GoodreadsAuthorHit> autocomplete(String query) {
        try {
            String encoded = URLEncoder.encode(query, StandardCharsets.UTF_8);
            URI uri = URI.create(AUTOCOMPLETE_URL + encoded);

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(uri)
                    .timeout(Duration.ofSeconds(15))
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                log.warn("Goodreads autocomplete returned HTTP {} for '{}'", response.statusCode(), query);
                return List.of();
            }

            JsonNode root = objectMapper.readTree(response.body());
            if (root == null || !root.isArray()) return List.of();

            List<GoodreadsAuthorHit> hits = new ArrayList<>();
            for (JsonNode entry : root) {
                String bookId = entry.path("bookId").asText(null);
                String title = entry.path("title").asText(null);
                if (bookId == null || title == null) continue;

                JsonNode authorNode = entry.get("author");
                Long authorId = authorNode != null && authorNode.hasNonNull("id") ? authorNode.path("id").asLong() : null;
                String authorName = authorNode != null ? authorNode.path("name").asText(null) : null;
                String imageUrl = entry.path("imageUrl").asText(null);

                hits.add(new GoodreadsAuthorHit(bookId, title, imageUrl, authorId, authorName));
            }
            return hits;
        } catch (Exception e) {
            log.error("Goodreads search failed for '{}': {}", query, e.getMessage());
            return List.of();
        }
    }
}
