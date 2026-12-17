# createDevToolsBrowserSettingsProvider()

```ts
function createDevToolsBrowserSettingsProvider(): DevToolsProvider;
```

Defined in: [rx-devtools/src/browser/settings-provider.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/browser/settings-provider.ts#L38)

建一个浏览器 `settings` provider。

## Returns

[`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md)

对 `export` 恒回 `export_unsupported`、对其余操作回 `provider_unsupported` 的 provider。
