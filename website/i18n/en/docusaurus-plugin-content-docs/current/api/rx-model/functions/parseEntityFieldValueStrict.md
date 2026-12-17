# parseEntityFieldValueStrict()

```ts
function parseEntityFieldValueStrict(
  type,
  raw,
  i18n?
):
  | {
      ok: true;
      value: unknown;
    }
  | {
      message: string;
      ok: false;
    };
```

Defined in: [rx-model/src/entity-value.utils.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-value.utils.ts#L164)

严格解析表单输入；失败时返回结构化原因，调用方不得覆盖原始输入。

## Parameters

| Parameter | Type                                                 |
| --------- | ---------------------------------------------------- |
| `type`    | `string`                                             |
| `raw`     | `unknown`                                            |
| `i18n?`   | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md) |

## Returns

\| \{
`ok`: `true`;
`value`: `unknown`;
\}
\| \{
`message`: `string`;
`ok`: `false`;
\}
