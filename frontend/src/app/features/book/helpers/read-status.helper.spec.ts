import {TestBed} from '@angular/core/testing';
import {TranslocoService} from '@jsverse/transloco';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {ReadStatus} from '../model/book.model';
import {ReadStatusHelper} from './read-status.helper';

describe('ReadStatusHelper', () => {
  let translate: ReturnType<typeof vi.fn>;
  let helper: ReadStatusHelper;

  beforeEach(() => {
    translate = vi.fn((key: string) => key);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TranslocoService,
          useValue: {translate},
        },
      ],
    });
    helper = TestBed.runInInjectionContext(() => new ReadStatusHelper());
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('maps statuses to icons and classes', () => {
    expect(helper.getReadStatusIcon(undefined)).toBe('pi pi-book');
    expect(helper.getReadStatusIcon(ReadStatus.READ)).toBe('pi pi-check');
    expect(helper.getReadStatusIcon(ReadStatus.READING)).toBe('pi pi-play');
    expect(helper.getReadStatusIcon(ReadStatus.RE_READING)).toBe('pi pi-refresh');
    expect(helper.getReadStatusIcon(ReadStatus.PARTIALLY_READ)).toBe('pi pi-clock');
    expect(helper.getReadStatusIcon(ReadStatus.PAUSED)).toBe('pi pi-pause');
    expect(helper.getReadStatusIcon(ReadStatus.ABANDONED)).toBe('pi pi-times');
    expect(helper.getReadStatusIcon(ReadStatus.WONT_READ)).toBe('pi pi-ban');
    expect(helper.getReadStatusIcon(ReadStatus.UNREAD)).toBe('pi pi-book');
    expect(helper.getReadStatusIcon(ReadStatus.UNSET)).toBe('pi pi-book');

    expect(helper.getReadStatusClass(undefined)).toBe('status-unset');
    expect(helper.getReadStatusClass(ReadStatus.READ)).toBe('status-read');
    expect(helper.getReadStatusClass(ReadStatus.READING)).toBe('status-reading');
    expect(helper.getReadStatusClass(ReadStatus.RE_READING)).toBe('status-re-reading');
    expect(helper.getReadStatusClass(ReadStatus.PARTIALLY_READ)).toBe('status-partially-read');
    expect(helper.getReadStatusClass(ReadStatus.PAUSED)).toBe('status-paused');
    expect(helper.getReadStatusClass(ReadStatus.ABANDONED)).toBe('status-abandoned');
    expect(helper.getReadStatusClass(ReadStatus.WONT_READ)).toBe('status-wont-read');
    expect(helper.getReadStatusClass(ReadStatus.UNREAD)).toBe('status-unset');
    expect(helper.getReadStatusClass(ReadStatus.UNSET)).toBe('status-unset');
  });

  it('maps statuses to translation keys via TranslocoService', () => {
    // Keys must match the real path in book.json (filter.readStatus.*) — 'book.readStatus.*'
    // (no 'filter' segment) never existed in the translation files, so the tooltip
    // rendered the raw untranslated key instead of real text (found 23.08, verified live).
    expect(helper.getReadStatusTooltip(undefined)).toBe('book.filter.readStatus.unset');
    expect(helper.getReadStatusTooltip(ReadStatus.READ)).toBe('book.filter.readStatus.read');
    expect(helper.getReadStatusTooltip(ReadStatus.READING)).toBe('book.filter.readStatus.reading');
    expect(helper.getReadStatusTooltip(ReadStatus.RE_READING)).toBe('book.filter.readStatus.reReading');
    expect(helper.getReadStatusTooltip(ReadStatus.PARTIALLY_READ)).toBe('book.filter.readStatus.partiallyRead');
    expect(helper.getReadStatusTooltip(ReadStatus.PAUSED)).toBe('book.filter.readStatus.paused');
    expect(helper.getReadStatusTooltip(ReadStatus.ABANDONED)).toBe('book.filter.readStatus.abandoned');
    expect(helper.getReadStatusTooltip(ReadStatus.WONT_READ)).toBe('book.filter.readStatus.wontRead');
    expect(helper.getReadStatusTooltip(ReadStatus.UNREAD)).toBe('book.filter.readStatus.unread');
    expect(helper.getReadStatusTooltip(ReadStatus.UNSET)).toBe('book.filter.readStatus.unset');
    expect(translate).toHaveBeenCalledWith('book.filter.readStatus.read');
  });

  it('always shows the status icon', () => {
    expect(helper.shouldShowStatusIcon(undefined)).toBe(true);
    expect(helper.shouldShowStatusIcon(ReadStatus.READ)).toBe(true);
  });
});
