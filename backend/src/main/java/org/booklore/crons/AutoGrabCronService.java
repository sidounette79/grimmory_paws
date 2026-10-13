package org.booklore.crons;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.booklore.service.WatchedAuthorService;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Trigger for step 6 of the books-migration plan (18.08) — actual work
 * lives in WatchedAuthorService.runNightlyAutoGrab(), already @Async so
 * this just needs to fire it on a schedule. 03:17 rather than a round hour,
 * same "avoid every cron on the box firing at once" reasoning as any other
 * batch job.
 *
 * 30.08, Sid — was nightly, dropped to twice a month (1st and 15th): books
 * release far less often than movies/series, a nightly pass bought nothing.
 * Previously suspected of hanging indefinitely after buildCatalog with no
 * exception/log — re-tested live via the manual /run-auto-grab-now endpoint
 * before this change: completed cleanly in ~6 min for 85 books on the
 * Attendu shelf (85 checked, 1 grabbed, 84 no match). The 18.08 rewrite
 * (reconcileWantedAgainstOwnership + per-book grabBook, no more
 * buildCatalog in this path) had already fixed it — the hang report was
 * just never retested since.
 */
@Slf4j
@Service
@AllArgsConstructor
public class AutoGrabCronService {

    private final WatchedAuthorService watchedAuthorService;

    @Scheduled(cron = "0 17 3 1,15 * *")
    public void runNightlyAutoGrab() {
        log.info("Nightly auto-grab cron firing");
        watchedAuthorService.runNightlyAutoGrab();
    }
}
