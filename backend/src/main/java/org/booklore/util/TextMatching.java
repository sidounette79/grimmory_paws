package org.booklore.util;

import java.text.Normalizer;

/**
 * Accent/case/punctuation-insensitive name and title comparison, shared by
 * every provider-matching path (extracted 18.08 — this exact `squash`
 * logic had already been copy-pasted three times independently: {@code
 * LocalBookSearchService}, {@code BookdropAutoImportService}, {@code
 * BnfSruService}).
 */
public final class TextMatching {

    private TextMatching() {
    }

    public static String squash(String s) {
        if (s == null) return "";
        String decomposed = Normalizer.normalize(s, Normalizer.Form.NFD);
        return decomposed.toLowerCase().replaceAll("\\p{M}", "").replaceAll("[^a-z0-9]", "");
    }

    /**
     * Exact match after squashing — the right tool for names (author, in
     * particular), where a loose substring check produces real false
     * positives: "Sonia Benoit" contains "Benoit" as a substring of
     * "BenoitPhilippon" too (confirmed live, 18.08 — Audnexus's own fuzzy
     * author search returned "Sonia Benoit" as its top hit for "Benoit
     * Philippon", and the caller trusted it blindly with no name check at
     * all until this fix).
     */
    public static boolean squashedEquals(String a, String b) {
        String sa = squash(a);
        String sb = squash(b);
        return !sa.isEmpty() && sa.equals(sb);
    }

    /**
     * Bidirectional substring match after squashing — deliberately loose,
     * for titles: a missing-book title routinely carries a marketing
     * subtitle or "(French Edition)" suffix the plain owned title doesn't,
     * in either direction depending on which side is the "query".
     */
    public static boolean squashedContainsEitherWay(String a, String b) {
        String sa = squash(a);
        String sb = squash(b);
        if (sa.isEmpty() || sb.isEmpty()) return false;
        return sa.contains(sb) || sb.contains(sa);
    }
}
