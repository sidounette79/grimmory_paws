import type { AppService } from '@/types/system';
import type { Book } from '@/types/book';
import type { GrimmorySettings } from '@/types/settings';
import { GrimmoryClient } from './GrimmoryClient';
import { getGrimmoryIdForHash } from './sourceMap';
import { toGrimmoryReadStatus } from './readStatus';

/**
 * Best-effort push of a local reading-status edit to Grimmory, fired right
 * after a status change in the library UI. Silent on any failure (Grimmory
 * not configured, book never linked to a Grimmory id, offline, ...) — the
 * local edit already succeeded and must never be rolled back or blocked by
 * a sync failure to a third-party server.
 */
export const pushReadStatusToGrimmory = async (
  appService: AppService,
  grimmorySettings: GrimmorySettings,
  book: Book,
): Promise<void> => {
  if (!grimmorySettings.accessToken) return;
  try {
    const grimmoryBookId = await getGrimmoryIdForHash(
      appService,
      grimmorySettings.serverUrl,
      book.hash,
    );
    if (grimmoryBookId === null) return;
    const client = new GrimmoryClient(grimmorySettings);
    await client.updateReadStatus([grimmoryBookId], toGrimmoryReadStatus(book.readingStatus));
  } catch (e) {
    console.error('Failed to push read status to Grimmory:', e);
  }
};
