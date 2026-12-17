# isDesktopPgliteDirectoryStorage()

```ts
function isDesktopPgliteDirectoryStorage(value): value is DesktopPgliteDirectoryStorage;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-storage.d.ts:62

判断存储配置是否为 PGlite data directory 形状。

## Parameters

| Parameter | Type      | Description                             |
| --------- | --------- | --------------------------------------- |
| `value`   | `unknown` | 任意值，通常来自未校验的配置或 IPC 入参 |

## Returns

`value is DesktopPgliteDirectoryStorage`

是 PGlite data directory 存储时为 `true`
