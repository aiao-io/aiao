# createDevToolsDesktopSettingsDescriptor()

```ts
function createDevToolsDesktopSettingsDescriptor(runtime): DevToolsProviderDescriptor;
```

Defined in: [rx-devtools/src/native/settings-provider.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/settings-provider.ts#L33)

桌面 settings provider 的 descriptor。

## Parameters

| Parameter | Type                                     | Description                                             |
| --------- | ---------------------------------------- | ------------------------------------------------------- |
| `runtime` | `"browser"` \| `"electron"` \| `"tauri"` | 显示用的宿主来源；只进 descriptor，不参与任何行为分支。 |

## Returns

[`DevToolsProviderDescriptor`](/api/rx-devtools/interfaces/DevToolsProviderDescriptor.md)

该宿主的 settings descriptor。
