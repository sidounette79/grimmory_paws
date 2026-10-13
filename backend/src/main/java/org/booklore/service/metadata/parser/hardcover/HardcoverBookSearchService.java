package org.booklore.service.metadata.parser.hardcover;

import lombok.extern.slf4j.Slf4j;
import org.booklore.service.appsettings.AppSettingService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

@Slf4j
@Service
public class HardcoverBookSearchService {

    public static final int DEFAULT_PER_PAGE = 10;
    private static final long INITIAL_DELAY_MS = 1000;
    private static final long MAX_DELAY_MS = 15000;

    private final RestClient restClient;
    private final AppSettingService appSettingService;
    private final AtomicLong requestDelayMs = new AtomicLong(INITIAL_DELAY_MS);
    private final AtomicLong lastRequestTime = new AtomicLong(0);
    private final AtomicLong successCount = new AtomicLong(0);

    public HardcoverBookSearchService(AppSettingService appSettingService) {
        this.appSettingService = appSettingService;
        // No timeout was previously set here at all — confirmed live (17.08,
        // building the author-watch bulk pass): a request thread stalled
        // with no outbound connection, no DB lock, and no logged exception
        // for 25+ minutes, well past any reasonable response time. First fix
        // attempt used JdkClientHttpRequestFactory (java.net.http.HttpClient)
        // with an explicit 15s read timeout — did NOT stop a second hang
        // (Spring's read-timeout support on that factory is known to be
        // incomplete). Switched to SimpleClientHttpRequestFactory
        // (java.net.HttpURLConnection-based) instead — its connect/read
        // timeouts are old, boring, and reliably enforced.
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(10_000);
        requestFactory.setReadTimeout(15_000);
        this.restClient = RestClient.builder()
                .baseUrl("https://api.hardcover.app/v1/graphql")
                .requestFactory(requestFactory)
                .build();
    }

    /**
     * Search Hardcover authors by name — for the "watch an author" flow
     * (Authors page), distinct from the book search above (query_type
     * "Author" vs "Book" on the same Typesense-backed search endpoint).
     */
    public List<GraphQLResponse.Hit> searchAuthors(String name) {
        String apiToken = getApiToken();
        if (apiToken == null) {
            return Collections.emptyList();
        }

        GraphQLRequest body = new GraphQLRequest();
        body.setQuery("""
                query AuthorSearch($q: String!) {
                    search(query: $q, query_type: "Author", per_page: 20, page: 1)
                {results }}""");
        body.setVariables(Map.of("q", name));

        GraphQLResponse response = executeRequest(body, GraphQLResponse.class, apiToken);
        if (response == null || response.getData() == null ||
                response.getData().getSearch() == null ||
                response.getData().getSearch().getResults() == null) {
            return Collections.emptyList();
        }
        List<GraphQLResponse.Hit> hits = response.getData().getSearch().getResults().getHits();
        return hits != null ? hits : Collections.emptyList();
    }

    /**
     * Single author record by Hardcover ID, main GraphQL schema (not the
     * Typesense search endpoint used by searchAuthors) — needed because the
     * Typesense author index doesn't carry `bio` at all (confirmed live,
     * 19.08: every hit from query_type "Author" comes back with no
     * description-shaped field whatsoever, only name/image/books), so
     * enriching a search hit into real author metadata requires this
     * separate lookup, same as Audnexus's searchAuthors -> getAuthorByAsin
     * per-candidate enrichment pattern.
     */
    public GraphQLResponse.AuthorDetail getAuthorById(int hardcoverAuthorId) {
        String apiToken = getApiToken();
        if (apiToken == null) {
            return null;
        }

        GraphQLRequest body = new GraphQLRequest();
        body.setQuery("""
                query AuthorById($id: Int!) {
                    authors(where: { id: { _eq: $id } }) {
                        id
                        name
                        bio
                        image {
                            url
                        }
                    }
                }""");
        body.setVariables(Map.of("id", hardcoverAuthorId));

        GraphQLResponse response = executeRequest(body, GraphQLResponse.class, apiToken);
        if (response == null || response.getData() == null ||
                response.getData().getAuthors() == null ||
                response.getData().getAuthors().isEmpty()) {
            return null;
        }
        return response.getData().getAuthors().getFirst();
    }

