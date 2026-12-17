# isDevToolsI18nSnapshot()

```ts
function isDevToolsI18nSnapshot(value): value is DevToolsI18nSnapshot;
```

Defined in: [rx-devtools/src/i18n-port.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L77)

校验来自调试信道的国际化快照。

## Parameters

| Parameter | Type      | Description                |
| --------- | --------- | -------------------------- |
| `value`   | `unknown` | 未受信任的响应或事件数据。 |

## Returns

`value is DevToolsI18nSnapshot`

全部目录及诊断行形状合法时为 true。
