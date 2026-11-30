import { Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { SiteResolved } from '../../../core/api/content.resolvers';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { SeoService } from '../../../core/seo/seo.service';

@Component({
  selector: 'app-about-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './about-page.html',
  styleUrl: './about-page.scss',
})
export class AboutPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly transloco = inject(TranslocoService);

  protected readonly data = this.route.snapshot.data['about'] as SiteResolved;

  protected readonly profile = computed(() => {
    const site = this.data.site;

    if (!site) {
      return null;
    }

    const language = this.language.current();

    return {
      name: localize(site.brandNameAr, site.brandNameEn, language),
      role: localize(site.roleAr, site.roleEn, language),
      headline: localize(site.headlineAr, site.headlineEn, language),
      intro: localize(site.introAr, site.introEn, language),
      about: localize(site.aboutAr, site.aboutEn, language)
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean),
      availability: localize(site.availabilityAr, site.availabilityEn, language),
      location: localize(site.locationAr, site.locationEn, language),
      email: site.email,
      phone: site.phone,
      skills: site.skills,
      yearsExperience: site.yearsExperience,
      projectsCount: site.projectsCount,
      satisfaction: site.satisfaction,
      isSample: site.isSample,
    };
  });

  constructor() {
    effect(() => {
      const language = this.language.current();
      const profile = this.profile();

      if (!profile) {
        return;
      }

      this.seo.apply({
        title: `${this.transloco.translate('about.eyebrow')} — ${profile.name}`,
        description: profile.intro,
        path: '/about',
        locale: language,
      });
    });
  }
}
