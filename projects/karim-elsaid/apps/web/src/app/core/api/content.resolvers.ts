import { inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRouteSnapshot, ResolveFn } from '@angular/router';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { ContentApiService } from './content-api.service';
import {
  PricingPlan,
  Project,
  PublicArticleDetail,
  PublicArticleList,
  PublicArticleSummary,
  PublicTaxonomy,
  Service,
  SiteProfile,
  Testimonial,
} from './content.models';

export interface HomeResolved {
  site: SiteProfile | null;
  projects: Project[];
  services: Service[];
  testimonials: Testimonial[];
  error: boolean;
}

export interface ProjectsResolved {
  projects: Project[];
  error: boolean;
}

export interface ProjectResolved {
  project: Project | null;
  notFound: boolean;
  error: boolean;
}

export interface ServicesResolved {
  services: Service[];
  plans: PricingPlan[];
  error: boolean;
}

export interface SiteResolved {
  site: SiteProfile | null;
  error: boolean;
}

export interface ContactResolved extends SiteResolved {
  services: Service[];
}

function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}

/**
 * Public pages resolve their data before activation, so the server render
 * includes real content instead of an empty shell. Failures fall back to an
 * empty state instead of cancelling navigation.
 */
export const homeResolver: ResolveFn<HomeResolved> = () => {
  const api = inject(ContentApiService);

  return forkJoin({
    site: api.getSite().pipe(catchError(() => of(null))),
    projects: api.getProjects(true).pipe(catchError(() => of([]))),
    services: api.getServices().pipe(catchError(() => of([]))),
    testimonials: api.getTestimonials().pipe(catchError(() => of([]))),
  }).pipe(
    map((data): HomeResolved => ({
      site: data.site,
      projects: data.projects,
      services: data.services,
      testimonials: data.testimonials,
      error: data.site === null,
    })),
  );
};

export const projectsResolver: ResolveFn<ProjectsResolved> = () => {
  const api = inject(ContentApiService);

  return api.getProjects().pipe(
    map((projects): ProjectsResolved => ({ projects, error: false })),
    catchError(() => of({ projects: [], error: true })),
  );
};

export const projectResolver: ResolveFn<ProjectResolved> = (route: ActivatedRouteSnapshot) => {
  const api = inject(ContentApiService);
  const slug = route.paramMap.get('slug');

  if (!slug) {
    return of({ project: null, notFound: true, error: false });
  }

  return api.getProject(slug).pipe(
    map((project): ProjectResolved => ({ project, notFound: false, error: false })),
    catchError((error: unknown) =>
      of({ project: null, notFound: isNotFound(error), error: !isNotFound(error) }),
    ),
  );
};

export const servicesResolver: ResolveFn<ServicesResolved> = () => {
  const api = inject(ContentApiService);

  return forkJoin({
    services: api.getServices().pipe(catchError(() => of(null))),
    plans: api.getPricing().pipe(catchError(() => of(null))),
  }).pipe(
    map((data): ServicesResolved => ({
      services: data.services ?? [],
      plans: data.plans ?? [],
      error: data.services === null || data.plans === null,
    })),
  );
};

export const aboutResolver: ResolveFn<SiteResolved> = () => {
  const api = inject(ContentApiService);

  return api.getSite().pipe(
    map((site): SiteResolved => ({ site, error: false })),
    catchError(() => of({ site: null, error: true })),
  );
};

export const contactResolver: ResolveFn<ContactResolved> = () => {
  const api = inject(ContentApiService);

  return forkJoin({
    site: api.getSite().pipe(catchError(() => of(null))),
    services: api.getServices().pipe(catchError(() => of([]))),
  }).pipe(
    map((data): ContactResolved => ({
      site: data.site,
      services: data.services,
      error: data.site === null,
    })),
  );
};

// ------------------------------------------------------------- blog & media

export interface BlogResolved {
  articles: PublicArticleList | null;
  categories: PublicTaxonomy[];
  tags: PublicTaxonomy[];
  activeCategory: string | null;
  activeTag: string | null;
  search: string;
  error: boolean;
}

export interface BlogArticleResolved {
  article: PublicArticleDetail | null;
  related: PublicArticleSummary[];
  notFound: boolean;
  error: boolean;
}

export const blogResolver: ResolveFn<BlogResolved> = (route: ActivatedRouteSnapshot) => {
  const api = inject(ContentApiService);
  const params = route.queryParamMap;
  const page = Number(params.get('page') ?? '1');
  const category = params.get('category');
  const tag = params.get('tag');
  const search = params.get('search') ?? '';

  return forkJoin({
    articles: api
      .getArticles({
        page: Number.isFinite(page) && page > 0 ? page : 1,
        category: category ?? undefined,
        tag: tag ?? undefined,
        search: search || undefined,
      })
      .pipe(catchError(() => of(null))),
    categories: api.getArticleCategories().pipe(catchError(() => of([]))),
    tags: api.getArticleTags().pipe(catchError(() => of([]))),
  }).pipe(
    map((data): BlogResolved => ({
      articles: data.articles,
      categories: data.categories,
      tags: data.tags,
      activeCategory: category,
      activeTag: tag,
      search,
      error: data.articles === null,
    })),
  );
};

export const blogArticleResolver: ResolveFn<BlogArticleResolved> = (
  route: ActivatedRouteSnapshot,
) => {
  const api = inject(ContentApiService);
  const slug = route.paramMap.get('slug');

  if (!slug) {
    return of({ article: null, related: [], notFound: true, error: false });
  }

  return api.getArticle(slug).pipe(
    switchMap((article) =>
      api.getArticles({ category: article.category?.slug, pageSize: 4 }).pipe(
        map((list): BlogArticleResolved => ({
          article,
          related: list.items.filter((item) => item.slug !== article.slug).slice(0, 3),
          notFound: false,
          error: false,
        })),
        catchError(() =>
          of({ article, related: [], notFound: false, error: false } as BlogArticleResolved),
        ),
      ),
    ),
    catchError((error: unknown) =>
      of({ article: null, related: [], notFound: isNotFound(error), error: !isNotFound(error) }),
    ),
  );
};

export type BlogPreviewResolved = BlogArticleResolved;

export const blogPreviewResolver: ResolveFn<BlogPreviewResolved> = (
  route: ActivatedRouteSnapshot,
) => {
  const api = inject(ContentApiService);
  const token = route.paramMap.get('token');

  if (!token) {
    return of({ article: null, related: [], notFound: true, error: false });
  }

  return api.getPreviewArticle(token).pipe(
    map((article): BlogPreviewResolved => ({
      article,
      related: [],
      notFound: false,
      error: false,
    })),
    catchError((error: unknown) =>
      of({
        article: null,
        related: [],
        notFound: isNotFound(error),
        error: !isNotFound(error),
      }),
    ),
  );
};
