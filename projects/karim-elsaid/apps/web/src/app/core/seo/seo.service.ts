import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { environment } from '../../../environments/environment';

export interface PageMetadata {
  title: string;
  description: string;
  path: string;
  type?: 'website' | 'article';
  locale?: 'ar' | 'en';
  noindex?: boolean;
  canonical?: boolean;
}

const STRUCTURED_DATA_ID = 'karim-platform-structured-data';

@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);

  apply(metadata: PageMetadata): void {
    const url = new URL(metadata.path, environment.siteUrl).toString();
    const type = metadata.type ?? 'website';

    this.title.setTitle(metadata.title);
    this.meta.updateTag({ name: 'description', content: metadata.description });
    this.meta.updateTag({ property: 'og:title', content: metadata.title });
    this.meta.updateTag({ property: 'og:description', content: metadata.description });
    this.meta.updateTag({ property: 'og:type', content: type });
    this.meta.updateTag({ property: 'og:url', content: url });
    this.meta.updateTag({ property: 'og:site_name', content: 'Karim Elsaid' });
    this.meta.updateTag({
      property: 'og:locale',
      content: metadata.locale === 'en' ? 'en_US' : 'ar_EG',
    });
    this.meta.updateTag({ name: 'twitter:card', content: 'summary' });
    this.meta.updateTag({ name: 'twitter:title', content: metadata.title });
    this.meta.updateTag({ name: 'twitter:description', content: metadata.description });
    this.meta.updateTag({
      name: 'robots',
      content: metadata.noindex ? 'noindex, nofollow' : 'index, follow',
    });
    if (metadata.canonical === false) {
      this.document.head.querySelector('link[rel="canonical"]')?.remove();
    } else {
      this.setCanonical(url);
    }
  }

  setStructuredData(data: Record<string, unknown> | null): void {
    const existing = this.document.getElementById(STRUCTURED_DATA_ID);

    if (!data) {
      existing?.remove();
      return;
    }

    const script = existing ?? this.document.createElement('script');
    script.id = STRUCTURED_DATA_ID;
    script.setAttribute('type', 'application/ld+json');
    script.textContent = JSON.stringify(data);

    if (!existing) {
      this.document.head.appendChild(script);
    }
  }

  private setCanonical(url: string): void {
    let link = this.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');

    if (!link) {
      link = this.document.createElement('link');
      link.setAttribute('rel', 'canonical');
      this.document.head.appendChild(link);
    }

    link.setAttribute('href', url);
  }
}
