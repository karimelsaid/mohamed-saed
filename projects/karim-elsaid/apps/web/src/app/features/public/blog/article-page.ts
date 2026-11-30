import { Component, computed, effect, inject } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { BlogArticleResolved } from '../../../core/api/content.resolvers';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { SeoService } from '../../../core/seo/seo.service';
import { environment } from '../../../../environments/environment';

@Component({
  selector: 'app-blog-article-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './article-page.html',
  styleUrl: './article-page.scss',
})
export class BlogArticlePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly transloco = inject(TranslocoService);
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly data = this.route.snapshot.data['article'] as BlogArticleResolved;
  protected readonly article = this.data.article;
  protected readonly isPreview = this.route.snapshot.routeConfig?.path === 'blog/preview/:token';

  /**
   * The API renders Markdown and sanitises the resulting HTML with an explicit
   * allowlist before it is returned, so the markup is trusted at this boundary.
   */
  protected readonly content = computed<SafeHtml>(() => {
    const article = this.article;

    if (!article) {
      return '';
    }

    const html = this.language.current() === 'ar' ? article.contentHtmlAr : article.contentHtmlEn;

    return this.sanitizer.bypassSecurityTrustHtml(html);
  });

  protected readonly title = computed(() =>
    this.article
      ? localize(this.article.titleAr, this.article.titleEn, this.language.current())
      : '',
  );

  protected readonly category = computed(() => {
    const category = this.article?.category;

    return category ? localize(category.nameAr, category.nameEn, this.language.current()) : null;
  });

  protected readonly coverAlt = computed(() => {
    const cover = this.article?.cover;

    return cover ? localize(cover.altAr, cover.altEn, this.language.current()) : '';
  });

  protected readonly publishedLabel = computed(() => {
    const publishedAt = this.article?.publishedAt;

    if (!publishedAt) {
      return '';
    }

    return new Intl.DateTimeFormat(this.language.current() === 'ar' ? 'ar-EG' : 'en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(publishedAt));
  });

  protected readonly tags = computed(() => {
    const language = this.language.current();

    return (this.article?.tags ?? []).map((tag) => ({
      slug: tag.slug,
      name: localize(tag.nameAr, tag.nameEn, language),
    }));
  });

  protected readonly previewStatus = computed(() => {
    this.language.current();
    const status = this.article?.status;

    return status ? this.transloco.translate(`admin.blog.statuses.${status}`) : '';
  });

  protected readonly related = computed(() => {
    const language = this.language.current();

    return this.data.related.map((item) => ({
      slug: item.slug,
      title: localize(item.titleAr, item.titleEn, language),
      excerpt: localize(item.excerptAr, item.excerptEn, language),
      readingMinutes: item.readingMinutes,
    }));
  });

  constructor() {
    effect(() => {
      const language = this.language.current();
      const article = this.article;

      if (!article) {
        this.seo.setStructuredData(null);
        return;
      }

      const seoTitle = language === 'ar' ? article.seo.titleAr : article.seo.titleEn;
      const brand = this.transloco.translate('common.brand');
      const title = seoTitle.includes(brand) ? seoTitle : `${seoTitle} — ${brand}`;
      const description =
        (language === 'ar' ? article.seo.descriptionAr : article.seo.descriptionEn) ||
        localize(article.excerptAr, article.excerptEn, language);

      this.seo.apply({
        title,
        description,
        path: this.isPreview
          ? `/blog/preview/${this.route.snapshot.paramMap.get('token') ?? ''}`
          : `/blog/${article.slug}`,
        type: 'article',
        locale: language,
        noindex: this.isPreview,
        canonical: !this.isPreview,
      });

      if (this.isPreview) {
        this.seo.setStructuredData(null);
        return;
      }

      this.seo.setStructuredData({
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: this.title(),
        description,
        inLanguage: language,
        datePublished: article.publishedAt,
        dateModified: article.publishedAt,
        author: article.author
          ? { '@type': 'Person', name: article.author }
          : { '@type': 'Person', name: this.transloco.translate('common.brand') },
        ...(article.cover
          ? {
              image: new URL(article.cover.url, environment.siteUrl).toString(),
            }
          : {}),
      });
    });
  }
}
