# createDevToolsReadOnlySettingsProvider()

```ts
function createDevToolsReadOnlySettingsProvider(descriptor): DevToolsProvider;
```

Defined in: [rx-devtools/src/provider/read-only-settings.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/read-only-settings.ts#L30)

用给定 descriptor 建一个只读 `settings` provider。

## Parameters

| Parameter    | Type                                                                                      | Description                                                |
| ------------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `descriptor` | [`DevToolsProviderDescriptor`](/api/rx-devtools/interfaces/DevToolsProviderDescriptor.md) | 该端的 settings descriptor；`operations` 只应含 `export`。 |

## Returns

[`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md)

对 `export` 恒回 `export_unsupported`、对其余操作回 `provider_unsupported` 的 provider。
