import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { AdminUser, UserRole } from '../../../core/api/content.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: UserRole[] = ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'];

@Component({
  selector: 'app-users-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './users-page.html',
  styleUrl: './users-page.scss',
})
export class UsersPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly users = signal<AdminUser[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<'load' | 'save' | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly saving = signal(false);
  protected readonly resettingId = signal<string | null>(null);
  protected readonly removingId = signal<string | null>(null);
  protected readonly editingId = signal<string | null>(null);
  protected readonly confirmDeleteId = signal<string | null>(null);

  protected readonly roles = ROLES;

  protected readonly currentUserId = computed(() => this.auth.user()?.id ?? null);

  protected readonly userForm = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    email: [
      '',
      [Validators.required, Validators.pattern(EMAIL_PATTERN), Validators.maxLength(320)],
    ],
    role: ['VIEWER' as UserRole, Validators.required],
    password: ['', [Validators.minLength(12), Validators.maxLength(256)]],
    isActive: true,
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getAdminUsers()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (users) => this.users.set(users),
        error: () => this.error.set('load'),
      });
  }

  protected isEditing(user: AdminUser): boolean {
    return this.editingId() === user.id;
  }

  protected startCreate(): void {
    this.editingId.set(null);
    this.confirmDeleteId.set(null);
    this.userForm.reset({ role: 'VIEWER', isActive: true, name: '', email: '', password: '' });
    this.userForm
      .get('password')
      ?.setValidators([Validators.required, Validators.minLength(12), Validators.maxLength(256)]);
    this.userForm.get('password')?.updateValueAndValidity();
    this.userForm.get('email')?.enable();
  }

  protected startEdit(user: AdminUser): void {
    this.editingId.set(user.id);
    this.confirmDeleteId.set(null);
    this.notice.set(null);
    this.userForm.reset({
      name: user.name,
      email: user.email,
      role: user.role,
      password: '',
      isActive: user.isActive,
    });
    this.userForm.get('password')?.clearValidators();
    this.userForm
      .get('password')
      ?.setValidators([Validators.minLength(12), Validators.maxLength(256)]);
    this.userForm.get('password')?.updateValueAndValidity();
    this.userForm.get('email')?.disable();
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
    this.userForm.reset();
  }

  protected save(): void {
    if (this.saving() || this.userForm.invalid) {
      if (this.userForm.invalid) {
        this.userForm.markAllAsTouched();
      }
      return;
    }

    const editingId = this.editingId();
    const raw = this.userForm.getRawValue();
    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    if (editingId) {
      const newPassword = raw.password.trim();

      this.adminApi
        .updateUser(editingId, {
          name: raw.name,
          role: raw.role,
          isActive: raw.isActive,
        })
        .pipe(
          finalize(() => this.saving.set(false)),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe({
          next: () => {
            if (newPassword) {
              this.applyNewPassword(editingId, newPassword);
              return;
            }
            this.notice.set('admin.usersPage.saved');
            this.cancelEdit();
            this.load();
          },
          error: () => this.error.set('save'),
        });
      return;
    }

    this.adminApi
      .createUser({
        email: raw.email,
        name: raw.name,
        role: raw.role,
        password: raw.password,
      })
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set('admin.usersPage.saved');
          this.startCreate();
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  private applyNewPassword(userId: string, password: string): void {
    this.adminApi
      .resetUserPassword(userId, password)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notice.set('admin.usersPage.passwordReset');
          this.cancelEdit();
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected askDelete(user: AdminUser): void {
    this.confirmDeleteId.set(user.id);
    this.editingId.set(null);
  }

  protected cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  protected deleteUser(user: AdminUser): void {
    if (this.removingId() || this.confirmDeleteId() !== user.id) {
      return;
    }

    this.removingId.set(user.id);

    this.adminApi
      .deleteUser(user.id)
      .pipe(
        finalize(() => this.removingId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.confirmDeleteId.set(null);
          this.notice.set('admin.usersPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected roleLabel(role: UserRole): string {
    return `admin.usersPage.roles.${role}`;
  }

  protected isSelf(user: AdminUser): boolean {
    return this.currentUserId() === user.id;
  }

  protected lastLogin(user: AdminUser): string {
    if (!user.lastLoginAt) {
      return '—';
    }

    return new Date(user.lastLoginAt).toLocaleString(
      this.language.current() === 'ar' ? 'ar-EG' : 'en-GB',
      { dateStyle: 'medium', timeStyle: 'short' },
    );
  }

  protected createdAt(user: AdminUser): string {
    return new Date(user.createdAt).toLocaleDateString(
      this.language.current() === 'ar' ? 'ar-EG' : 'en-GB',
      { dateStyle: 'medium' },
    );
  }
}
