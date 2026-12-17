# trustedCallsiteKey()

```ts
function trustedCallsiteKey(callsite): string;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:370](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L370)

登记键：文件 + 符号 + 意图

## Parameters

| Parameter  | Type                                                                                                           | Description                            |
| ---------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `callsite` | `Pick`&lt;[`TrustedCallsite`](/api/rx/interfaces/TrustedCallsite.md), `"file"` \| `"symbol"` \| `"intent"`&gt; | 登记表的一行，或任何自报了这三段的声明 |

## Returns

`string`

三段以 `·` 连接的稳定键

## Remarks

形参刻意只要三段而不是整行：受信调用点自报意图时手上还没有 `entrance`（那是登记表的答案，
不是调用点的输入），要求它凑齐一整行就等于让它把答案抄一遍，抄错也没人发现。

行号不在键里——它每次格式化都在变，而登记表要能跨格式化存活。写原语也不在键里：#5 与 #6 靠意图
就已经分开了，把原语加进去只会让「同一条策略换个宿主调用」被误报成新增调用点。
