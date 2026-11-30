import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AuthSession } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';

function passwordsMatch(control: AbstractControl): ValidationErrors | null {
  const group = control as FormGroup;
  const password = group.get('newPassword')?.value as string;
  const confirm = group.get('confirmPassword')?.value as string;

  return password && confirm && password !== confirm ? { mismatch: true } : null;
}

@Component({
  selector: 'app-account-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './account-page.html',
  styleUrl: './account-page.scss',
})
export class AccountPageComponent {
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly sessions = signal<AuthSession[]>([]);
  protected readonly loadingSessions = signal(false);
  protected readonly sessionsError = signal(false);

  protected readonly savingPassword = signal(false);
  protected readonly passwordError = signal<'wrong' | 'same' | 'network' | 'generic' | null>(null);
  protected readonly passwordNotice = signal<string | null>(null);
  protected readonly revokingId = signal<string | null>(null);
  protected readonly revokeOthersBusy = signal(false);

  protected readonly passwordForm = this.fb.group(
    {
      currentPassword: ['', [Validators.required]],
      newPassword: ['', [Validators.required, Validators.minLength(12), Validators.maxLength(256)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordsMatch },
  );

  constructor() {
    this.loadSessions();
  }

  protected loadSessions(): void {
    this.loadingSessions.set(true);
    this.sessionsError.set(false);

    this.auth
      .listSessions()
      .pipe(
        finalize(() => this.loadingSessions.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (sessions) => this.sessions.set(sessions),
        error: () => this.sessionsError.set(true),
      });
  }

  protected savePassword(): void {
    if (this.savingPassword() || this.passwordForm.invalid) {
      if (this.passwordForm.invalid) {
        this.passwordForm.markAllAsTouched();
      }

      return;
    }

    const raw = this.passwordForm.getRawValue();
    this.savingPassword.set(true);
    this.passwordError.set(null);
    this.passwordNotice.set(null);

    this.auth
      .changePassword({
        currentPassword: raw.currentPassword,
        newPassword: raw.newPassword,
      })
      .pipe(
        finalize(() => this.savingPassword.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          // All sessions were revoked; send the user back to sign in.
          void this.router.navigate(['/admin/login']);
        },
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse) {
            if (error.status === 400) {
              const message = String(
                (error.error as { message?: string } | undefined)?.message ?? '',
              );
              this.passwordError.set(message.includes('different') ? 'same' : 'wrong');
            } else if (error.status === 0) {
              this.passwordError.set('network');
            } else {
              this.passwordError.set('generic');
            }
          } else {
            this.passwordError.set('generic');
          }
        },
      });
  }

  protected revokeSession(session: AuthSession): void {
    if (this.revokingId() || session.current) {
      return;
    }

    this.revokingId.set(session.id);

    this.auth
      .revokeSession(session.id)
      .pipe(
        finalize(() => this.revokingId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          if (result.current) {
            void this.router.navigate(['/admin/login']);
            return;
          }

          this.passwordNotice.set('admin.accountPage.sessionRevoked');
          this.loadSessions();
        },
        error: () => this.sessionsError.set(true),
      });
  }

  protected revokeOtherSessions(): void {
    if (this.revokeOthersBusy()) {
      return;
    }

    this.revokeOthersBusy.set(true);

    this.auth
      .revokeOtherSessions()
      .pipe(
        finalize(() => this.revokeOthersBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.passwordNotice.set('admin.accountPage.sessionsRevoked');
          this.loadSessions();
        },
        error: () => this.sessionsError.set(true),
      });
  }

  protected sessionDevice(session: AuthSession): string {
    return session.userAgent?.trim() || '—';
  }

  protected sessionTime(value: string): string {
    return new Date(value).toLocaleString(this.language.current() === 'ar' ? 'ar-EG' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
}
