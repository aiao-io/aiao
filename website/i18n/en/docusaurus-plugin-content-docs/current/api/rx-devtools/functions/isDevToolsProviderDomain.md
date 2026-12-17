# isDevToolsProviderDomain()

```ts
function isDevToolsProviderDomain(value): value is 'database' | 'files' | 'settings';
```

Defined in: [rx-devtools/src/provider/descriptor.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L110)

判断值是否为已知的 provider 领域。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待检查值。  |

## Returns

value is "database" \| "files" \| "settings"

是三个领域之一时为 `true`。
