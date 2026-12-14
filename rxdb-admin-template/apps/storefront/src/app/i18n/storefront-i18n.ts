import { I18n, resolveUiLocale, type MessageCatalog } from '@aiao/rxdb-i18n';
import { appConfig, type StorefrontConfig } from '../app-config';
import { storefrontEnMessages, storefrontZhMessages } from './messages';

/** 用户端词条的命名空间：与管理端的目录互不重叠。 */
export const STOREFRONT_NAMESPACE = 'storefront';

/**
 * 用户端的界面语言运行时：中文与英文两份目录（品牌文案取 `app.config.json`），语言按浏览器的语言选。
 *
 * @param config - 应用配置
 * @param deviceLocale - 浏览器的语言，默认 `navigator.language`
 * @returns 静态目录的运行时（不连数据库）
 */
export function createStorefrontI18n(
  config: StorefrontConfig = appConfig,
  deviceLocale: string | undefined = globalThis.navigator?.language
): I18n {
  const catalogs: MessageCatalog[] = [
    {
      locale: 'zh-Hans',
      namespace: STOREFRONT_NAMESPACE,
      messages: {
        ...storefrontZhMessages,
        'app.title': config.title,
        'app.description': config.description,
        'app.brandTitle': config.brandTitle
      }
    },
    {
      locale: 'en',
      namespace: STOREFRONT_NAMESPACE,
      messages: {
        ...storefrontEnMessages,
        'app.title': config.locales.en.title,
        'app.description': config.locales.en.description,
        'app.brandTitle': config.locales.en.brandTitle
      }
    }
  ];
  return new I18n({
    namespace: STOREFRONT_NAMESPACE,
    defaultLocale: 'zh-Hans',
    deviceLocale: resolveUiLocale(deviceLocale),
    catalogs
  });
}

/**
 * 让页面标题、说明与 `lang` 随界面语言更新。
 *
 * @param runtime - 界面语言运行时
 * @param document - 页面文档
 * @returns 停止跟随
 */
export function bindDocumentLanguage(runtime: I18n, document: Document): () => void {
  const description = document.querySelector('meta[name="description"]');
  const subscription = runtime.changes$.subscribe(() => {
    document.title = runtime.t('app.title');
    description?.setAttribute('content', runtime.t('app.description'));
    document.documentElement.lang = runtime.locale$.value === 'en' ? 'en' : 'zh-CN';
  });
  return () => subscription.unsubscribe();
}
