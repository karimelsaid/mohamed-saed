import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_BASE_URL } from '../api/api.tokens';
import { AuthService } from './auth.service';

const SESSION = {
  accessToken: 'access-token-value',
  expiresIn: 900,
  user: {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'owner@karim.test',
    name: 'Karim Elsaid',
    role: 'OWNER' as const,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
};

describe('AuthService', () => {
  let service: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api/v1' },
      ],
    });

    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  it('stores the session after login and sends credentials', async () => {
    const result = firstValueFrom(
      service.login({ email: 'owner@karim.test', password: 'secret-value' }),
    );

    const request = http.expectOne('/api/v1/auth/login');

    expect(request.request.withCredentials).toBe(true);
    expect(request.request.body).toEqual({ email: 'owner@karim.test', password: 'secret-value' });

    request.flush({ success: true, data: SESSION, message: 'ok' });

    await expect(result).resolves.toEqual(SESSION.user);
    expect(service.user()).toEqual(SESSION.user);
    expect(service.accessToken()).toBe(SESSION.accessToken);
    expect(service.isAuthenticated()).toBe(true);
  });

  it('shares one refresh request between concurrent callers', async () => {
    const first = firstValueFrom(service.refresh());
    const second = firstValueFrom(service.refresh());

    const request = http.expectOne('/api/v1/auth/refresh');

    request.flush({ success: true, data: SESSION, message: 'ok' });

    await expect(first).resolves.toEqual(SESSION.user);
    await expect(second).resolves.toEqual(SESSION.user);
    expect(service.accessToken()).toBe(SESSION.accessToken);
  });

  it('clears the session when refresh fails', async () => {
    const result = firstValueFrom(service.refresh());
    const request = http.expectOne('/api/v1/auth/refresh');

    request.flush(
      { success: false, message: 'Unauthorized', code: 'UNAUTHORIZED', errors: [] },
      { status: 401, statusText: 'Unauthorized' },
    );

    await expect(result).rejects.toBeTruthy();
    expect(service.isAuthenticated()).toBe(false);
    expect(service.accessToken()).toBeNull();
  });

  it('restores the session once from the refresh cookie', async () => {
    const restored = service.restore();

    const request = http.expectOne('/api/v1/auth/refresh');
    request.flush({ success: true, data: SESSION, message: 'ok' });

    await expect(restored).resolves.toBe(true);
    expect(service.user()).toEqual(SESSION.user);

    // A second call returns the cached session without another request.
    await expect(service.restore()).resolves.toBe(true);
    http.expectNone('/api/v1/auth/refresh');
  });

  it('does not retry restore when the cookie is already known to be invalid', async () => {
    const restored = service.restore();
    const request = http.expectOne('/api/v1/auth/refresh');

    request.flush(
      { success: false, message: 'Unauthorized', code: 'UNAUTHORIZED', errors: [] },
      { status: 401, statusText: 'Unauthorized' },
    );

    await expect(restored).resolves.toBe(false);
    await expect(service.restore()).resolves.toBe(false);
    http.expectNone('/api/v1/auth/refresh');
  });

  it('applies the role hierarchy', async () => {
    const login = firstValueFrom(
      service.login({ email: 'owner@karim.test', password: 'secret-value' }),
    );
    http.expectOne('/api/v1/auth/login').flush({ success: true, data: SESSION, message: 'ok' });
    await login;

    expect(service.hasRole('VIEWER')).toBe(true);
    expect(service.hasRole('OWNER')).toBe(true);
  });
});
