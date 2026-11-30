import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import {
  catchError,
  finalize,
  firstValueFrom,
  map,
  Observable,
  of,
  shareReplay,
  tap,
  throwError,
} from 'rxjs';
import { API_BASE_URL } from '../api/api.tokens';
import { ApiSuccessResponse } from '../api/api.models';
import {
  AuthSession,
  AuthSessionResponse,
  AuthUser,
  ChangePasswordPayload,
  ChangePasswordResult,
  LoginPayload,
  ROLE_RANK,
  RevokeOtherSessionsResult,
  RevokeSessionResult,
  UserRole,
} from './auth.models';

/**
 * Holds the access token in memory and the authenticated user in a signal.
 * The refresh token lives in an httpOnly cookie that JavaScript never sees.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly userState = signal<AuthUser | null>(null);
  private readonly accessTokenState = signal<string | null>(null);

  readonly user = this.userState.asReadonly();
  readonly accessToken = this.accessTokenState.asReadonly();
  readonly isAuthenticated = computed(() => this.userState() !== null);

  private refreshInFlight$: Observable<AuthUser> | null = null;
  private restorePromise: Promise<boolean> | null = null;
  private restoreAttempted = false;

  login(payload: LoginPayload): Observable<AuthUser> {
    return this.http
      .post<ApiSuccessResponse<AuthSessionResponse>>(`${this.baseUrl}/auth/login`, payload, {
        withCredentials: true,
      })
      .pipe(
        map((response) => response.data),
        tap((session) => this.applySession(session)),
        map((session) => session.user),
      );
  }

  /**
   * Rotates the refresh session. Concurrent callers share one request so a
   * burst of 401 responses cannot replay a single refresh token.
   */
  refresh(): Observable<AuthUser> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }

    const request$ = this.http
      .post<ApiSuccessResponse<AuthSessionResponse>>(
        `${this.baseUrl}/auth/refresh`,
        {},
        { withCredentials: true },
      )
      .pipe(
        map((response) => response.data),
        tap((session) => this.applySession(session)),
        map((session) => session.user),
        catchError((error: unknown) => {
          this.clearSession();
          return throwError(() => error);
        }),
        finalize(() => {
          this.refreshInFlight$ = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );

    this.refreshInFlight$ = request$;

    return request$;
  }

  logout(): Observable<void> {
    return this.http
      .post<ApiSuccessResponse<unknown>>(
        `${this.baseUrl}/auth/logout`,
        {},
        { withCredentials: true },
      )
      .pipe(
        map(() => undefined),
        finalize(() => this.clearSession()),
      );
  }

  /**
   * Tries to turn the httpOnly refresh cookie into a fresh access token.
   * Runs at most once per page load unless `force` is set.
   */
  restore(force = false): Promise<boolean> {
    if (this.userState()) {
      return Promise.resolve(true);
    }

    if (!isPlatformBrowser(this.platformId)) {
      return Promise.resolve(false);
    }

    if (this.restorePromise) {
      return this.restorePromise;
    }

    if (this.restoreAttempted && !force) {
      return Promise.resolve(false);
    }

    this.restoreAttempted = true;
    this.restorePromise = firstValueFrom(
      this.refresh().pipe(
        map(() => true),
        catchError(() => of(false)),
      ),
    ).finally(() => {
      this.restorePromise = null;
    });

    return this.restorePromise;
  }

  changePassword(payload: ChangePasswordPayload): Observable<ChangePasswordResult> {
    return this.http
      .post<ApiSuccessResponse<ChangePasswordResult>>(
        `${this.baseUrl}/auth/change-password`,
        payload,
      )
      .pipe(
        map((response) => response.data),
        // Every session is revoked server-side, including this one.
        tap(() => this.clearSession()),
      );
  }

  listSessions(): Observable<AuthSession[]> {
    return this.http
      .get<ApiSuccessResponse<AuthSession[]>>(`${this.baseUrl}/auth/sessions`)
      .pipe(map((response) => response.data));
  }

  revokeSession(id: string): Observable<RevokeSessionResult> {
    return this.http
      .delete<ApiSuccessResponse<RevokeSessionResult>>(`${this.baseUrl}/auth/sessions/${id}`)
      .pipe(
        map((response) => response.data),
        tap((result) => {
          if (result.current) {
            this.clearSession();
          }
        }),
      );
  }

  revokeOtherSessions(): Observable<RevokeOtherSessionsResult> {
    return this.http
      .delete<ApiSuccessResponse<RevokeOtherSessionsResult>>(`${this.baseUrl}/auth/sessions`)
      .pipe(map((response) => response.data));
  }

  hasRole(minimum: UserRole): boolean {
    const user = this.userState();

    return user ? ROLE_RANK[user.role] >= ROLE_RANK[minimum] : false;
  }

  clearSession(): void {
    this.userState.set(null);
    this.accessTokenState.set(null);
  }

  private applySession(session: AuthSessionResponse): void {
    this.accessTokenState.set(session.accessToken);
    this.userState.set(session.user);
  }
}
