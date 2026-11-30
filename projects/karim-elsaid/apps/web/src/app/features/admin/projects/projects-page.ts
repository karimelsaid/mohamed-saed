import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  Project,
  ProjectPayload,
  Testimonial,
  TestimonialPayload,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

@Component({
  selector: 'app-projects-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './projects-page.html',
  styleUrl: './projects-page.scss',
})
export class ProjectsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly projects = signal<Project[]>([]);
  protected readonly testimonials = signal<Testimonial[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<'load' | 'save' | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly savingProject = signal(false);
  protected readonly savingTestimonial = signal(false);
  protected readonly editingProjectId = signal<string | null>(null);
  protected readonly editingTestimonialId = signal<string | null>(null);
  protected readonly removeProjectId = signal<string | null>(null);
  protected readonly removeTestimonialId = signal<string | null>(null);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canAdmin = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly projectForm = this.fb.group({
    slug: ['', [Validators.required, Validators.pattern(SLUG_PATTERN)]],
    titleAr: ['', [Validators.required, Validators.maxLength(180)]],
    titleEn: ['', [Validators.required, Validators.maxLength(180)]],
    categoryAr: ['', [Validators.required, Validators.maxLength(80)]],
    categoryEn: ['', [Validators.required, Validators.maxLength(80)]],
    summaryAr: ['', [Validators.required, Validators.maxLength(400)]],
    summaryEn: ['', [Validators.required, Validators.maxLength(400)]],
    descriptionAr: ['', Validators.required],
    descriptionEn: ['', Validators.required],
    technologies: [''],
    coverImageUrl: [''],
    projectUrl: [''],
    clientName: [''],
    year: ['', [Validators.min(1900), Validators.max(2200)]],
    featured: false,
    isPublished: false,
    sortOrder: [0, [Validators.min(0), Validators.max(10_000)]],
  });

  protected readonly testimonialForm = this.fb.group({
    clientName: ['', [Validators.required, Validators.maxLength(160)]],
    clientRoleAr: ['', [Validators.required, Validators.maxLength(160)]],
    clientRoleEn: ['', [Validators.required, Validators.maxLength(160)]],
    quoteAr: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(2000)]],
    quoteEn: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(2000)]],
    rating: ['', [Validators.min(1), Validators.max(5)]],
    isPublished: false,
    sortOrder: [0, [Validators.min(0), Validators.max(10_000)]],
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getAdminProjects()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (projects) => this.projects.set(projects),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });

    this.adminApi
      .getAdminTestimonials()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (testimonials) => this.testimonials.set(testimonials),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  // ---------------------------------------------------------------- projects

  protected newProject(): void {
    this.editingProjectId.set(null);
    this.removeProjectId.set(null);
    this.projectForm.reset({
      slug: '',
      titleAr: '',
      titleEn: '',
      categoryAr: '',
      categoryEn: '',
      summaryAr: '',
      summaryEn: '',
      descriptionAr: '',
      descriptionEn: '',
      technologies: '',
      coverImageUrl: '',
      projectUrl: '',
      clientName: '',
      year: '',
      featured: false,
      isPublished: false,
      sortOrder: 0,
    });
  }

  protected editProject(project: Project): void {
    this.editingProjectId.set(project.id);
    this.removeProjectId.set(null);
    this.projectForm.reset({
      slug: project.slug,
      titleAr: project.titleAr,
      titleEn: project.titleEn,
      categoryAr: project.categoryAr,
      categoryEn: project.categoryEn,
      summaryAr: project.summaryAr,
      summaryEn: project.summaryEn,
      descriptionAr: project.descriptionAr,
      descriptionEn: project.descriptionEn,
      technologies: (project.technologies ?? []).join(', '),
      coverImageUrl: project.coverImageUrl ?? '',
      projectUrl: project.projectUrl ?? '',
      clientName: project.clientName ?? '',
      year: project.year === null ? '' : String(project.year),
      featured: project.featured,
      isPublished: project.isPublished,
      sortOrder: project.sortOrder,
    });
  }

  protected saveProject(): void {
    if (!this.canWrite() || this.savingProject()) {
      return;
    }

    if (this.projectForm.invalid) {
      this.projectForm.markAllAsTouched();
      return;
    }

    const raw = this.projectForm.getRawValue();
    const payload: ProjectPayload = {
      slug: raw.slug.trim(),
      titleAr: raw.titleAr.trim(),
      titleEn: raw.titleEn.trim(),
      categoryAr: raw.categoryAr.trim(),
      categoryEn: raw.categoryEn.trim(),
      summaryAr: raw.summaryAr.trim(),
      summaryEn: raw.summaryEn.trim(),
      descriptionAr: raw.descriptionAr.trim(),
      descriptionEn: raw.descriptionEn.trim(),
      technologies: raw.technologies
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      coverImageUrl: raw.coverImageUrl.trim() || null,
      projectUrl: raw.projectUrl.trim() || null,
      clientName: raw.clientName.trim() || null,
      year: raw.year.trim() === '' ? null : Number(raw.year),
      featured: raw.featured,
      isPublished: raw.isPublished,
      sortOrder: Number(raw.sortOrder) || 0,
    };

    const editedId = this.editingProjectId();
    this.savingProject.set(true);
    this.error.set(null);
    this.notice.set(null);

    const request = editedId
      ? this.adminApi.updateProject(editedId, payload)
      : this.adminApi.createProject(payload);

    request
      .pipe(
        finalize(() => this.savingProject.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (project) => {
          this.editingProjectId.set(project.id);
          this.notice.set('admin.projectsPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected confirmRemoveProject(id: string): void {
    this.removeProjectId.set(this.removeProjectId() === id ? null : id);
  }

  protected removeProject(id: string): void {
    if (!this.canAdmin()) {
      return;
    }

    this.adminApi
      .deleteProject(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.removeProjectId.set(null);
          if (this.editingProjectId() === id) {
            this.newProject();
          }
          this.notice.set('admin.projectsPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  // ------------------------------------------------------------ testimonials

  protected newTestimonial(): void {
    this.editingTestimonialId.set(null);
    this.removeTestimonialId.set(null);
    this.testimonialForm.reset({
      clientName: '',
      clientRoleAr: '',
      clientRoleEn: '',
      quoteAr: '',
      quoteEn: '',
      rating: '',
      isPublished: false,
      sortOrder: 0,
    });
  }

  protected editTestimonial(testimonial: Testimonial): void {
    this.editingTestimonialId.set(testimonial.id);
    this.removeTestimonialId.set(null);
    this.testimonialForm.reset({
      clientName: testimonial.clientName,
      clientRoleAr: testimonial.clientRoleAr,
      clientRoleEn: testimonial.clientRoleEn,
      quoteAr: testimonial.quoteAr,
      quoteEn: testimonial.quoteEn,
      rating: testimonial.rating === null ? '' : String(testimonial.rating),
      isPublished: testimonial.isPublished,
      sortOrder: testimonial.sortOrder,
    });
  }

  protected saveTestimonial(): void {
    if (!this.canWrite() || this.savingTestimonial()) {
      return;
    }

    if (this.testimonialForm.invalid) {
      this.testimonialForm.markAllAsTouched();
      return;
    }

    const raw = this.testimonialForm.getRawValue();
    const payload: TestimonialPayload = {
      clientName: raw.clientName.trim(),
      clientRoleAr: raw.clientRoleAr.trim(),
      clientRoleEn: raw.clientRoleEn.trim(),
      quoteAr: raw.quoteAr.trim(),
      quoteEn: raw.quoteEn.trim(),
      rating: raw.rating.trim() === '' ? null : Number(raw.rating),
      isPublished: raw.isPublished,
      sortOrder: Number(raw.sortOrder) || 0,
    };

    const editedId = this.editingTestimonialId();
    this.savingTestimonial.set(true);
    this.error.set(null);
    this.notice.set(null);

    const request = editedId
      ? this.adminApi.updateTestimonial(editedId, payload)
      : this.adminApi.createTestimonial(payload);

    request
      .pipe(
        finalize(() => this.savingTestimonial.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (testimonial) => {
          this.editingTestimonialId.set(testimonial.id);
          this.notice.set('admin.projectsPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected confirmRemoveTestimonial(id: string): void {
    this.removeTestimonialId.set(this.removeTestimonialId() === id ? null : id);
  }

  protected removeTestimonial(id: string): void {
    if (!this.canAdmin()) {
      return;
    }

    this.adminApi
      .deleteTestimonial(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.removeTestimonialId.set(null);
          if (this.editingTestimonialId() === id) {
            this.newTestimonial();
          }
          this.notice.set('admin.projectsPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }
}
