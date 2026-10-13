package org.booklore.model.dto.settings;

import lombok.Data;

@Data
public class ProwlarrSettings {
    private boolean enabled;
    private String url;
    private String apiKey;
}
