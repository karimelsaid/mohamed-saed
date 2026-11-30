import { Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { ProjectResolved } from '../../../core/api/content.resolvers';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { SeoService } from '../../../core/seo/seo.service';

@Component({
  selector: 'app-project-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './project-page.html',
  styleUrl: './project-page.scss',
})
export class ProjectPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly transloco = inject(TranslocoService);

  protected readonly data = this.route.snapshot.data['project'] as ProjectResolved;

  protected readonly project = computed(() => {
    const project = this.data.project;

    if (!project) {
      return null;
    }

    const language = this.language.current();
    const description = localize(project.descriptionAr, project.descriptionEn, language);

    return {
      slug: project.slug,
      title: localize(project.titleAr, project.titleEn, language),
      category: localize(project.categoryAr, project.categoryEn, language),
      summary: localize(project.summaryAr, project.summaryEn, language),
      paragraphs: description
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean),
      technologies: project.technologies,
      clientName: project.clientName,
      year: project.year,
      projectUrl: project.projectUrl,
      isSample: project.isSample,
    };
  });

  constructor() {
    effect(() => {
      const language = this.language.current();
      const project = this.project();

      if (!project) {
        return;
      }

      this.seo.apply({
        title: `${project.title} — ${this.transloco.translate('common.brand')}`,
        description: project.summary,
        path: `/work/${project.slug}`,
        type: 'article',
        locale: language,
      });

      this.seo.setStructuredData({
        '@context': 'https://schema.org',
        '@type': 'CreativeWork',
        name: project.title,
        description: project.summary,
        inLanguage: language,
        keywords: project.technologies.join(', '),
      });
    });
  }
}
