# validateFTSRegistrationAgainstEncryptedColumns()

```ts
function validateFTSRegistrationAgainstEncryptedColumns(args): void;
```

Defined in: [rx-adapter-encrypted/src/metadata-validation.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/metadata-validation.ts#L337)

拒绝把加密列注册进 FTS 索引。

## Parameters

| Parameter         | Type                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `args`            | \{ `entity`: [`EncryptedAwareEntity`](/api/rx-adapter-encrypted/interfaces/EncryptedAwareEntity.md); `ftsColumns`: readonly `string`[]; \} |
| `args.entity`     | [`EncryptedAwareEntity`](/api/rx-adapter-encrypted/interfaces/EncryptedAwareEntity.md)                                                     |
| `args.ftsColumns` | readonly `string`[]                                                                                                                        |

## Returns

`void`

## Throws

[EncryptedConfigurationError](/api/rx-adapter-encrypted/classes/EncryptedConfigurationError.md) code 固定为 `encrypted_fts_forbidden`
