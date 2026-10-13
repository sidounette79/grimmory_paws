package org.booklore.util;

import org.jsoup.Jsoup;
import org.jsoup.safety.Safelist;

/**
 * Sid, 19.08: metadata providers (Amazon, Google Books, etc.) routinely
 * return descriptions wrapped in HTML (`<p>`, `<br>`, `<span>`...) — real,
 * live-confirmed on 517 of her book descriptions. The read-only book/series
 * detail views already render that HTML correctly (`[innerHTML]`), but the
 * plain-text edit boxes (book metadata editor, author editor) can only ever
 * show it as raw markup, since an HTML `<textarea>` has no way to render
 * formatting. Her explicit choice: convert to clean plain text at the point
 * descriptions are stored, for every provider/path, rather than build a
 * rich-text editor. Block-level tags become line breaks so paragraph
 * structure survives; everything else is stripped and entities decoded.
 */
public final class HtmlToPlainText {

    private HtmlToPlainText() {
    }

    public static String convert(String html) {
        if (html == null || !html.contains("<") || !html.contains(">")) {
            // No markup at all (the common case for many providers) —
            // leave untouched rather than run it through Jsoup for nothing.
            return html;
        }

        org.jsoup.nodes.Document doc = Jsoup.parse(html);
        // Marker is literal backslash-n text, not a real newline — Jsoup's
        // own whitespace normalization would otherwise collapse an actual
        // newline character right back into a space during clean().
        doc.select("br").append("\\n");
        doc.select("p, div, li, h1, h2, h3, h4, h5, h6, tr").prepend("\\n\\n");

        String withMarkers = Jsoup.clean(doc.body().html(), Safelist.none());
        String text = withMarkers.replace("\\n", "\n");

        text = text.replaceAll("[ \\t]+", " ");
        text = text.replaceAll(" *\n *", "\n");
        text = text.replaceAll("\n{3,}", "\n\n");
        return text.strip();
    }
}
