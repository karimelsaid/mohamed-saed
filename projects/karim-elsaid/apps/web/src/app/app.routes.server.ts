import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  {
    path: 'admin/**',
    renderMode: RenderMode.Client,
  },
  {
    // Public pages read live content from the API, so they are rendered per
    // request instead of being frozen at build time.
    path: '**',
    renderMode: RenderMode.Server,
  },
];
