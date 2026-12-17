# rx-i18n-angular

Use an application-owned `I18n` runtime in Angular. If `runtime` uses database persistence, await `runtime.init()` before rendering the component tree. This workspace includes a runnable Angular example.

```sh
pnpm nx serve rx-admin-template-angular
```

```ts
import { Component, type ApplicationConfig } from '@angular/core';
import { provideI18n, useI18n } from '@aiao/rx-i18n-angular';

export const appConfig: ApplicationConfig = { providers: [provideI18n(runtime)] };

@Component({ template: `{{ i18n.t('greeting') }} ({{ i18n.locale() }})` })
export class Greeting {
  readonly i18n = useI18n();
}
```

`useI18n(runtime?)` subscribes to language and catalog changes. An explicit runtime takes precedence over the provider. Use `useI18nOptional()` in components where the provider is optional, or `useI18nRuntime()` to read just the runtime. Both return `undefined` when the provider is absent.

The binding exposes `t`, `resolve`, `locale`, `availableLocales`, `setLocale`, `formatNumber`, `formatDate`, and `formatRelativeTime`. `resolve(key, namespace?)` reports the matching locale and message source without recording a missing-message diagnostic. Read locale signals by calling them in the template. The binding releases subscriptions on teardown. The application owns `runtime.destroy()`.

[简体中文](https://github.com/aiao-io/aiao/blob/main/packages/rx-i18n-angular/README.zh-CN.md)

## Interfaces

| Interface                                                     | Description                    |
| ------------------------------------------------------------- | ------------------------------ |
| [I18nBinding](/api/rx-i18n-angular/interfaces/I18nBinding.md) | Angular 原生响应式国际化绑定。 |

## Variables

| Variable                                       | Description                  |
| ---------------------------------------------- | ---------------------------- |
| [I18N](/api/rx-i18n-angular/variables/I18N.md) | 当前注入器中的国际化运行时。 |

## Functions

| Function                                                             | Description                                  |
| -------------------------------------------------------------------- | -------------------------------------------- |
| [provideI18n](/api/rx-i18n-angular/functions/provideI18n.md)         | 在当前注入器中提供运行时，销毁责任归调用方。 |
| [useI18n](/api/rx-i18n-angular/functions/useI18n.md)                 | 订阅当前国际化运行时，随组件销毁清理订阅。   |
| [useI18nOptional](/api/rx-i18n-angular/functions/useI18nOptional.md) | 订阅可选的 provider，缺少时不创建订阅。      |
| [useI18nRuntime](/api/rx-i18n-angular/functions/useI18nRuntime.md)   | 可选读取当前 provider 的运行时。             |
