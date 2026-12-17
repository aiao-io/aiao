# RX_SYSTEM_SCHEMA_VERSION

```ts
const RX_SYSTEM_SCHEMA_VERSION: 10;
```

Defined in: [rx/src/system/migration.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L66)

系统表结构版本

## Remarks

2：`rx_migration."name"` 加唯一索引。
4：epic-006 的 10 张工作树 / 提交图表（当时长在核心）。
5：`rx_branch.activeKey` 可空唯一列（FR-048 的「至多一个 active」那一半）。
6：`activeKey` 就位，且 v4 那十张表**不再归核心管**——它们随
`@aiao/rx-plugin-working-tree` 走，认领与否改由能力水位裁决（见 `system/capability-watermark.ts`）。

5 是**补记**而不是新增能力：该列在 v4 水位线之后才进 `system/branch.ts`，于是已经被标成 4 的
库（开发机上的那批）再也不会走进升级路径——版本号是升级路径唯一的触发条件，列本身不是。
不 bump 就只能留下「除了那批库之外都正确」的洞。

6 **不带任何 DDL**，它只是把边界挪了位置。两个适配器的 `migrateSystemSchema()` 是一整块
幂等修复、只由 `isCurrentAiaoRxSystemVersion()` 把门，于是停在 4 的库补出 `activeKey`、
停在 5 的库空转一趟，两者都被重新标成 6，适配器一行都不用改。**不复用 4 或 5 改语义**：
水位号是升级路径唯一的触发条件，把 4 重新定义成别的意思会让已经标成 4 的那批库被静默误读，
而误读不产生任何编译错误。

7：`AiaoRxChange` 补可空列 `rejectedAt`、`rejection`（US-218 阶段 B，推送回执落库）。两个适配器的
`migrateSystemSchema()` 先探列再 `ADD COLUMN`，列已在就跳过，所以「列已在、水位线仍停在 6」的库
重跑一趟也不报错；旧行两列都是 `null`，不回填——它们要么已推送成功、要么还在待推，都不是被拒的。

8：`AiaoRxChange.tableSetSuffix` 固定写入时的物理表集来源；主表集与旧日志为 `null`。
两个适配器先补列再重建主表与影子表触发器，事件不再依赖分支此刻的持有关系。

9：`AiaoRxSync` 补可空列 `remoteBackendId`，记下游标所属的远端身份。8 尚未发布也照样 bump：
开发机上已经标成 8 的库不会再走升级路径，复用 8 会让它们缺这一列。旧行为 `null`，首次同步时绑定。

10：系统对象从旧品牌名改成现名（系统表名、物理名、PG schema、实体名字符串、迁移表里的行名前缀）。改名本身由适配器的
`upgradeLegacySystemNames()` 在读迁移表之前完成，按目录探测而不看版本号，所以停在 7、8、9 的库走同一条路径；本版本号
只负责把「已经是现名」的库标出来，让 0.0.28、0.0.29 的客户端（只认到 7、9）按 [UnsupportedAiaoRxSystemVersionError](/api/rx/classes/UnsupportedAiaoRxSystemVersionError.md) 拒绝，
而不是把它当新库。旧客户端重开时读到的，是适配器在**旧名迁移表**里留下的那行水位（墓碑）。

有一种库它**接不住**，要写进发布说明：抽包**之前**就启用过提交能力的库停在 4/5，十张表
带着真实数据物理还在，却没有能力水位行（那是抽包之后才有的形态）。于是新客户端即便不装插件
也照常打开它，写入不再经过捕获——`capability-watermark.ts` 的守卫只认得水位行，够不到这一种。
不为它单开迁移是因为这批库只存在于开发机上：epic-006 从未发布过。

**改这个常量是一次单向操作**：bump 之后旧版本客户端打开该库会按
[UnsupportedAiaoRxSystemVersionError](/api/rx/classes/UnsupportedAiaoRxSystemVersionError.md) 拒绝。这不是新增的危险面（2→3 同样如此），
但每次 bump 都必须进发布说明。

常量停在旧值不会让任何一处编译失败——水位线是模板字符串拼出来的，会安静地跟着停住，
既有库于是永远进不了升级路径。`__tests__/system/migration.spec.ts` 的「系统 schema 版本常量
与水位行停在当前值」把它钉死就是为了这个——那是同一节里唯一写死版本号的一条，
不要顺手改成取常量。
