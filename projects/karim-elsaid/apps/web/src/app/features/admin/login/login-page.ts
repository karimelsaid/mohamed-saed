import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageSwitchComponent } from '../../../shared/ui/language-switch/language-switch';

type LoginError = 'invalid' | 'locked' | 'network';

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, LanguageSwitchComponent],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
})
export class LoginPageComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formBuilder = inject(NonNullableFormBuilder);

  protected readonly form = this.formBuilder.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  protected readonly submitting = signal(false);
  protected readonly error = signal<LoginError | null>(null);

  ngOnInit(): void {
    if (this.auth.isAuthenticated()) {
      void this.router.navigateByUrl(this.redirectTarget());
    }
  }

  protected submit(): void {
    if (this.submitting()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.error.set(null);
    this.submitting.set(true);

    this.auth
      .login(this.form.getRawValue())
      .pipe(
        finalize(() => this.submitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => void this.router.navigateByUrl(this.redirectTarget()),
        error: (error: unknown) => this.error.set(this.describeError(error)),
      });
  }

  private redirectTarget(): string {
    const target = this.route.snapshot.queryParamMap.get('redirectTo');

    if (target?.startsWith('/admin') && !target.startsWith('/admin/login')) {
      return target;
    }

    return '/admin';
  }

  private describeError(error: unknown): LoginError {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 429) {
        return 'locked';
      }

      if (error.status === 401) {
        return 'invalid';
      }
    }

    return 'network';
  }
}
