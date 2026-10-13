package org.booklore.service.bookdrop;

import lombok.extern.slf4j.Slf4j;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

/**
 * 28.08, Sid — "Réanalyser" (Bookdrop page) used to only rescan whatever
 * was already sitting in the local bookdrop-staging folder — freshly
 * completed torrents only show up there via the separate
 * grimmory-bookdrop-sync sidecar's own 04:12 cron (sync-bookdrop.sh, see
 * its own doc comment), so a manual rescan right after a download finished
 * still couldn't see it until the next night. Grimmory's own container has
 * no access to the source NFS mount (deliberately read-only-only inside
 * the sync sidecar, so finalizeImport can never delete a seeding torrent's
 * only copy — see compose.yaml's comment on that volume) and no docker.sock
 * access to exec into it, so this calls a tiny HTTP trigger added to that
 * sidecar (socat, see its Dockerfile) over the compose network instead —
 * same script the nightly cron runs, just on demand. Best-effort: if the
 * sidecar is down or slow, the existing local-folder rescan below still
 * runs on its own, just without picking up anything new from the source.
 */
@Slf4j
@Service
public class BookdropSyncTriggerService {

    private static final String SYNC_TRIGGER_URL = "http://grimmory-bookdrop-sync:8099/sync";
    private static final int TRIGGER_TIMEOUT_MS = 30_000;

    private final RestClient restClient;

    public BookdropSyncTriggerService() {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(5_000);
        requestFactory.setReadTimeout(TRIGGER_TIMEOUT_MS);
        this.restClient = RestClient.builder().requestFactory(requestFactory).build();
    }

    public void triggerSync() {
        try {
            restClient.post().uri(SYNC_TRIGGER_URL).retrieve().toBodilessEntity();
            log.info("Bookdrop sync sidecar triggered successfully.");
        } catch (Exception e) {
            log.warn("Failed to trigger bookdrop-sync sidecar (rescan will still run against what's already staged): {}", e.getMessage());
        }
    }
}
