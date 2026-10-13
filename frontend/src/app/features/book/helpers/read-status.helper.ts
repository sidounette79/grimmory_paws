import {Injectable, inject} from '@angular/core';
import {TranslocoService} from '@jsverse/transloco';
import {ReadStatus} from '../model/book.model';

@Injectable({
  providedIn: 'root'
})
export class ReadStatusHelper {

  private t = inject(TranslocoService);

  getReadStatusIcon(readStatus: ReadStatus | undefined): string {
    if (!readStatus) return 'pi pi-book';
    switch (readStatus) {
      case ReadStatus.READ:
        return 'pi pi-check';
      case ReadStatus.READING:
        return 'pi pi-play';
      case ReadStatus.RE_READING:
        return 'pi pi-refresh';
      case ReadStatus.PARTIALLY_READ:
        return 'pi pi-clock';
      case ReadStatus.PAUSED:
        return 'pi pi-pause';
      case ReadStatus.ABANDONED:
        return 'pi pi-times';
      case ReadStatus.WONT_READ:
        return 'pi pi-ban';
      case ReadStatus.UNREAD:
      case ReadStatus.UNSET:
      default:
        return 'pi pi-book';
    }
  }

  getReadStatusClass(readStatus: ReadStatus | undefined): string {
    if (!readStatus) return 'status-unset';
    switch (readStatus) {
      case ReadStatus.READ:
        return 'status-read';
      case ReadStatus.READING:
        return 'status-reading';
      case ReadStatus.RE_READING:
        return 'status-re-reading';
      case ReadStatus.PARTIALLY_READ:
        return 'status-partially-read';
      case ReadStatus.PAUSED:
        return 'status-paused';
      case ReadStatus.ABANDONED:
        return 'status-abandoned';
      case ReadStatus.WONT_READ:
        return 'status-wont-read';
      case ReadStatus.UNREAD:
      case ReadStatus.UNSET:
      default:
        return 'status-unset';
    }
  }

  getReadStatusTooltip(readStatus: ReadStatus | undefined): string {
    if (!readStatus) return this.t.translate('book.filter.readStatus.unset');
    switch (readStatus) {
      case ReadStatus.READ:
        return this.t.translate('book.filter.readStatus.read');
      case ReadStatus.READING:
        return this.t.translate('book.filter.readStatus.reading');
      case ReadStatus.RE_READING:
        return this.t.translate('book.filter.readStatus.reReading');
      case ReadStatus.PARTIALLY_READ:
        return this.t.translate('book.filter.readStatus.partiallyRead');
      case ReadStatus.PAUSED:
        return this.t.translate('book.filter.readStatus.paused');
      case ReadStatus.ABANDONED:
        return this.t.translate('book.filter.readStatus.abandoned');
      case ReadStatus.WONT_READ:
        return this.t.translate('book.filter.readStatus.wontRead');
      case ReadStatus.UNREAD:
        return this.t.translate('book.filter.readStatus.unread');
      case ReadStatus.UNSET:
      default:
        return this.t.translate('book.filter.readStatus.unset');
    }
  }

  shouldShowStatusIcon(_readStatus: ReadStatus | undefined): boolean {
    void _readStatus;
    return true;
  }
}
