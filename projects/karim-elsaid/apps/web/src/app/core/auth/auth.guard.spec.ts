import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { authGuard } from './auth.guard';
import { AuthService } from './auth.service';

const route = {} as ActivatedRouteSnapshot;
const state = { url: '/admin/leads' } as RouterStateSnapshot;

describe('authGuard', () => {
  it('allows an authenticated user', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { isAuthenticated: () => true, restore: () => Promise.resolve(false) },
        },
      ],
    });

    const result = await TestBed.runInInjectionContext(() => authGuard(route, state));

    expect(result).toBe(true);
  });

  it('restores the session from the refresh cookie', async () => {
    const restore = vi.fn().mockResolvedValue(true);

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { isAuthenticated: () => false, restore },
        },
      ],
    });

    const result = await TestBed.runInInjectionContext(() => authGuard(route, state));

    expect(result).toBe(true);
    expect(restore).toHaveBeenCalledOnce();
  });

  it('redirects anonymous visitors to the login page with a return URL', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { isAuthenticated: () => false, restore: () => Promise.resolve(false) },
        },
      ],
    });

    const result = await TestBed.runInInjectionContext(() => authGuard(route, state));

    expect(result).toBeInstanceOf(UrlTree);

    const router = TestBed.inject(Router);

    expect(router.serializeUrl(result as UrlTree)).toBe('/admin/login?redirectTo=%2Fadmin%2Fleads');
  });
});
