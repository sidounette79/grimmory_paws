package org.booklore.model.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonInclude(JsonInclude.Include.NON_NULL)
public class AuthorSummary {
    private Long id;
    private String name;
    private String asin;
    private int bookCount;
    private boolean hasPhoto;
    private Integer missingBookCount;
    private boolean hidden;
    // Only ever set by the auto-match SSE stream (18.08, Sid: a batch
    // auto-match used to report blanket "success" even when a given author
    // got no update at all — she couldn't tell "no photo available from the
    // provider" apart from "the match attempt genuinely found nothing").
    // null everywhere else (getAllAuthors, etc.) — not applicable there.
    private Boolean matchFound;
}
