import { Injectable, signal } from '@angular/core';

/**
 * Cross-page photo cache-buster (18.08, Sid: found a photo for an author
 * via the detail page's editor, navigated back to the authors grid, and
 * the old thumbnail was still showing — had to hard-reload every time).
 *
 * Root cause: the grid already supports per-author cache-busting
 * (`AuthorCardComponent.cacheBuster` → appends `&t=...` to the thumbnail
 * URL, otherwise the browser's own HTTP cache just keeps serving the old
 * image bytes for that exact URL) — but the buster map used to be a plain
 * field local to `AuthorBrowserComponent`, only ever bumped by mutations
 * that originate on the grid itself (quick-match from a card). A photo
 * changed from the author's own detail/editor page had no way to reach
 * into that separate component instance's private state. Promoting it to
 * a shared service, read by the grid and written by both the grid and the
 * detail page, closes that gap.
 */
@Injectable({
  providedIn: 'root'
})
export class AuthorPhotoCacheService {
  private readonly busters = signal<ReadonlyMap<number, number>>(new Map());

  get(authorId: number): number {
    return this.busters().get(authorId) ?? 0;
  }

  bump(authorId: number): void {
    this.busters.update(current => {
      const next = new Map(current);
      next.set(authorId, Date.now());
      return next;
    });
  }
}
