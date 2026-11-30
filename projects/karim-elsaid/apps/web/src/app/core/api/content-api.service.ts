import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';
import { ApiSuccessResponse } from './api.models';
import {
  PricingPlan,
  Project,
  PublicArticleDetail,
  PublicArticleList,
  PublicProposal,
  PublicTaxonomy,
  Service,
  SiteProfile,
  Testimonial,
} from './content.models';

@Injectable({ providedIn: 'root' })
export class ContentApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  getSite(): Observable<SiteProfile> {
    return this.http
      .get<ApiSuccessResponse<SiteProfile>>(`${this.baseUrl}/public/site`)
      .pipe(map((response) => response.data));
  }

  getProjects(featuredOnly = false): Observable<Project[]> {
    const query = featuredOnly ? '?featured=true' : '';

    return this.http
      .get<ApiSuccessResponse<Project[]>>(`${this.baseUrl}/public/projects${query}`)
      .pipe(map((response) => response.data));
  }

  getProject(slug: string): Observable<Project> {
    return this.http
      .get<ApiSuccessResponse<Project>>(
        `${this.baseUrl}/public/projects/${encodeURIComponent(slug)}`,
      )
      .pipe(map((response) => response.data));
  }

  getServices(): Observable<Service[]> {
    return this.http
      .get<ApiSuccessResponse<Service[]>>(`${this.baseUrl}/public/services`)
      .pipe(map((response) => response.data));
  }

  getPricing(): Observable<PricingPlan[]> {
    return this.http
      .get<ApiSuccessResponse<PricingPlan[]>>(`${this.baseUrl}/public/pricing`)
      .pipe(map((response) => response.data));
  }

  getTestimonials(): Observable<Testimonial[]> {
    return this.http
      .get<ApiSuccessResponse<Testimonial[]>>(`${this.baseUrl}/public/testimonials`)
      .pipe(map((response) => response.data));
  }

  getPublicProposal(token: string): Observable<PublicProposal> {
    return this.http
      .get<ApiSuccessResponse<PublicProposal>>(
        `${this.baseUrl}/public/proposals/${encodeURIComponent(token)}`,
      )
      .pipe(map((response) => response.data));
  }

  acceptPublicProposal(token: string, acceptedByName: string): Observable<PublicProposal> {
    return this.http
      .post<ApiSuccessResponse<PublicProposal>>(
        `${this.baseUrl}/public/proposals/${encodeURIComponent(token)}/accept`,
        { acceptedByName },
      )
      .pipe(map((response) => response.data));
  }

  getArticles(params: {
    category?: string;
    tag?: string;
    search?: string;
    featured?: boolean;
    page?: number;
    pageSize?: number;
  }): Observable<PublicArticleList> {
    let httpParams = new HttpParams()
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 9));

    if (params.category) {
      httpParams = httpParams.set('category', params.category);
    }
    if (params.tag) {
      httpParams = httpParams.set('tag', params.tag);
    }
    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }
    if (params.featured) {
      httpParams = httpParams.set('featured', 'true');
    }

    return this.http
      .get<ApiSuccessResponse<PublicArticleList>>(`${this.baseUrl}/public/articles`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getArticle(slug: string): Observable<PublicArticleDetail> {
    return this.http
      .get<ApiSuccessResponse<PublicArticleDetail>>(
        `${this.baseUrl}/public/articles/${encodeURIComponent(slug)}`,
      )
      .pipe(map((response) => response.data));
  }

  getPreviewArticle(token: string): Observable<PublicArticleDetail> {
    return this.http
      .get<ApiSuccessResponse<PublicArticleDetail>>(
        `${this.baseUrl}/public/articles/preview/${encodeURIComponent(token)}`,
      )
      .pipe(map((response) => response.data));
  }

  getArticleCategories(): Observable<PublicTaxonomy[]> {
    return this.http
      .get<ApiSuccessResponse<PublicTaxonomy[]>>(`${this.baseUrl}/public/article-categories`)
      .pipe(map((response) => response.data));
  }

  getArticleTags(): Observable<PublicTaxonomy[]> {
    return this.http
      .get<ApiSuccessResponse<PublicTaxonomy[]>>(`${this.baseUrl}/public/article-tags`)
      .pipe(map((response) => response.data));
  }
}
