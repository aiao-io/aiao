# registerSystemEntities()

```ts
function registerSystemEntities(entities): void;
```

Defined in: [rx/src/system/system-entities.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-entities.ts#L92)

登记插件贡献的系统表

## Parameters

| Parameter  | Type                                                          | Description                      |
| ---------- | ------------------------------------------------------------- | -------------------------------- |
| `entities` | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[] | 插件的系统实体类，顺序即建表顺序 |

## Returns

`void`

## Remarks

**系统表身份是「实体类」的属性，不是「某个数据库」的属性**，所以登记簿是模块级、只增不减的。
这正是 [isSystemEntity](/api/rx/functions/isSystemEntity.md) 得以保持纯函数签名的原因——它有跨包消费者
（`AiaoRxAdapterHttp` 拿它决定同步行为），改成按实例取会波及包外调用点。

多实例不会互相污染，但那**不是**这个函数保证的：保证来自建表那一侧按实例算
（`AiaoRx.systemEntities` = [CORE\_SYSTEM\_ENTITIES](/api/rx/variables/CORE_SYSTEM_ENTITIES.md) + 本实例 `use()` 过的贡献）。
登记簿只被「这个类是不是系统表」这类判定读，多认几个身份对没装该插件的库没有行为差异——
那些类根本进不了它的 `config.entities`。

按身份幂等：同一张表重复登记是空操作，因此 `disconnect()` → `connect()` 重装插件不会让
登记簿无限增长（与 [SchemaManager.init](/api/rx/interfaces/SchemaManager.md#init) 逐张判定同一个理由）。

必须在 `connect()` **之前**调用。建表引导只读一次登记簿，之后再登记的表不会被建出来。
