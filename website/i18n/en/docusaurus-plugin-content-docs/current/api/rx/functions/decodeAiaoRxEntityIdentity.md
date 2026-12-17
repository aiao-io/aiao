# decodeAiaoRxEntityIdentity()

```ts
function decodeAiaoRxEntityIdentity(encoded): AiaoRxEntityId;
```

Defined in: [rx/src/system/change-codec.ts:455](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/change-codec.ts#L455)

[encodeAiaoRxEntityIdentity](/api/rx/functions/encodeAiaoRxEntityIdentity.md) 的反序列化。

靠前缀而非外部 schema 区分两类 ID：字节流以魔数 `0xFF 0x52 0x58` 开头即为
数值 / bigint，否则整段按 UTF-8 字符串解。`0xFF` 在 UTF-8 里是非法首字节，
所以合法的字符串 ID **不可能**误撞进 typed 分支。

解码器带 `fatal: true`：非法 UTF-8 直接抛，而不是静默替换成 U+FFFD ——
身份键错一个字符就会指向另一条记录，静默降级比抛错危险得多。

## Parameters

| Parameter | Type         | Description                                                                              |
| --------- | ------------ | ---------------------------------------------------------------------------------------- |
| `encoded` | `Uint8Array` | [encodeAiaoRxEntityIdentity](/api/rx/functions/encodeAiaoRxEntityIdentity.md) 产出的字节 |

## Returns

[`AiaoRxEntityId`](/api/rx/type-aliases/AiaoRxEntityId.md)

## Throws

魔数对上但版本字节不是当前支持的版本

## Throws

类型字节无法识别，或数值 payload 不是有限数
