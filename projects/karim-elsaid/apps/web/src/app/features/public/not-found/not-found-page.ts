import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink, TranslocoPipe],
  template: `
    <section class="not-found">
      <div class="container not-found__inner">
        <span class="not-found__code">{{ 'notFound.code' | transloco }}</span>
        <h1>{{ 'notFound.title' | transloco }}</h1>
        <p>{{ 'notFound.body' | transloco }}</p>
        <a class="btn btn--primary" routerLink="/">{{ 'notFound.cta' | transloco }}</a>
      </div>
    </section>
  `,
  styles: `
    .not-found {
      display: grid;
      place-items: center;
      min-height: 60dvh;
      padding-block: var(--space-20);
      text-align: center;
    }

    .not-found__inner {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-4);
    }

    .not-found__code {
      color: var(--color-accent);
      font-size: clamp(4rem, 12vw, 8rem);
      font-weight: 700;
      line-height: 1;
      letter-spacing: -0.06em;
    }

    h1 {
      font-size: var(--text-3xl);
    }

    p {
      max-width: 28rem;
    }
  `,
})
export class NotFoundPageComponent {}
