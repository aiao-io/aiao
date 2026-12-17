# rx-i18n-react

Use an application-owned `I18n` runtime in React. If `runtime` uses database persistence, await `runtime.init()` before rendering the component tree. This workspace includes a runnable React example.

```sh
pnpm nx serve rx-admin-template-react
```

```tsx
import { I18nProvider, useI18n } from '@aiao/rx-i18n-react';

function App() {
  return (
    <I18nProvider value={runtime}>
      <Greeting />
    </I18nProvider>
  );
}

function Greeting() {
  const { t, locale, setLocale } = useI18n();
  return (
    <button onClick={() => void setLocale('en')}>
      `{locale}: {t('greeting')}`
    </button>
  );
}
```

`useI18n(runtime?)` subscribes to language and catalog changes. An explicit runtime takes precedence over the provider. Use `useI18nOptional()` in components where the provider is optional, or `useI18nRuntime()` to read just the runtime. Both return `undefined` when the provider is absent.

The binding exposes `t`, `resolve`, `locale`, `availableLocales`, `setLocale`, `formatNumber`, `formatDate`, and `formatRelativeTime`. `resolve(key, namespace?)` reports the matching locale and message source without recording a missing-message diagnostic. Read the locale and available locales from the current render. The binding releases subscriptions on teardown. The application owns `runtime.destroy()`.

[简体中文](https://github.com/aiao-io/aiao/blob/main/packages/rx-i18n-react/README.zh-CN.md)

## Interfaces

| Interface                                                               | Description                  |
| ----------------------------------------------------------------------- | ---------------------------- |
| [I18nBinding](/api/rx-i18n-react/interfaces/I18nBinding.md)             | React 状态驱动的国际化绑定。 |
| [I18nProviderProps](/api/rx-i18n-react/interfaces/I18nProviderProps.md) | 国际化 provider 的输入。     |

## Functions

| Function                                                           | Description                             |
| ------------------------------------------------------------------ | --------------------------------------- |
| [I18nProvider](/api/rx-i18n-react/functions/I18nProvider.md)       | 为子组件提供运行时，销毁责任归调用方。  |
| [useI18n](/api/rx-i18n-react/functions/useI18n.md)                 | 订阅当前国际化运行时，卸载时清理订阅。  |
| [useI18nOptional](/api/rx-i18n-react/functions/useI18nOptional.md) | 订阅可选的 provider，缺少时不创建订阅。 |
| [useI18nRuntime](/api/rx-i18n-react/functions/useI18nRuntime.md)   | 可选读取当前 provider 的运行时。        |