    /**
     * Full bibliography for a known Hardcover author ID — used to build the
     * missing-books list for a watched author. Main GraphQL schema (not the
     * Typesense search endpoint), same query family as searchBookById.
     */
    public List<GraphQLResponse.BookWithEditions> getBooksByAuthorId(int hardcoverAuthorId) {
        String apiToken = getApiToken();
        if (apiToken == null) {
            return Collections.emptyList();
        }

        GraphQLRequest body = new GraphQLRequest();
        body.setQuery("""
                query AuthorBooks($authorId: Int!) {
                    books(
                        where: { contributions: { author_id: { _eq: $authorId } } }
                        order_by: { release_date: desc_nulls_last }
                    ) {
                        id
                        slug
                        title
                        release_date
                        image {
                            url
                        }
                        editions {
                            language {
                                code2
                            }
                            reading_format_id
                        }
                    }
                }""");
        body.setVariables(Map.of("authorId", hardcoverAuthorId));

        GraphQLResponse response = executeRequest(body, GraphQLResponse.class, apiToken);
        if (response == null || response.getData() == null || response.getData().getBooks() == null) {
            return Collections.emptyList();
        }
        return response.getData().getBooks();
    }

    public List<GraphQLResponse.BookWithEditions> searchBookByIsbn(List<String> isbn) {
        return searchBookById(isbn, List.of());
    }

    public List<GraphQLResponse.BookWithEditions> searchBookByHcid(List<Integer> hcid) {
        return searchBookById(List.of(), hcid);
    }

    public List<GraphQLResponse.BookWithEditions> searchBookById(List<String> isbn, List<Integer> hcid) {
        String apiToken = getApiToken();
        if (apiToken == null) {
            return Collections.emptyList();
        }

        GraphQLRequest body = new GraphQLRequest();
        body.setQuery("""
                query BookSearchByIsbn($isbn: [String!]!, $hcid: [Int!]!) {
                    books(
                        where: {editions: {_or: [{isbn_13: {_in: $isbn}}, {isbn_10: {_in: $isbn}}, {book_id: {_in: $hcid}} ]}}
                    ) {
                        id
                        slug
                        title
                        subtitle
                        description
                        cached_contributors
                        featured_book_series {
                          series {
                            name
                            books_count
                            primary_books_count
                          }
                          position
                        }
                        rating
                        ratings_count
                        reviews_count
                        pages
                        release_date
                        release_year
                        image {
                          url
                        }
                        cached_tags
                        editions(where: {_or: [{isbn_13: {_in: $isbn}}, {isbn_10: {_in: $isbn}}, {book_id: {_in: $hcid}}]}, order_by: [{score: desc}]) {
                          id
                          title
                          subtitle
                          cached_contributors
                          pages
                          release_date
                          release_year
                          image {
                            url
                          }
                          publisher {
                            name
                          }
                          isbn_10
                          isbn_13
                          language {
                            code2
                          }
                          reading_format_id
                          score
                        }
                      }
                    }""");
        body.setVariables(Map.of("isbn", isbn, "hcid", hcid));

        GraphQLResponse response = executeRequest(body, GraphQLResponse.class, apiToken);
        if (response == null || response.getData() == null ||
                response.getData().getBooks() == null ||
                response.getData().getBooks().isEmpty()) {
            return Collections.emptyList();
        }

        return response.getData().getBooks();
    }

    public List<GraphQLResponse.Hit> searchBooks(String title) {
        return searchBooks(title, DEFAULT_PER_PAGE);
    }

    public List<GraphQLResponse.Hit> searchBooks(String title, int limit) {
        return searchBooks(title, "alternative_titles: " + title, "10,5,3", "title, alternative_titles, description", limit);
    }

    public List<GraphQLResponse.Hit> searchBooks(String title, String author) {
        return searchBooks(title, author, DEFAULT_PER_PAGE);
    }

    public List<GraphQLResponse.Hit> searchBooks(String title, String author, int limit) {
        return searchBooks(title + " "  + author, "", "5,3,10,5", "title, alternative_titles, author_names, description", limit);
    }

