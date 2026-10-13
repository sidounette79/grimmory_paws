package org.booklore.service.metadata.parser;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.model.dto.AuthorSearchResult;
import org.booklore.model.enums.AuthorMetadataSource;
import org.booklore.service.metadata.parser.hardcover.GraphQLResponse;
import org.booklore.service.metadata.parser.hardcover.HardcoverBookSearchService;
import org.booklore.util.TextMatching;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;

/**
 * Hardcover as a second author-metadata source alongside Audnexus. Unlike
 * Audnexus (Audible-backed — only has authors who narrated/published an
 * audiobook), Hardcover has a broader author catalogue and returned photos
 * more often in live testing (19.08). Its `bio` field, however, is sparse
 * and appears to be English-only/Goodreads-sourced in practice — live-tested
 * against four popular French authors (Antoine Renand, Bernard Werber,
 * Guillaume Musso) and all came back with `bio: null` despite Bernard Werber
 * and Guillaume Musso being France's best-selling living authors, while a
 * major English author (Brandon Sanderson) had a full bio. So this provider
 * is a real win for author *photos* but does not solve the French-language
 * *description* gap Sid originally asked about — flagged here rather than
 * silently assumed to work.
 *
 * Hardcover has no region concept (unlike Audible/Audnexus); the `region`
 * parameter on every AuthorParser method is accepted but unused.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class HardcoverAuthorParser implements AuthorParser {

    private final HardcoverBookSearchService hardcoverBookSearchService;

    @Override
    public List<AuthorSearchResult> searchAuthors(String name, String region) {
        List<GraphQLResponse.Hit> hits = hardcoverBookSearchService.searchAuthors(name);
        List<AuthorSearchResult> results = new ArrayList<>();
        int limit = 10;
        for (GraphQLResponse.Hit hit : hits) {
            if (results.size() >= limit) break;
            GraphQLResponse.Document document = hit.getDocument();
            if (document == null || document.getId() == null) continue;
            AuthorSearchResult enriched = getAuthorByAsin(document.getId(), region);
            results.add(enriched != null ? enriched : toSearchResult(document));
        }
        return results;
    }

    @Override
    public AuthorSearchResult quickSearch(String name, String region) {
        List<GraphQLResponse.Hit> hits = hardcoverBookSearchService.searchAuthors(name);
        // Same defensive scan as AudnexusAuthorParser.quickSearch — Hardcover's
        // Typesense search is also a loose/fuzzy match, not guaranteed to put
        // an exact name hit first, so blindly trusting hits.get(0) risks the
        // same wrong-author mismatch already found and fixed for Audnexus.
        for (GraphQLResponse.Hit hit : hits) {
            GraphQLResponse.Document document = hit.getDocument();
            if (document == null || document.getId() == null) continue;
            if (TextMatching.squashedEquals(name, document.getName())) {
                return getAuthorByAsin(document.getId(), region);
            }
        }
        if (!hits.isEmpty()) {
            GraphQLResponse.Document top = hits.getFirst().getDocument();
            log.warn("Hardcover quick search for '{}' returned {} result(s), none matching the name — refusing to auto-match (top hit was '{}')",
                    name, hits.size(), top != null ? top.getName() : null);
        }
        return null;
    }

    @Override
    public AuthorSearchResult getAuthorByAsin(String asin, String region) {
        if (asin == null) return null;
        int hardcoverAuthorId;
        try {
            hardcoverAuthorId = Integer.parseInt(asin.trim());
        } catch (NumberFormatException e) {
            log.warn("Hardcover author lookup received a non-numeric id: {}", asin);
            return null;
        }
        GraphQLResponse.AuthorDetail detail = hardcoverBookSearchService.getAuthorById(hardcoverAuthorId);
        if (detail == null) return null;
        return AuthorSearchResult.builder()
                .source(AuthorMetadataSource.HARDCOVER)
                .asin(String.valueOf(detail.getId()))
                .name(detail.getName())
                .description(detail.getBio())
                .imageUrl(detail.getImage() != null ? detail.getImage().getUrl() : null)
                .build();
    }

    private AuthorSearchResult toSearchResult(GraphQLResponse.Document document) {
        return AuthorSearchResult.builder()
                .source(AuthorMetadataSource.HARDCOVER)
                .asin(document.getId())
                .name(document.getName())
                .description(document.getDescription())
                .imageUrl(document.getImage() != null ? document.getImage().getUrl() : null)
                .build();
    }
}
