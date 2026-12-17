# createWorkingTreeCaptureRuntime()

```ts
function createWorkingTreeCaptureRuntime(adapter, entityManager, entities, databaseSync): WorkingTreeCaptureRuntime;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:679](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L679)

按一个库的实体登记造出捕获运行时

## Parameters

| Parameter       | Type                                                                                                                        | Description                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `adapter`       | `PhysicalTableNameSource`                                                                                                   | -                                                                                                      |
| `entityManager` | [`EntityManager`](/api/rx/interfaces/EntityManager.md)                                                                      | 捕获时用来实例化工作树单元                                                                             |
| `entities`      | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[]                                                               | 这个库注册的全部业务实体（`rx.config.entities`）                                                       |
| `databaseSync`  | \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) | 实例解析器 `rx.entitySync`（含实例覆盖）；传库级 `rx.config.sync` 时只按「实体优先、否则继承库级」解析 |

## Returns

[`WorkingTreeCaptureRuntime`](/api/rx-plugin-working-tree/classes/WorkingTreeCaptureRuntime.md)

可直接交给 `adapter.setWorkingTreeCaptureHook()` 的运行时

## Throws

AiaoRxError 某个实体解析不出生效的同步配置时

## Remarks

建域整段在 `database-versioned-domain.ts`（同步策略怎么解析、系统表为什么先摘出去，理由都写在那边）：导入远端提交
（US-319）判「这张表受不受版本控制」也走它，两边问的必须是同一份清单。物理表名每次向适配器现取——建立检出位、
重新连接都可能增加影子表，所以域放在 getter 里，不在构造时定格。
