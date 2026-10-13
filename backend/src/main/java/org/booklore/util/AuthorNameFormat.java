package org.booklore.util;

/**
 * Normalizes an author name to "Prénom Nom" (first name first) — the format
 * every author in Sid's library is stored under (confirmed 18.08), and the
 * literal string {@code AuthorRepository.findByName} matches on when
 * resolving/creating an {@code AuthorEntity} (see
 * {@code BookMetadataUpdater}). Bookdrop auto-import metadata can come back
 * "Nom, Prénom" (Goodreads/Open Library sometimes format author names that
 * way) — left unconverted, that string would silently create a duplicate
 * author entity next to the real one instead of matching it.
 *
 * Deliberately narrower than {@link AuthorSortName} (which computes the
 * opposite, sortable "Lastname, Firstname" form with surname-prefix/suffix
 * handling for display sorting): this only undoes a literal "Lastname,
 * Firstname" — anything without a comma is assumed to already be "Prénom
 * Nom" and is left untouched.
 */
public final class AuthorNameFormat {

    private AuthorNameFormat() {
    }

    public static String toFirstLast(String rawName) {
        if (rawName == null) {
            return null;
        }
        String trimmed = rawName.strip();
        if (trimmed.isEmpty()) {
            return trimmed;
        }
        int comma = trimmed.indexOf(',');
        if (comma <= 0 || comma >= trimmed.length() - 1) {
            return trimmed;
        }
        String last = trimmed.substring(0, comma).strip();
        String first = trimmed.substring(comma + 1).strip();
        if (last.isEmpty() || first.isEmpty()) {
            return trimmed;
        }
        return first + " " + last;
    }
}
