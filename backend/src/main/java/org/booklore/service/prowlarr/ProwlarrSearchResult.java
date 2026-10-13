package org.booklore.service.prowlarr;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

@Getter
@Setter
@NoArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
public class ProwlarrSearchResult {
    private String guid;
    private Integer indexerId;
    private String indexer;
    private String title;
    private Long size;
    private String publishDate;
    private String downloadUrl;
    private String infoUrl;
    private Integer seeders;
    private Integer leechers;
}