    public List<GraphQLResponse.Hit> searchBooks(String query, String filterBy, String weights, String fields, int perPage) {
        String apiToken = getApiToken();
        if (apiToken == null) {
            return Collections.emptyList();
        }

        int sanitizedPerPage = Math.clamp(perPage, 1, 100);

        GraphQLRequest body = new GraphQLRequest();
        body.setQuery("""
                query BookSearch($q: String!, $limit: Int, $filterBy: String, $weights: String, $fields: String) {
                    search(query: $q,
                            filter_by: $filterBy,
                            weights: $weights,
                            fields: $fields,
                            sort: "users_count:desc",
                            typos: "2",
                            query_type: "Book",
                            per_page: $limit,
                            page: 1)
                {results }}""");
        body.setVariables(Map.of("q", query, "filterBy", filterBy, "weights", weights, "fields", fields, "limit", sanitizedPerPage));

        GraphQLResponse response = executeRequest(body, GraphQLResponse.class, apiToken);
        if (response == null || response.getData() == null ||
                response.getData().getSearch() == null ||
                response.getData().getSearch().getResults() == null) {
            return Collections.emptyList();
        }

        List<GraphQLResponse.Hit> hits = response.getData().getSearch().getResults().getHits();
        return hits != null ? hits : Collections.emptyList();
    }

    private <T> T executeRequest(GraphQLRequest body, Class<T> responseType, String apiToken) {
        enforceRateLimit();

        try {
            T response = restClient.post()
                    .uri("")
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiToken)
                    .body(body)
                    .retrieve()
                    .body(responseType);

            successCount.incrementAndGet();
            if (successCount.get() % 5 == 0) {
                reduceDelay();
            }
            return response;

        } catch (RestClientResponseException e) {
            successCount.set(0);
            if (e.getStatusCode().value() == 429 || e.getResponseBodyAsString().contains("Throttled")) {
                increaseDelay();
                log.warn("Hardcover API throttled, increased delay to {}ms", requestDelayMs.get());
            } else {
                log.error("Hardcover API error: {}", e.getMessage());
            }
            return null;
        } catch (Exception e) {
            log.error("Hardcover API request failed: {}", e.getMessage(), e);
            return null;
        } finally {
            lastRequestTime.set(System.currentTimeMillis());
        }
    }

    private void enforceRateLimit() {
        long now = System.currentTimeMillis();
        long last = lastRequestTime.get();
        long delay = requestDelayMs.get();
        long elapsed = now - last;

        if (elapsed < delay) {
            try {
                Thread.sleep(delay - elapsed);
            } catch (InterruptedException _) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private void increaseDelay() {
        requestDelayMs.updateAndGet(current -> Math.min(current * 2, MAX_DELAY_MS));
    }

    private void reduceDelay() {
        requestDelayMs.updateAndGet(current -> Math.max(current - 100, INITIAL_DELAY_MS));
    }

    /**
     * Real bug found live (17.08, building the author-watch feature): the
     * key saved in Settings already includes a literal "Bearer " prefix
     * (confirmed by reading it straight from app_settings), and
     * executeRequest() below unconditionally prepends its own "Bearer " —
     * producing "Bearer Bearer <token>" on every single Hardcover request.
     * Hardcover rejects that outright with a 200 response and a GraphQL-level
     * "Malformed Authorization header" error (no HTTP error status, so
     * nothing here ever threw — every call just silently came back with a
     * null `data` and got treated as "no results"). This wasn't new-code-only
     * — it's the same executeRequest() the existing book-metadata search
     * already used, so this likely explains any "Hardcover matching just
     * doesn't work" symptom, not only the author-watch feature being built
     * right now. Stripping any existing "Bearer " prefix here, once, makes
     * the header always end up correct regardless of how the key was pasted
     * into Settings.
     */
    private String getApiToken() {
        String apiToken = appSettingService.getAppSettings().getMetadataProviderSettings().getHardcover().getApiKey();
        if (apiToken == null || apiToken.isEmpty()) {
            log.warn("Hardcover API token not set");
            return null;
        }
        String trimmed = apiToken.trim();
        if (trimmed.regionMatches(true, 0, "Bearer ", 0, 7)) {
            trimmed = trimmed.substring(7).trim();
        }
        return trimmed;
    }
}
