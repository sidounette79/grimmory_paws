package org.booklore.config;

import org.booklore.model.enums.AuthorMetadataSource;
import org.booklore.service.metadata.parser.AudnexusAuthorParser;
import org.booklore.service.metadata.parser.AuthorParser;
import org.booklore.service.metadata.parser.HardcoverAuthorParser;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.LinkedHashMap;
import java.util.Map;

@Configuration
public class AuthorParserConfig {

    @Bean
    public Map<AuthorMetadataSource, AuthorParser> authorParserMap(AudnexusAuthorParser audnexusAuthorParser,
                                                                     HardcoverAuthorParser hardcoverAuthorParser) {
        // LinkedHashMap, not Map.of: quickMatchAuthor/autoMatchAuthors walk
        // .values() and stop at the first provider that returns anything, so
        // iteration order is meaningful, not just cosmetic. Audnexus stays
        // first to keep existing quick-match behavior unchanged for authors
        // it already covers; Hardcover is the fallback for the case Sid
        // actually asked about — an author who never did an audiobook, so
        // Audnexus has nothing at all.
        Map<AuthorMetadataSource, AuthorParser> map = new LinkedHashMap<>();
        map.put(AuthorMetadataSource.AUDNEXUS, audnexusAuthorParser);
        map.put(AuthorMetadataSource.HARDCOVER, hardcoverAuthorParser);
        return map;
    }
}
