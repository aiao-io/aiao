# formatDate()

```ts
function formatDate(timestamp?, locale?): string;
```

Defined in: [utils/src/file/index.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/file/index.ts#L107)

把时间戳格式化成用户界面日期。

使用运行环境的本地时区，同一时间戳在不同时区渲染结果不同。
非法输入**不抛错**，一律降级成 `'-'`，方便直接渲染。

## Parameters

| Parameter    | Type                           | Default value | Description                                          |
| ------------ | ------------------------------ | ------------- | ---------------------------------------------------- |
| `timestamp?` | `string` \| `number` \| `Date` | `undefined`   | 毫秒时间戳、可被 `Date` 解析的字符串，或 `Date` 实例 |
| `locale?`    | `string`                       | `'zh-CN'`     | 用户界面语言；省略时保持历史 `zh-CN` 输出            |

## Returns

`string`

形如 `'2026/08/07 12:30'` 的字符串；`undefined` / `null` / 空串 /
解析不出有效时间（`Invalid Date`）时返回 `'-'`
