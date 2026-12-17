# CORE_SYSTEM_ENTITIES

```ts
const CORE_SYSTEM_ENTITIES: readonly EntityType[];
```

Defined in: [rx/src/system/system-entities.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-entities.ts#L20)

核心自带的系统表，每个库都有

## Remarks

**这是一份快照，不随插件增长**——正因如此它才是**注入**那一侧的起点：每个库的系统表
= 这五张 + 它自己 `use()` 过的插件所贡献的那些（见 `AiaoRx.systemEntities`）。拿会增长的
[SYSTEM\_ENTITIES](/api/rx/variables/SYSTEM_ENTITIES.md) 去注入，进程里只要有任何一个库装了贡献方，没装的库也会被建出
那些表、吃它们的迁移。

顺序即建表顺序：`AiaoRxChange` 引用 `AiaoRxBranch`。`AiaoRxGrantState`（授权快照，US-029）不引用别的表，排在最后。
