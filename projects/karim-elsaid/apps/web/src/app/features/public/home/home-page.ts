import { Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { HomeResolved } from '../../../core/api/content.resolvers';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { SeoService } from '../../../core/seo/seo.service';

@Component({
  selector: 'app-home-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './home-page.html',
  styleUrl: './home-page.scss',
})
export class HomePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);

  protected readonly data = this.route.snapshot.data['home'] as HomeResolved;
  protected readonly site = this.data.site;

  protected readonly stats = computed(() => {
    const site = this.site;

    if (!site) {
      return [];
    }

    return [
      { labelKey: 'home.stats.years', value: String(site.yearsExperience) },
      { labelKey: 'home.stats.projects', value: String(site.projectsCount) },
      { labelKey: 'home.stats.satisfaction', value: `${site.satisfaction}%` },
    ];
  });

  protected readonly projects = computed(() => {
    const language = this.language.current();

    return this.data.projects.map((project) => ({
      slug: project.slug,
      title: localize(project.titleAr, project.titleEn, language),
      category: localize(project.categoryAr, project.categoryEn, language),
      summary: localize(project.summaryAr, project.summaryEn, language),
      technologies: project.technologies,
    }));
  });

  protected readonly services = computed(() => {
    const language = this.language.current();

    return this.data.services.slice(0, 3).map((service, index) => ({
      slug: service.slug,
      index: String(index + 1).padStart(2, '0'),
      title: localize(service.titleAr, service.titleEn, language),
      description: localize(service.descriptionAr, service.descriptionEn, language),
    }));
  });

  protected readonly testimonials = computed(() => {
    const language = this.language.current();

    return this.data.testimonials.slice(0, 3).map((testimonial) => ({
      id: testimonial.id,
      name: testimonial.clientName,
      role: localize(testimonial.clientRoleAr, testimonial.clientRoleEn, language),
      quote: localize(testimonial.quoteAr, testimonial.quoteEn, language),
      rating: testimonial.rating,
      stars: testimonial.rating ? '★'.repeat(testimonial.rating) : '',
    }));
  });

  protected readonly aboutText = computed(() =>
    this.site ? localize(this.site.aboutAr, this.site.aboutEn, this.language.current()) : '',
  );

  protected readonly hasSampleProjects = this.data.projects.some((project) => project.isSample);
  protected readonly hasSampleTestimonials = this.data.testimonials.some(
    (testimonial) => testimonial.isSample,
  );

  constructor() {
    effect(() => {
      const language = this.language.current();
      const site = this.site;

      this.seo.apply({
        title: site
          ? `${localize(site.brandNameAr, site.brandNameEn, language)} — ${localize(site.roleAr, site.roleEn, language)}`
          : 'Karim Elsaid — Software Engineer',
        description: site ? localize(site.introAr, site.introEn, language) : '',
        path: '/',
        locale: language,
      });

      this.seo.setStructuredData(
        site
          ? {
              '@context': 'https://schema.org',
              '@type': 'Person',
              name: localize(site.brandNameAr, site.brandNameEn, language),
              jobTitle: localize(site.roleAr, site.roleEn, language),
              description: localize(site.introAr, site.introEn, language),
              email: site.email,
              address: {
                '@type': 'PostalAddress',
                addressLocality: localize(site.locationAr, site.locationEn, language),
              },
              knowsAbout: site.skills,
            }
          : null,
      );
    });
  }

  protected text(ar: string | null, en: string | null): string {
    return localize(ar, en, this.language.current());
  }
}
