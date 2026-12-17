# urlJoin()

```ts
function urlJoin(...paths): string;
```

Defined in: [utils/src/string/urlJoin.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/string/urlJoin.ts#L199)

拼接 URL / 路径片段

首个片段决定前缀（协议、协议相对、根路径），其余片段做栈式归一化：
`.` 被跳过，`..` 弹出上一段；`..` 越过根（`/`、`//`、`scheme://host`）时丢弃，
其余情况原样保留。

任一片段里的查询串（`?` 起）都移到全部路径段之后，不参与路径归一化。
查询串与路径之间只在三处会被改动：

- 多段合并：首段原样保留，后续以 `?` 开头的片段改以 `&` 接上（只有一个 `?` 的空段不贡献内容），
  以 `&` / `#` 开头的片段原样追加；
- 路径与查询串的接缝：前缀自带的末尾 `/` 不留在 `?` 之前（`'http://x.com/'` + `'?a=1'` 得 `'http://x.com?a=1'`）；
- 路径部分：紧挨在 `&` 或 `#`（`#!` 除外）之前的 `/` 被折叠，锚点贴在前一段之后。

其余一律原样保留，包括查询片段与锚点内部的 `.` / `..` / `/`（含末尾的 `/`）、字面的 `?` / `&` / `#`
与已编码字符：`'?next=/a/../b'`、`'?next=/a/&b'`、`'?r=/s?q=1'`、`'#/route/'` 都不会变。

## Parameters

| Parameter  | Type                     | Description                   |
| ---------- | ------------------------ | ----------------------------- |
| ...`paths` | (`string` \| `number`)[] | 片段，必须是 string 或 number |

## Returns

`string`

拼接后的 URL / 路径

## Throws

片段不是 string 或 number

## Example

```ts
urlJoin('http://x.com/', 'foo/bar', '?a=1'); // 'http://x.com/foo/bar?a=1'
urlJoin('http://x.com/a?x=1', 'b', '?y=2'); // 'http://x.com/a/b?x=1&y=2'
urlJoin('http://x.com', '?next=/a/&b', '?r=/s?q=1'); // 'http://x.com?next=/a/&b&r=/s?q=1'
urlJoin('/a/b/c/d', '..', '..', 'e'); // '/a/b/e'
```
