package org.booklore.service.prowlarr;

import lombok.extern.slf4j.Slf4j;
import org.booklore.model.dto.settings.ProwlarrSettings;
import org.booklore.service.appsettings.AppSettingService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.text.Normalizer;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Port of Sofa's packages/prowlarr/src/client.ts (17-18.08 books-migration
 * plan, step 4) — same two REST calls and the same conservative French-match
 * heuristic, verbatim, since Sid already field-tuned it there (the dot/dash
 * torrent-title normalization fix, the trusted-French-indexer list, the "no
 * silent English grab from an untrusted indexer" rule). Kept as a plain
 * title+author string search against Prowlarr rather than using Hardcover's
 * external IDs — Prowlarr indexers don't know about those.
 */
@Slf4j
@Service
public class ProwlarrService {

    // 28.08, Sid — real bug found live: some indexers (confirmed:
    // Generation-Free, TR4KER) tag a release under the parent "Books"
    // category (7000) instead of the "Books/EBook" child (7020) — Prowlarr's
    // category filter is exact, not hierarchical, so searching 7020 alone
    // silently missed these. Confirmed directly against Prowlarr's own API
    // (curl): querying 7020 alone found 0 results for a release that
    // genuinely exists; adding 7000 found it immediately, on two different
    // indexers, for two different books that both looked like real "no
    // match" cases before this fix. Both categories always searched together.
    private static final int BOOK_CATEGORY = 7020;
    private static final int BOOK_CATEGORY_PARENT = 7000;

    private static final List<String> TRUSTED_FRENCH_INDEXERS = List.of("c411", "generation-free", "torr9", "g3mini", "tr4ker");
    private static final Pattern FRENCH_LANGUAGE_MARKER = Pattern.compile("\\b(french|francais|français|vf)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern PUNCTUATION = Pattern.compile("[._\\-]+");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");
    private static final Pattern DIACRITICS = Pattern.compile("\\p{InCombiningDiacriticalMarks}+");

    // 13.10, Sid — "refuser systématiquement les audiobooks": BOOK_CATEGORY_PARENT
    // above (7000, the whole "Books" category) exists specifically because some
    // indexers mis-tag ebook releases under the parent instead of the "EBook"
    // child (7020) — but that same catch-all also lets through an audiobook an
    // indexer filed under plain "Books" instead of its own Audio/Audiobook
    // category (3030, never searched here at all). No structured category comes
    // back per-result (ProwlarrSearchResult has no category field - confirmed,
    // Prowlarr's /api/v1/search response doesn't expose one), so this is a title
    // heuristic, same approach already used for FRENCH_LANGUAGE_MARKER just
    // above - audiobook release titles reliably carry their own format/narrator
    // markers (file format, "unabridged", "lu par"/"narrated by") the way ebook
    // releases never do.
    private static final Pattern AUDIOBOOK_MARKER = Pattern.compile(
            "\\b(audiobook|audio[\\s._-]?book|livre[\\s._-]?audio|m4b|mp3|unabridged|abridged|narrated[\\s._-]?by|lu[\\s._-]?par)\\b",
            Pattern.CASE_INSENSITIVE);

    private static boolean isAudiobook(ProwlarrSearchResult result) {
        return AUDIOBOOK_MARKER.matcher(result.getTitle() == null ? "" : result.getTitle()).find();
    }

    private final AppSettingService appSettingService;
    private final RestClient restClient;

    public ProwlarrService(AppSettingService appSettingService) {
        this.appSettingService = appSettingService;
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(10_000);
        requestFactory.setReadTimeout(30_000);
        this.restClient = RestClient.builder().requestFactory(requestFactory).build();
    }

    private ProwlarrSettings requireConfig() {
        ProwlarrSettings settings = appSettingService.getAppSettings().getProwlarrSettings();
        if (settings == null || !settings.isEnabled() || settings.getUrl() == null || settings.getApiKey() == null) {
            throw new IllegalStateException("Prowlarr not configured (url / apiKey)");
        }
        return settings;
    }

    public List<ProwlarrSearchResult> searchBooks(String query) {
        ProwlarrSettings settings = requireConfig();
        try {
            log.info("Prowlarr search request: query='{}'", query);
            ProwlarrSearchResult[] results = restClient.get()
                    .uri(settings.getUrl()
                                    + "/api/v1/search?query={query}&categories={category}&categories={categoryParent}&type=search",
                            query, BOOK_CATEGORY, BOOK_CATEGORY_PARENT)
                    .header("X-Api-Key", settings.getApiKey())
                    .retrieve()
                    .body(ProwlarrSearchResult[].class);
            log.info("Prowlarr search response: {} results", results != null ? results.length : 0);
            if (results == null) {
                return Collections.emptyList();
            }
            List<ProwlarrSearchResult> filtered = List.of(results).stream()
                    .filter(r -> !isAudiobook(r))
                    .collect(Collectors.toList());
            if (filtered.size() != results.length) {
                log.info("Filtered out {} audiobook result(s)", results.length - filtered.size());
            }
            return filtered;
        } catch (Exception e) {
            log.error("Prowlarr search failed: {}", e.getMessage());
            throw new IllegalStateException("Prowlarr API error: " + e.getMessage(), e);
        }
    }

    public void grabRelease(ProwlarrSearchResult result) {
        ProwlarrSettings settings = requireConfig();
        try {
            restClient.post()
                    .uri(settings.getUrl() + "/api/v1/search")
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .header("X-Api-Key", settings.getApiKey())
                    .body(Map.of("guid", result.getGuid(), "indexerId", result.getIndexerId()))
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException e) {
            log.error("Prowlarr grab failed: HTTP {} {}", e.getStatusCode().value(), e.getResponseBodyAsString());
            throw new IllegalStateException("Prowlarr API error: grab failed (HTTP " + e.getStatusCode().value() + ")", e);
        } catch (Exception e) {
            log.error("Prowlarr grab failed: {}", e.getMessage());
            throw new IllegalStateException("Prowlarr API error: " + e.getMessage(), e);
        }
    }

    private static boolean isTrustedFrenchIndexer(String indexerName) {
        if (indexerName == null) return false;
        String n = indexerName.toLowerCase();
        return TRUSTED_FRENCH_INDEXERS.stream().anyMatch(n::contains);
    }

    private static String normalize(String s) {
        if (s == null) return "";
        String decomposed = Normalizer.normalize(s.toLowerCase(), Normalizer.Form.NFD);
        String noDiacritics = DIACRITICS.matcher(decomposed).replaceAll("");
        String noPunctuation = PUNCTUATION.matcher(noDiacritics).replaceAll(" ");
        return WHITESPACE.matcher(noPunctuation).replaceAll(" ").trim();
    }

    /**
     * Same conservative match as Sofa: title AND author substring match,
     * plus (trusted French indexer OR explicit French marker in the raw
     * title) — automatic grabbing must never silently settle for an English
     * release from an untrusted indexer.
     */
    public Optional<ProwlarrSearchResult> findBestMatch(List<ProwlarrSearchResult> results, String title, String authorName) {
        String nTitle = normalize(title);
        String nAuthor = normalize(authorName);
        String firstWord = nTitle.contains(" ") ? nTitle.substring(0, nTitle.indexOf(' ')) : nTitle;

        return results.stream()
                .filter(r -> {
                    String nResult = normalize(r.getTitle());
                    boolean titleMatches = nResult.contains(nAuthor) && nResult.contains(firstWord);
                    if (!titleMatches) return false;
                    return isTrustedFrenchIndexer(r.getIndexer()) || FRENCH_LANGUAGE_MARKER.matcher(r.getTitle() == null ? "" : r.getTitle()).find();
                })
                .findFirst();
    }

    /**
     * 28.08, Sid — when findBestMatch's conservative rule finds nothing, this
     * used to be a dead end (a toast, then a redirect to Shelfmark, a
     * separate self-hosted tool she'd since judged not worth keeping —
     * see the "Shelfmark" entry under Résolu/Grimmory). She asked to go
     * back to a Prowlarr-only flow instead: a small window of "approaching"
     * candidates straight from the same search results, title-only (no
     * author-substring or French-indexer requirement), so she can pick one
     * herself instead of being sent elsewhere. Deliberately still title-
     * anchored (not literally every result) — an unrelated book with zero
     * connection to the query isn't a useful suggestion. Sorted by seeders
     * (nulls last) so an actually-grabbable release surfaces first.
     */
    public List<ProwlarrSearchResult> findCandidates(List<ProwlarrSearchResult> results, String title, int limit) {
        String nTitle = normalize(title);
        String firstWord = nTitle.contains(" ") ? nTitle.substring(0, nTitle.indexOf(' ')) : nTitle;

        return results.stream()
                .filter(r -> normalize(r.getTitle()).contains(firstWord))
                .sorted(Comparator.comparing(ProwlarrSearchResult::getSeeders, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(limit)
                .collect(Collectors.toList());
    }

    /**
     * 28.08, Sid — the auto-cleaned title sent to Prowlarr (grabBook's
     * cleanTitleForSearch) still fails for titles carrying a long marketing
     * subtitle the regex doesn't fully strip (confirmed live: "Tu n'aurais
     * pas dû naître: Un thriller psychologique noir, chargé d'émotions
     * bouleversantes..." — MARKETING_SUBTITLE only matches a bare trailing
     * "roman"/"thriller"/etc, not a whole sentence) — no amount of
     * post-search filtering helps when the search query itself was garbage.
     * Lets her retype the query by hand from the candidates dialog and
     * search again, no title-anchoring this time since she's now fully in
     * control of what's actually sent.
     */
    public List<ProwlarrSearchResult> searchRanked(String query, int limit) {
        return searchBooks(query).stream()
                .sorted(Comparator.comparing(ProwlarrSearchResult::getSeeders, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(limit)
                .collect(Collectors.toList());
    }
}
