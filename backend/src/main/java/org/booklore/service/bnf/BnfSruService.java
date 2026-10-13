package org.booklore.service.bnf;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.util.SecureXmlUtils;
import org.booklore.util.TextMatching;
import org.springframework.stereotype.Service;
import org.springframework.web.util.UriComponentsBuilder;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * BnF (Bibliothèque nationale de France) SRU catalogue search — step 2.4 of
 * the books-migration priority list (18.08, Sid). French legal deposit
 * covers translations of English-language authors, which the other 4
 * merged providers (Hardcover/Google Books/Goodreads/Open Library) don't
 * reliably surface — useful retrospectively ("this translation came out and
 * I didn't know"), not as an advance announcement, since BnF only lists a
 * book once it's actually been deposited.
 *
 * Live-tested (18.08) against the real endpoint before writing this parser:
 * free, no API key, responds with UNIMARC wrapped in a `marcxchange` SRW
 * record — genuinely different shape from the 4 JSON providers already
 * merged, hence its own service instead of reusing a shared HTTP/JSON
 * helper.
 *
 * `bib.author all "<name>"` does loose matching, confirmed live: searching
 * "Stephen King" also returned "Stephen King-Hall" (a different, unrelated
 * author). {@link #searchByAuthor} filters this back out itself — a record
 * is only kept if one of its 700/701/702 (UNIMARC personal-name access
 * point) fields, reconstructed "Forename Surname", squash-equals the
 * queried name exactly (not the looser bidirectional-contains title
 * matching uses elsewhere — a substring check would still let "King-Hall"
 * through, since "kinghall" contains "king").
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BnfSruService {

    private static final String SRU_URL = "https://catalogue.bnf.fr/api/SRU";
    private static final int MAX_RECORDS = 30;
    private static final String MARCXCHANGE_NS = "info:lc/xmlns/marcxchange-v2";

    private final HttpClient httpClient;

    public List<BnfBook> searchByAuthor(String authorName) {
        try {
            // Restricted to French-language records — that's the whole
            // point of this provider (surfacing French translations), and
            // it also cuts down on unrelated-language noise from the loose
            // author-name matching.
            String query = "bib.author all \"" + authorName + "\" and bib.language all \"fre\"";
            URI uri = UriComponentsBuilder.fromUriString(SRU_URL)
                    .queryParam("version", "1.2")
                    .queryParam("operation", "searchRetrieve")
                    .queryParam("query", query)
                    .queryParam("recordSchema", "unimarcXchange")
                    .queryParam("maximumRecords", MAX_RECORDS)
                    .build()
                    .toUri();

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(uri)
                    .timeout(Duration.ofSeconds(20))
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                log.warn("BnF SRU returned HTTP {} for author '{}'", response.statusCode(), authorName);
                return List.of();
            }

            Document doc = SecureXmlUtils.createSecureDocumentBuilder(true)
                    .parse(new org.xml.sax.InputSource(new java.io.StringReader(response.body())));

            List<BnfBook> results = new ArrayList<>();
            NodeList records = doc.getElementsByTagNameNS(MARCXCHANGE_NS, "record");
            for (int i = 0; i < records.getLength(); i++) {
                Element record = (Element) records.item(i);
                if (!hasMatchingAuthor(record, authorName)) continue;

                String title = firstSubfield(record, "200", "a");
                if (title == null || title.isBlank()) continue;

                String arkId = record.getAttribute("id");
                LocalDate releaseDate = extractYear(record).map(y -> LocalDate.of(y, 1, 1)).orElse(null);

                results.add(new BnfBook(arkId, title.strip(), releaseDate));
            }
            return results;
        } catch (Exception e) {
            log.error("BnF SRU search failed for author '{}': {}", authorName, e.getMessage());
            return List.of();
        }
    }

    private boolean hasMatchingAuthor(Element record, String authorName) {
        for (String tag : new String[]{"700", "701", "702"}) {
            for (Element field : datafields(record, tag)) {
                String surname = subfield(field, "a");
                String forename = subfield(field, "b");
                if (surname == null) continue;
                String constructed = forename != null ? forename + " " + surname : surname;
                if (TextMatching.squashedEquals(constructed, authorName)) {
                    return true;
                }
            }
        }
        return false;
    }

    // UNIMARC field 100 (general processing data) packs a fixed-position
    // string in subfield $a — position 9-12 (0-indexed) is the primary
    // publication year. Confirmed live (18.08) against a real record
    // ("19970701d1925    m  y0frey50      ba" -> "1925" at that offset).
    // Wrapped defensively: some records have a shorter/malformed field 100,
    // and a bad parse should just mean "no date", not a thrown exception
    // that drops the whole book from the catalog.
    private java.util.Optional<Integer> extractYear(Element record) {
        String raw = firstSubfield(record, "100", "a");
        if (raw == null || raw.length() < 13) return java.util.Optional.empty();
        try {
            int year = Integer.parseInt(raw.substring(9, 13).trim());
            if (year < 1000 || year > 2200) return java.util.Optional.empty();
            return java.util.Optional.of(year);
        } catch (NumberFormatException e) {
            return java.util.Optional.empty();
        }
    }

    private String firstSubfield(Element record, String tag, String code) {
        List<Element> fields = datafields(record, tag);
        if (fields.isEmpty()) return null;
        return subfield(fields.get(0), code);
    }

    private List<Element> datafields(Element record, String tag) {
        List<Element> matches = new ArrayList<>();
        NodeList children = record.getElementsByTagNameNS(MARCXCHANGE_NS, "datafield");
        for (int i = 0; i < children.getLength(); i++) {
            Element field = (Element) children.item(i);
            if (tag.equals(field.getAttribute("tag"))) {
                matches.add(field);
            }
        }
        return matches;
    }

    private String subfield(Element datafield, String code) {
        NodeList subfields = datafield.getElementsByTagNameNS(MARCXCHANGE_NS, "subfield");
        for (int i = 0; i < subfields.getLength(); i++) {
            Node node = subfields.item(i);
            if (node instanceof Element sub && code.equals(sub.getAttribute("code"))) {
                return sub.getTextContent();
            }
        }
        return null;
    }
}
