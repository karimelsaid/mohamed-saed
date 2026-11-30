import { Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { ProjectsResolved } from '../../../core/api/content.resolvers';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { SeoService } from '../../../core/seo/seo.service';

@Component({
  selector: 'app-work-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './work-page.html',
  styleUrl: './work-page.scss',
})
export class WorkPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly transloco = inject(TranslocoService);

  protected readonly data = this.route.snapshot.data['projects'] as ProjectsResolved;

  protected readonly projects = computed(() => {
    const language = this.language.current();

    return this.data.projects.map((project) => ({
      slug: project.slug,
      title: localize(project.titleAr, project.titleEn, language),
      category: localize(project.categoryAr, project.categoryEn, language),
      summary: localize(project.summaryAr, project.summaryEn, language),
      year: project.year,
      technologies: project.technologies,
      isSample: project.isSample,
    }));
  });

  protected readonly hasSample = computed(() =>
    this.projects().some((project) => project.isSample),
  );

  constructor() {
    effect(() => {
      const language = this.language.current();

      this.seo.apply({
        title: `${this.transloco.translate('work.title')} — ${this.transloco.translate('common.brand')}`,
        description: this.transloco.translate('work.description'),
        path: '/work',
        locale: language,
      });
    });
  }
}
