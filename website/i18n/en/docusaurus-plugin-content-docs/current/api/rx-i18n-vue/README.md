# rx-i18n-vue

Use an application-owned `I18n` runtime in Vue. If `runtime` uses database persistence, await `runtime.init()` before rendering the component tree. This workspace includes a runnable Vue example.

```sh
pnpm nx serve rx-admin-template-vue
```

Provide the runtime in an ancestor component’s setup function.

```ts
import { provideI18n } from '@aiao/rx-i18n-vue';

provideI18n(runtime);
```

Read it in a descendant component.

```vue
<script lang="ts" setup>
import { useI18n } from '@aiao/rx-i18n-vue';

const { t, locale, setLocale } = useI18n();
</script>

<template>
  <button @click="setLocale('en')">{{ locale }}: {{ t('greeting') }}</button>
</template>
```

`useI18n(runtime?)` subscribes to language and catalog changes. An explicit runtime takes precedence over the provider. Use `useI18nOptional()` in components where the provider is optional, or `useI18nRuntime()` to read just the runtime. Both return `undefined` when the provider is absent.

The binding exposes `t`, `resolve`, `locale`, `availableLocales`, `setLocale`, `formatNumber`, `formatDate`, and `formatRelativeTime`. `resolve(key, namespace?)` reports the matching locale and message source without recording a missing-message diagnostic. Vue exposes locale state through readonly refs that templates unwrap. The binding releases subscriptions on teardown. The application owns `runtime.destroy()`.

[简体中文](https://github.com/aiao-io/aiao/blob/main/packages/rx-i18n-vue/README.zh-CN.md)

## Interfaces

| Interface                                                 | Description                |
| --------------------------------------------------------- | -------------------------- |
| [I18nBinding](/api/rx-i18n-vue/interfaces/I18nBinding.md) | Vue 原生响应式国际化绑定。 |

## Variables

| Variable                                   | Description                  |
| ------------------------------------------ | ---------------------------- |
| [I18N](/api/rx-i18n-vue/variables/I18N.md) | 当前组件树中的国际化运行时。 |

## Functions

| Function                                                         | Description                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------- |
| [provideI18n](/api/rx-i18n-vue/functions/provideI18n.md)         | 为后代组件提供运行时，销毁责任归调用方。             |
| [useI18n](/api/rx-i18n-vue/functions/useI18n.md)                 | 订阅当前国际化运行时，随 effect scope 销毁清理订阅。 |
| [useI18nOptional](/api/rx-i18n-vue/functions/useI18nOptional.md) | 订阅可选的 provider，缺少时不创建订阅。              |
| [useI18nRuntime](/api/rx-i18n-vue/functions/useI18nRuntime.md)   | 可选读取当前 provider 的运行时。                     |
