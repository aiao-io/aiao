# CommitEncryptedAtRestRecognizer

```ts
type CommitEncryptedAtRestRecognizer = (value) => boolean;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-codec.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-codec.ts#L85)

判定一个值是否已处于「加密后的落库形态」。

## Parameters

| Parameter | Type      | Description                                            |
| --------- | --------- | ------------------------------------------------------ |
| `value`   | `unknown` | 落库列里的值；调用方保证它既非 `null` 也非 `undefined` |

## Returns

`boolean`

是落库形态返回 `true`

## Remarks

真实实现是 `@aiao/rx-adapter-encrypted` 的 `isEnvelope`。收成回调而不是在本包里
认形状的理由见本文件 fileoverview「判定器由调用方注入」。
