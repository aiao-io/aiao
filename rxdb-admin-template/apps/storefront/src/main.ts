import { provideI18n } from '@aiao/rxdb-i18n-angular';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { bindDocumentLanguage, createStorefrontI18n } from './app/i18n/storefront-i18n';

const i18n = createStorefrontI18n();
const stopLanguage = bindDocumentLanguage(i18n, document);
void bootstrapApplication(App, { providers: [provideI18n(i18n)] })
  .then(app => {
    app.onDestroy(() => {
      stopLanguage();
      i18n.destroy();
    });
  })
  .catch(error => console.error(error));
