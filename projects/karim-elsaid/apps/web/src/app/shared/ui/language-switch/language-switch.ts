import { Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LanguageService } from '../../../core/i18n/language.service';

@Component({
  selector: 'app-language-switch',
  imports: [TranslocoPipe],
  template: `
    <button
      type="button"
      class="language-switch"
      (click)="language.toggle()"
      [attr.aria-label]="'a11y.switchLanguage' | transloco"
      [attr.lang]="language.current() === 'ar' ? 'en' : 'ar'"
    >
      {{ language.current() === 'ar' ? 'EN' : 'AR' }}
    </button>
  `,
  styles: `
    .language-switch {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 2.5rem;
      min-height: 2.25rem;
      padding: 0 0.65rem;
      background: transparent;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-full);
      color: var(--color-text-secondary);
      font-size: var(--text-xs);
      font-weight: 600;
      letter-spacing: 0.06em;
      transition:
        color var(--transition-fast),
        border-color var(--transition-fast),
        background var(--transition-fast);
    }

    .language-switch:hover {
      color: var(--color-text);
      border-color: var(--color-border-strong);
      background: var(--color-surface-elevated);
    }
  `,
})
export class LanguageSwitchComponent {
  protected readonly language = inject(LanguageService);
}
