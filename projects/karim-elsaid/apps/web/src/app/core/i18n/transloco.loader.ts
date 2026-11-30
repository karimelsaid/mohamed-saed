import { Injectable } from '@angular/core';
import { TranslocoLoader, Translation } from '@jsverse/transloco';
import { Observable, of } from 'rxjs';
import { AppLanguage, DEFAULT_LANGUAGE, TRANSLATIONS } from './translations';

@Injectable({ providedIn: 'root' })
export class AppTranslocoLoader implements TranslocoLoader {
  getTranslation(lang: string): Observable<Translation> {
    const language = (lang === 'ar' || lang === 'en' ? lang : DEFAULT_LANGUAGE) as AppLanguage;
    return of(TRANSLATIONS[language]);
  }
}
