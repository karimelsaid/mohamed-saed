import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/**
 * Allows the route only after an in-memory session exists or the refresh
 * cookie produced one. Otherwise sends the visitor to the login page.
 */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const platformId = inject(PLATFORM_ID);

  // The admin area is client-rendered, so there is nothing to guard on the server.
  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  if (auth.isAuthenticated() || (await auth.restore())) {
    return true;
  }

  return router.createUrlTree(['/admin/login'], {
    queryParams: { redirectTo: state.url },
  });
};
