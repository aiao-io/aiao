# validateEntityMetadata()

```ts
function validateEntityMetadata(
  metadata,
  databaseSync?,
  isSyncTypeUnsupported?,
  isPermissionRuleUnsupported?,
  instance?
): readonly EntityMetadataValidationError[];
```

Defined in: [rx/src/entity/metadata-validate.ts:1013](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-validate.ts#L1013)

校验单个实体的元数据声明，返回按 `namespace/entity/field/rule` 排序的全部违规。

## Parameters

| Parameter                      | Type                                                                                                                        | Description                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata`                     | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                  | `transitionMetadata()` 产出的实体元数据                                                                                                                     |
| `databaseSync?`                | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 数据库级 `rx.config.sync`；实体没写 `sync` 时由它生效。 也可以传实例的解析器 `rx.entitySync`，此时连同实例覆盖一起按生效配置校验。 省略即只看实体自己的声明 |
| `isSyncTypeUnsupported?`       | `SyncTypeRestrictionLookup`                                                                                                 | 仓储级同步策略限制查询，见 SyncTypeRestrictionLookup。 省略即核心不认识任何仓储限制                                                                         |
| `isPermissionRuleUnsupported?` | `PermissionRuleRestrictionLookup`                                                                                           | 仓储级规则形式限制查询，见 PermissionRuleRestrictionLookup。 省略即核心不认识任何仓储限制                                                                   |
| `instance?`                    | [`EntityMetadataValidationInstance`](/api/rx/interfaces/EntityMetadataValidationInstance.md)                                | 实例配置里与校验相关的部分（`access`，US-039）；给了就核对取库级作用域的实体有没有作用域键， 省略即只看实体自己的声明                                       |

## Returns

readonly [`EntityMetadataValidationError`](/api/rx/interfaces/EntityMetadataValidationError.md)[]

排序后的违规列表；无违规时为空数组

## Remarks

纯函数：不抛异常、不修改入参、不访问全局状态。畸形输入（`format: null`、非数组 `enum` 等）
一律转成违规条目而不是运行时崩溃。跨实体聚合与抛错由 `EntityManager.init()` 负责。

## Example

```typescript
const errors = validateEntityMetadata(getEntityMetadata(User));
if (errors.length > 0) throw new AiaoRxError(errors.map(e => e.message).join('\n'));
```
