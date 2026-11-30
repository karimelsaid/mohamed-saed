import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { ContentApiService } from '../../../core/api/content-api.service';
import { ProposalDetail, SiteProfile } from '../../../core/api/content.models';
import { ProposalDocumentComponent } from '../../../shared/ui/proposal-document/proposal-document';
import { LanguageSwitchComponent } from '../../../shared/ui/language-switch/language-switch';

@Component({
  selector: 'app-proposal-preview-page',
  imports: [RouterLink, TranslocoPipe, ProposalDocumentComponent, LanguageSwitchComponent],
  templateUrl: './proposal-preview-page.html',
  styleUrl: './proposal-preview-page.scss',
})
export class ProposalPreviewPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly contentApi = inject(ContentApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);

  protected readonly proposal = signal<ProposalDetail | null>(null);
  protected readonly site = signal<SiteProfile | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);

  protected readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  constructor() {
    if (!this.id) {
      this.error.set(true);
      this.loading.set(false);
      return;
    }

    this.adminApi
      .getProposal(this.id)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (proposal) => this.proposal.set(proposal),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(true);
          }
        },
      });

    this.contentApi
      .getSite()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (site) => this.site.set(site), error: () => undefined });
  }

  protected print(): void {
    this.document.defaultView?.print();
  }
}
