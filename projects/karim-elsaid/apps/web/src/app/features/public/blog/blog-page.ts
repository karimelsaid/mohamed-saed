import { Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { BlogResolved } from '../../../core/api/content.resolvers';
import { PublicArticleSummary } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { SeoService } from '../../../core/seo/seo.service';

interface ArticleCard {
  slug: string;
  title: string;
  excerpt: string;
  category: string | null;
  coverUrl: string | null;
  coverAlt: string;
  readingMinutes: number;
  publishedLabel: string;
  featured: boolean;
  tags: string[];
}

@Component({
  selector: 'app-blog-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './blog-page.html',
  styleUrl: './blog-page.scss',
})
export class BlogPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly transloco = inject(TranslocoService);

  protected readonly data = this.route.snapshot.data['blog'] as BlogResolved;
  protected readonly searchTerm = signal(this.data.search);

  protected readonly categories = computed(() =>
    this.data.categories
      .filter((category) => category.articleCount > 0)
      .map((category) => ({
        slug: category.slug,
        name: localize(category.nameAr, category.nameEn, this.language.current()),
        count: category.articleCount,
        active: category.slug === this.data.activeCategory,
      })),
  );

  protected readonly tags = computed(() =>
    this.data.tags.map((tag) => ({
      slug: tag.slug,
      name: localize(tag.nameAr, tag.nameEn, this.language.current()),
      active: tag.slug === this.data.activeTag,
    })),
  );

  protected readonly cards = computed(() => {
    const items = this.data.articles?.items ?? [];
    const language = this.language.current();

    return items.map((article) => this.toCard(article, language));
  });

  protected readonly total = this.data.articles?.total ?? 0;
  protected readonly page = this.data.articles?.page ?? 1;
  protected readonly totalPages = this.data.articles?.totalPages ?? 1;
  protected readonly hasFilters = computed(() =>
    Boolean(this.data.activeCategory || this.data.activeTag || this.data.search),
  );

  constructor() {
    effect(() => {
      const language = this.language.current();
      const suffix = this.transloco.translate('common.brand');

      this.seo.apply({
        title: `${this.transloco.translate('blog.title')} — ${suffix}`,
        description: this.transloco.translate('blog.description'),
        path: '/blog',
        locale: language,
      });
      this.seo.setStructuredData({
        '@context': 'https://schema.org',
        '@type': 'Blog',
        name: this.transloco.translate('blog.title'),
        inLanguage: language,
      });
    });
  }

  protected submitSearch(value: string): void {
    const search = value.trim();

    void this.router.navigate(['/blog'], {
      queryParams: {
        search: search || null,
        category: this.data.activeCategory,
        tag: this.data.activeTag,
      },
    });
  }

  private toCard(article: PublicArticleSummary, language: 'ar' | 'en'): ArticleCard {
    return {
      slug: article.slug,
      title: localize(article.titleAr, article.titleEn, language),
      excerpt: localize(article.excerptAr, article.excerptEn, language),
      category: article.category
        ? localize(article.category.nameAr, article.category.nameEn, language)
        : null,
      coverUrl: article.cover?.url ?? null,
      coverAlt: article.cover ? localize(article.cover.altAr, article.cover.altEn, language) : '',
      readingMinutes: article.readingMinutes,
      publishedLabel: article.publishedAt
        ? new Intl.DateTimeFormat(language === 'ar' ? 'ar-EG' : 'en-GB', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          }).format(new Date(article.publishedAt))
        : '',
      featured: article.featured,
      tags: article.tags.map((tag) => localize(tag.nameAr, tag.nameEn, language)),
    };
  }
}
