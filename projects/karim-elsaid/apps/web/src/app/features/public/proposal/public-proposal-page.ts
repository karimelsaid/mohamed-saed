import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Meta } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { ContentApiService } from '../../../core/api/content-api.service';
import { PublicProposal, SiteProfile } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { LanguageSwitchComponent } from '../../../shared/ui/language-switch/language-switch';
import { ProposalDocumentComponent } from '../../../shared/ui/proposal-document/proposal-document';

type PublicState = 'loading' | 'ready' | 'accepted' | 'invalid' | 'gone' | 'error';

@Component({
  selector: 'app-public-proposal-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    LanguageSwitchComponent,
    ProposalDocumentComponent,
  ],
  templateUrl: './public-proposal-page.html',
  styleUrl: './public-proposal-page.scss',
})
export class PublicProposalPageComponent {
  private readonly contentApi = inject(ContentApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);
  private readonly language = inject(LanguageService);

  protected readonly proposal = signal<PublicProposal | null>(null);
  protected readonly site = signal<SiteProfile | null>(null);
  protected readonly state = signal<PublicState>('loading');
  protected readonly accepting = signal(false);
  protected readonly acceptError = signal(false);

  protected readonly acceptForm = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.minLength(2), Validators.maxLength(160)],
  });

  private readonly token = this.route.snapshot.paramMap.get('token') ?? '';

  constructor() {
    this.meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });

    this.load();

    this.contentApi
      .getSite()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (site) => this.site.set(site), error: () => undefined });
  }

  protected load(): void {
    if (!this.token) {
      this.state.set('invalid');
      return;
    }

    this.state.set('loading');
    this.acceptError.set(false);

    this.contentApi
      .getPublicProposal(this.token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (proposal) => {
          this.proposal.set(proposal);
          this.state.set(proposal.status === 'ACCEPTED' ? 'accepted' : 'ready');
        },
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 404) {
            this.state.set('invalid');
            return;
          }

          if (error instanceof HttpErrorResponse && error.status === 410) {
            this.state.set('gone');
            return;
          }

          this.state.set('error');
        },
      });
  }

  protected accept(): void {
    if (this.accepting()) {
      return;
    }

    if (this.acceptForm.invalid) {
      this.acceptForm.markAsTouched();
      return;
    }

    this.accepting.set(true);
    this.acceptError.set(false);

    this.contentApi
      .acceptPublicProposal(this.token, this.acceptForm.value.trim())
      .pipe(
        finalize(() => this.accepting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (proposal) => {
          this.proposal.set(proposal);
          this.state.set('accepted');
        },
        error: (error: unknown) => {
          if (
            error instanceof HttpErrorResponse &&
            (error.status === 404 || error.status === 410)
          ) {
            this.state.set('gone');
            return;
          }

          if (error instanceof HttpErrorResponse && error.status === 409) {
            this.state.set('gone');
            return;
          }

          this.acceptError.set(true);
        },
      });
  }

  protected print(): void {
    this.document.defaultView?.print();
  }

  protected formatDate(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }
}
