# isSystemEntity()

```ts
function isSystemEntity(EntityClass): boolean;
```

Defined in: [rx/src/system/system-entities.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-entities.ts#L150)

判断一个实体类是不是 AiaoRx 注入的系统表

## Parameters

| Parameter     | Type                                               | Description    |
| ------------- | -------------------------------------------------- | -------------- |
| `EntityClass` | [`EntityType`](/api/rx/type-aliases/EntityType.md) | 待判定的实体类 |

## Returns

`boolean`

命中 [SYSTEM\_ENTITIES](/api/rx/variables/SYSTEM_ENTITIES.md) 时为 `true`

## Remarks

系统表**不是接入方数据**：它们没有自己的 `sync`，因此在
[getSyncType](/api/rx/functions/getSyncType.md) 眼里会跟随库级配置，被判成与业务实体同一个同步类型。
凡是「按同步类型枚举接入方仓库」的地方都得先用本谓词把它们摘出去，
否则库级配置一变，系统表就跟着被送进它们从不参与的管道。

## Example

```ts
isSystemEntity(AiaoRxBranch); // true
isSystemEntity(Recipe); // false
```
