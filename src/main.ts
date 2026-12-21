import { enableProdMode } from '@angular/core';
// Trigger rebuild to resolve standalone metadata issues
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';
import { AppModule } from './app/app.module';
import { environment } from './environments/environment';

if (environment.production && typeof window !== 'undefined') {
  enableProdMode();
  // تعطيل جميع دوال الكونسول في بيئة الإنتاج
  window.console.log = () => { };
  window.console.debug = () => { };
  window.console.info = () => { };
  window.console.warn = () => { };
}

platformBrowserDynamic().bootstrapModule(AppModule, {
  ngZoneEventCoalescing: true,
})
  .catch(err => console.error(err));
