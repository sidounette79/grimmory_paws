import {ChangeDetectionStrategy, Component, DestroyRef, inject, Input, OnChanges, OnInit, signal, SimpleChanges} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormsModule} from '@angular/forms';
import {Button} from '@openng/optimus-ui/button';
import {InputText} from '@openng/optimus-ui/inputtext';
import {MessageService} from '@openng/optimus-ui/api';
import {TranslocoDirective, TranslocoService} from '@jsverse/transloco';
import {AdminKoreaderService} from '../admin-koreader.service';

/**
 * 28.08, Sid — "gérer... koreader... sans devoir me connecter avec leur
 * compte". Directly closes the chicken-and-egg gap from the 18.08 login
 * rework: a new account's KOReader password used to require logging in AS
 * them, by hand, before Readest login would even work. Prefills both
 * fields from the existing record (same exposure level as the self-service
 * /koreader-users/me GET, which already returns the plaintext password to
 * the account owner) so leaving a field untouched resubmits it unchanged —
 * there's no separate PATCH-username-only endpoint, upsert always takes
 * both.
 */
@Component({
  selector: 'app-koreader-admin-editor',
  standalone: true,
  imports: [FormsModule, Button, InputText, TranslocoDirective],
  templateUrl: './koreader-admin-editor.component.html',
  styleUrls: ['./koreader-admin-editor.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class KoreaderAdminEditorComponent implements OnInit, OnChanges {
  @Input() userId!: number;

  private koreaderService = inject(AdminKoreaderService);
  private messageService = inject(MessageService);
  private t = inject(TranslocoService);
  private destroyRef = inject(DestroyRef);

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly hasExistingUser = signal(false);
  readonly showPassword = signal(false);

  username = signal('');
  password = signal('');

  ngOnInit() {
    this.load();
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['userId'] && !changes['userId'].firstChange) {
      this.load();
    }
  }

  togglePasswordVisibility(): void {
    this.showPassword.update(v => !v);
  }

  private load(): void {
    if (!this.userId) return;
    const requestedUserId = this.userId;
    this.loading.set(true);

    this.koreaderService.getKoreaderUser(requestedUserId).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: user => {
        if (this.userId !== requestedUserId) return;
        this.loading.set(false);
        this.hasExistingUser.set(!!user);
        this.username.set(user?.username ?? '');
        this.password.set(user?.password ?? '');
      },
      error: () => {
        if (this.userId !== requestedUserId) return;
        this.loading.set(false);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('common.error'),
          detail: this.t.translate('settingsUsers.koreader.loadError')
        });
      }
    });
  }

  save(): void {
    const username = this.username().trim();
    const password = this.password();
    if (!username || !password) {
      this.messageService.add({
        severity: 'warn',
        summary: this.t.translate('common.error'),
        detail: this.t.translate('settingsUsers.koreader.fieldsRequired')
      });
      return;
    }

    const requestedUserId = this.userId;
    this.saving.set(true);

    this.koreaderService.upsertKoreaderUser(requestedUserId, username, password).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: () => {
        if (this.userId !== requestedUserId) return;
        this.saving.set(false);
        this.hasExistingUser.set(true);
        this.messageService.add({
          severity: 'success',
          summary: this.t.translate('common.success'),
          detail: this.t.translate('settingsUsers.koreader.saveSuccess')
        });
      },
      error: () => {
        if (this.userId !== requestedUserId) return;
        this.saving.set(false);
        this.messageService.add({
          severity: 'error',
          summary: this.t.translate('common.error'),
          detail: this.t.translate('settingsUsers.koreader.saveError')
        });
      }
    });
  }
}
