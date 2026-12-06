import type { ReadingStatus } from '@/types/book';
import type { GrimmoryReadStatus } from './GrimmoryClient';

/** Readest's 4-value status, widened to Grimmory's 9-value enum. */
export const toGrimmoryReadStatus = (status: ReadingStatus | undefined): GrimmoryReadStatus => {
  switch (status) {
    case 'finished':
      return 'READ';
    case 'reading':
      return 'READING';
    case 'abandoned':
      return 'ABANDONED';
    default:
      return 'UNREAD';
  }
};

/**
 * Grimmory's 9-value enum, narrowed down to Readest's 4-value ReadingStatus.
 * Returns undefined for 'UNSET' — Grimmory has no opinion, so Readest's own
 * local status (including "never set") should stand.
 */
export const fromGrimmoryReadStatus = (
  status: GrimmoryReadStatus | null | undefined,
): ReadingStatus | undefined => {
  switch (status) {
    case 'READ':
      return 'finished';
    case 'READING':
    case 'RE_READING':
      return 'reading';
    case 'ABANDONED':
    case 'WONT_READ':
      return 'abandoned';
    case 'UNREAD':
    case 'PARTIALLY_READ':
    case 'PAUSED':
      return 'unread';
    default:
      return undefined;
  }
};
