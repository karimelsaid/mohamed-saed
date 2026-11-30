import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

/** Marks a request that has already been retried after a token refresh. */
const RETRIED_AFTER_REFRESH = new HttpContextToken<boolean>(() => false);

const UNPROTECTED_AUTH_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout'];

function isApiRequest(url: string): boolean {
  return url.includes('/api/v1/');
}

function isUnprotectedAuthRequest(url: string): boolean {
  return UNPROTECTED_AUTH_PATHS.some((path) => url.includes(path));
}

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isApiRequest(request.url)) {
    return next(request);
  }

  const auth = inject(AuthService);
  const accessToken = auth.accessToken();

  const authorized =
    accessToken && !isUnprotectedAuthRequest(request.url)
      ? request.clone({ setHeaders: { Authorization: `Bearer ${accessToken}` } })
      : request;

  return next(authorized).pipe(
    catchError((error: unknown) => {
      if (
        !(error instanceof HttpErrorResponse) ||
        error.status !== 401 ||
        isUnprotectedAuthRequest(request.url) ||
        request.context.get(RETRIED_AFTER_REFRESH)
      ) {
        return throwError(() => error);
      }

      return auth.refresh().pipe(
        switchMap(() => {
          const refreshedToken = auth.accessToken();
          const retried = request.clone({
            context: request.context.set(RETRIED_AFTER_REFRESH, true),
            setHeaders: refreshedToken ? { Authorization: `Bearer ${refreshedToken}` } : {},
          });

          return next(retried);
        }),
        catchError((refreshError: unknown) => throwError(() => refreshError)),
      );
    }),
  );
};
