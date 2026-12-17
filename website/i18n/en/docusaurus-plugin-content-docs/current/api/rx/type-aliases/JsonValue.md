# JsonValue

```ts
type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | {
      [key: string]: JsonValue;
    };
```

Defined in: [rx/src/entity/entity-value.utils.ts:296](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L296)

JSON 可序列化的值。

## Remarks

[FieldValidationError.value](/api/rx/interfaces/FieldValidationError.md#value) 的类型上界：错误对象要能直接 `JSON.stringify` 后过网络，
因此 `Date` / `bigint` / `Uint8Array` 一律先规范化成字符串，无法安全转换的干脆不带。
