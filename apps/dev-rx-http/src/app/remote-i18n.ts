import { getEntityMetadata, type AiaoRx } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';

export const REMOTE_I18N_NAMESPACE = 'http-demo';
export const REMOTE_I18N_KEYS = ['greeting', 'status'] as const;
export const resolveI18nEnabled = (search: string): boolean => new URLSearchParams(search).get('i18n') === '1';

export const createHttpI18n = (rx: AiaoRx): I18n => {
  const i18n = new I18n({
    rx,
    locale: 'en',
    namespace: REMOTE_I18N_NAMESPACE,
    catalogs: [
      {
        locale: 'en',
        namespace: REMOTE_I18N_NAMESPACE,
        messages: { greeting: 'Bundle greeting', status: 'Bundle status' }
      }
    ]
  });
  void import('@aiao/rx-devtools').then(({ getDevToolsConnector }) => {
    getDevToolsConnector().init(rx, getEntityMetadata, { i18n, mutationPolicy: 'allow' });
  });
  return i18n;
};
