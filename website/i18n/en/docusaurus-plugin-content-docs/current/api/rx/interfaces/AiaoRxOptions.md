# AiaoRxOptions

Defined in: [rx/src/rx.interface.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L102)

AiaoRx 顶层配置

`AiaoRx` 构造器消费的形状。**dbName + entities** 是初始化前置条件，
其余字段缺省时走合理兜底：没有 `migrations` 等同于空数组；
`sync` 必填是因为不同步的 AiaoRx 几乎无业务价值。

## Properties

### access? \{#access\}

```ts
access?: AiaoRxAccessOptions;
```

Defined in: [rx/src/rx.interface.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L210)

本库所属的作用域（US-039），见 [AiaoRxAccessOptions](/api/rx/interfaces/AiaoRxAccessOptions.md)

#### Remarks

构造时校验并取自有副本：只有 `scope` 一个键、是非空字符串，否则抛 `AiaoRxError`；之后改调用方的对象影响不到本实例。
不随运行时改变，换作用域就是换库。实体声明了 `access: { scope: 'database' }` 而这里没给时，`AiaoRx.init()` 报元数据校验错误。

---

### context? \{#context\}

```ts
context?: AiaoRxContext;
```

Defined in: [rx/src/rx.interface.ts:218](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L218)

环境上下文

`userId` 用来填 `createdBy` / `updatedBy` 审计字段，`clientId` 用来在同步时认出本端发出的变更。
运行时可通过 `AiaoRx.context` setter 整体替换（`clientId` 会被合并保留）。

---

### dbName \{#dbname\}

```ts
dbName: string;
```

Defined in: [rx/src/rx.interface.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L110)

数据库名称

#### Remarks

同一物理 SQLite 文件的命名空间。AiaoRx 会自动追加 `@<RX_DB_NAME_SUFFIX>`
后缀以避免版本演进时与旧库冲突 —— 业务方传进来的就是用户可读的"逻辑名"。

---

### entities \{#entities\}

```ts
entities: EntityType[];
```

Defined in: [rx/src/rx.interface.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L119)

所有实体

列表里**同一类型只能出现一次**；装饰器会去重但不保证顺序。
多对多中间表（见 `./entity/many-to-many-entity.ts`）不需要出现在这里，
`SchemaManager.init()` 会在解析关系时自动追加。

---

### entityStorage? \{#entitystorage\}

```ts
entityStorage?: readonly EntityStorageOverride[];
```

Defined in: [rx/src/rx.interface.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L181)

本实例的只读生成列与非唯一加速索引；构造时校验快照，不改实体类元数据。

---

### identity? \{#identity\}

```ts
identity?: AiaoRxIdentity;
```

Defined in: [rx/src/rx.interface.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L201)

本地库所属的身份（US-035）

#### Remarks

声明之后，本库绑定这个身份：

- **打开时核对**：库里记着它属于谁，对不上就拒绝连接并抛 `AiaoRxIdentityMismatchError`，一行数据都不动，
  离线同样生效。新库在建库时记下身份；本功能之前建的库没有绑定，第一次带身份打开时就地绑定；
- **与远端交换数据前核对**：同步与 QueryCache 每次碰远端之前都问远端适配器当前调用者是谁
  （`AiaoRxAdapterRemoteBase.callerIdentity()`），对不上就停下，一个请求都不发。

不声明时不启用这套机制，行为与没有这个功能时一致，包括打开一个已经绑定了某个身份的库。
不提供自动改绑：身份不匹配只有一种处置，就是换到该身份自己的库，库名用
`getAiaoRxIdentityDatabaseName()` 按身份算。

构造时校验并取自有副本；两个字段都必须是非空字符串，未登录要显式写 `RX_ANONYMOUS_SUBJECT`。
防的是误混，不是保密：本地库不加密时，能读浏览器存储的人仍然读得到每个身份的库。

---

### migrations? \{#migrations\}

```ts
migrations?: MigrationType[];
```

Defined in: [rx/src/rx.interface.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L153)

升级脚本

按 `name.localeCompare` 顺序执行，已存在的会被跳过；
与 `AiaoRxMigration` 表的记录做幂等控制。

---

### multiInstance? \{#multiinstance\}

```ts
multiInstance?: boolean;
```

Defined in: [rx/src/rx.interface.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L128)

是否启用多个 JavaScript realm 之间的数据库事件协调。

#### Remarks

默认 `true`，通过 `BroadcastChannel` 与 Web Locks 协调多个浏览器 tab。
微信小程序逻辑层只有单 realm 且没有这些 Web API，必须显式设为 `false`。

---

### readOnly? \{#readonly\}

```ts
readOnly?: boolean;
```

Defined in: [rx/src/rx.interface.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L145)

只读实例

#### Remarks

为 `true` 时，公开写入口（`Repository.create/update/remove/reorder`、`EntityManager` 的批量写与
`notifyExternalUpdate`、实体实例的 `save()` / `remove()`）在写权限判定之前抛 [AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md)。
与 US-027 的权限一样只是快速失败：适配器与执行器层不判定。默认 `false`。

只读实例被当作可写实例旁边的视图：一个实体类同时登记在两者上时（核心系统实体每个实例都登记），
`AiaoRxBranch.find()` 这类静态调用落到可写的那个，不再报多实例。

无上下文的裸构造走同一条解析：在只读实例的代码里 `new AiaoRxBranch()` 再 `save()`，实体归的是可写实例，
写会落进**它的**库，只读实例的写防线看不见这一笔。要在只读实例上建实体，经它的
`entityManager.instantiate()` / `createEntityRef()`。

---

### sync \{#sync\}

```ts
sync: SyncOptions;
```

Defined in: [rx/src/rx.interface.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L160)

默认的同步配置

各仓库的 [SyncType](/api/rx/enumerations/SyncType.md) 会从这里继承，未声明的字段落到全局兜底。

---

### syncOverrides? \{#syncoverrides\}

```ts
syncOverrides?: readonly EntitySyncOverride[];
```

Defined in: [rx/src/rx.interface.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L178)

本实例对指定实体的同步配置覆盖

#### Remarks

生效优先级：**本条覆盖 \> 实体装饰器的 `sync` \> 上面的默认 `sync`**。每条覆盖提供完整的
`SyncOptions`，选中后整体替换，不做字段合并。覆盖只属于本实例，不修改实体元数据，
同一实体类可以在不同实例里走不同策略（如浏览器 QueryCache、服务端纯本地）。

构造时校验并快照：目标必须是 `entities` 里的业务实体（系统表、自动生成的中间实体、
未注册实体都拒绝），同一实体不能出现两次，`sync` 必须满足所选 `type` 的必填项（Full /
Filter / QueryCache 两侧都要，Filter 要 `remote.filter` 函数）；违规抛
[AiaoRxSyncOverrideError](/api/rx/classes/AiaoRxSyncOverrideError.md)。之后改动传入的对象不影响本实例。

覆盖不创建适配器、不安装插件：适配器仍只从默认 `sync` 注册，覆盖里某侧的适配器名
必须与默认 `sync` 同侧一致；覆盖里的 QueryCache 等策略照常要求库级两侧适配器与对应插件。
