---
id: US-045
title: 给已有实体加字段：旧库自动补列，补不了的在连接时报错
status: In Progress
priority: High
epic: epic-004-future-features
created: 2026-12-25
updated: 2026-12-25
tags: [core, schema, migration, sqlite, pglite]
---

# 用户故事：给已有实体加字段

## 作为/我想要/以便

**作为** 用 AiaoRX 开发、已经有用户在用的应用的开发者
**我想要** 在实体上加一个字段后，用户的旧库在下次打开时自动有这一列；平台补不了的，打开时就说清楚缺什么
**以便** 不用为每个字段手写两种数据库的 SQL，也不会发布之后才发现用户一保存就失败

## 决定

1. **能安全补的自动补，补不了的在连接时报错，并给出要写的迁移。** owner 于 2026-12-25 选定「能安全补的自动补」。约束仍按 US-030 不自动补：旧数据可能违反约束；补一个可空或有常量默认值的列不会和旧数据冲突，与已经自动补建的缺表是同一类事。
2. **旧库里多出来、非空又没有默认值的列，连接时一并报错。** 字段从实体上删掉后，每次新增都会违反这一列的非空约束。这一条按故事建议实现，负责人未单独确认。

## 现状

1. **缺列时连接照常成功，写入才失败。** 旧库里有 `Note { title }`，新版本给它加 `level`，不写迁移：能打开，能读旧行；修改报 `no such column: level`，新增报 `table app$note has no column named level`。

   原因：[`AiaoRx.#ensureEntityTables()`](../../../packages/rx/src/AiaoRx.ts) 只补建缺的表；[`check_entity_constraints_sqlite`](../../../packages/rx-adapter-sqlite-core/src/table/check-entity-constraints.ts) 只比对 `ck_`、`uq_`、`ex_` 三类约束，不看列。

2. **照公开文档写，库会打不开。** [Schema 迁移](../../../website/docs/migration/schema.md)把「新增字段」列为迁移的用途，示例却是「查出来、补默认值、再更新」，没有加列这一步。原样照抄，示例里的 `find({})` 先报 `Invalid find query rule group`；把查询改对，`UPDATE` 又报 `no such column`。两种情况 `connect()` 都失败，应用整个用不了。旧数据没有丢：换上正确的加列迁移后能重新打开。

3. **文档写的执行时机与代码相反。** 文档说迁移在「建表之后」运行。旧库升级时，应用迁移排在 `#ensureEntityTables()` 之前：

   ```ts
   await runMigrations(this.#config.migrations, localAdapter, this.entityManager);
   await this.#ensureEntityTables(localAdapter);
   ```

   于是在迁移里给新实体写第一行数据，会报 `no such table`，库同样打不开。

4. **两个产品已经各写了一套加列代码。**

   - [aiao-media](https://github.com/aiao-io/aiao-media) 的 `templateAttributionMigration`（`packages/domain/src/config-sync.ts`）为 SQLite 和 Postgres 各写一段。
   - [aiao-desktop](https://github.com/aiao-io/aiao-desktop) 的 `SCHEMA_STEPS`（`apps/web/src/app/data/schema-version.ts`）为 `original_path`、`flagged` 各写一段，表名写死成 `"desktop$desktop_file"` 这样的物理名。

5. **引导指纹看不见基类新加的字段。** [`FINGERPRINT_KEYS`](../../../packages/rx/src/backup/schema-fingerprint-encoding.ts) 取实体的 `properties`，那只是本类声明的字段。只给基类加字段时指纹不变，旧库一直走快速路径，可写检出位的第二套表也不会重建。

**怎么复验**：建一个只有 `Note { title }` 的库并写入一行；给实体加上 `level` 后用同一个库重新打开，分别试不写迁移、照抄文档示例、在迁移里给新实体写数据、手写 `ALTER TABLE … ADD COLUMN` 四种写法。只有最后一种正常。第 1～3 条在 SQLite 系列与 PGlite 上结论相同，只是报错文字不同：照抄示例时 PGlite 报 `Cannot convert undefined or null to object`。

## 方案

### 一个事务里升级

旧库走完整引导时，下面几步在同一个事务里做完，任何一步失败都停在升级之前：

1. 执行应用迁移。迁移里可以先调用 `executor.ensureSchema([Todo])`，把这些实体缺的列和表补上、变更触发器按新结构重建，再回填数据。
2. 比对列。有平台补不了的缺列，或多出来的非空无默认值列，就抛 `AiaoRxColumnDriftError`，一次列出全部实体与列。
3. 补上缺的列，补建缺的表，再建新列上的外键约束与索引。先补列再建表、最后加约束，新列才能引用这次新建的表。
4. 按 US-030 检查约束，重建变更触发器。

- 适配器提供 `upgradeEntityTables(EntityTypes, migrate)`，核心把「执行应用迁移」交给它在事务里先跑。基类有默认实现，按原来的顺序分步做，不补列；自定义适配器不改也能用，只是在它上面调 `ensureSchema` 会报不支持。
- `ensureSchema` 只在迁移的执行器 `MigrationExecutor` 上，普通事务的 `TransactionExecutor` 没有它：普通事务里不该改表结构。
- SQLite 系列的这个事务一开始就拿写锁，再读现有的列。两个标签页同时打开时，后拿到锁的那个看到的是补好之后的表。
- 引导指纹带上继承来的字段，并提高步骤版本：以前缺着列也写下了指纹的库，升级后第一次打开会走一遍完整引导。指纹命中的快速路径不查列。
- 可写检出位的第二套表不在这里补列：表集指纹同样带上继承来的字段，挂上时指纹不符就按新结构整套重建，没提交的改动在变更日志里，不会丢。

### 哪些列能安全补

只看元数据判断，不看表里有没有数据，同一个应用在每台设备上结果相同。

| 新字段                                | 处理                                                               |
| ------------------------------------- | ------------------------------------------------------------------ |
| 可空，没有默认值或默认值是函数        | 自动补，旧行为空                                                   |
| 有常量默认值                          | 自动补，旧行得到默认值                                             |
| 可空的加密字段                        | 自动补，旧行为空                                                   |
| 可空的多对一、一对一关系              | 自动补外键列，外键约束与索引和新建的库一致                         |
| 非空、没有默认值                      | 不补，连接时报错                                                   |
| 非空，默认值是函数                    | 不补，连接时报错                                                   |
| 默认值是当前时间，不论可空与否        | 不补，连接时报错：SQLite 加不了这种列；PGlite 会把升级时刻填给旧行 |
| 非空的加密字段                        | 不补，连接时报错：默认值写进建表语句会留下明文                     |
| 唯一，又有默认值                      | 不补，连接时报错：旧行会得到同一个值                               |
| 有默认值的关系                        | 不补，连接时报错：SQLite 加外键列时默认值必须为空                  |
| 列属于一条复合外键（`foreignKeys`）   | 不补，连接时报错：SQLite 不能给已有的表加表级约束                  |
| 同时声明了新的 CHECK 或条件唯一、排他 | 列照补；约束仍按 US-030 报漂移，由迁移处理，整个事务回滚           |

布尔、枚举、JSON 列自带的取值检查与唯一字段的索引，随列一起建，与新建的库一致。实体级的普通索引只要用到新列，也一起建。

依据的 SQLite 限制：`ADD COLUMN` 不能带 `UNIQUE`；`NOT NULL` 必须有非空默认值；默认值不能是当前时间或括号表达式；带外键的列默认值必须为空（[官方说明](https://www.sqlite.org/lang_altertable.html)）。

比对只看列在不在，不比类型与可空性。SQLite 的列名不分大小写；PGlite 的列名按 63 字节截短后比。搜索插件的 `_fts`、`gc_` 生成列不算多余的列。系统表不在这里比对，由系统迁移负责。

## 交付阶段

| 阶段 | 内容                                               | AC    | 状态 |
| ---- | -------------------------------------------------- | ----- | ---- |
| A    | 连接时发现缺列就报错；改正公开文档的时机说明和示例 | 1～3  | ✅   |
| B    | 自动补列；迁移里可以先补列、补表再回填             | 4～14 | ⬜   |

A 可以单独发布：它不改用户的库，只把「保存时才失败」提前成「打开时说清楚」。

## 范围边界

### In Scope

- 普通字段和外键列的补建、缺列比对、错误信息
- SQLite 系列适配器与 PGlite
- 可写检出位的每一套表（US-314）：主表在引导里补，第二套表在挂上时重建
- 改正 Schema 迁移文档

### Out of Scope

- 改名、改类型、删列、拆表：仍写迁移
- 约束的自动补建：US-030 已定由迁移承担
- 远端 Supabase 的表结构：由服务端迁移负责
- 自动降级
- 老版本写下的变更记录回填新列：重放时按元数据的常量默认值补，与补列的结果一致

## 验收标准

| #   | 前置条件                                                  | 操作                                       | 预期结果                                                              | 状态 |
| --- | --------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------- | ---- |
| 1   | 旧库缺两个实体的共三列，其中有平台不能自动补的列          | `connect()`                                | 抛 `AiaoRxColumnDriftError`，一次列出全部实体与列；业务表没有任何改动 | ✅   |
| 2   | Schema 迁移文档                                           | 按文档示例给旧库加字段并回填               | 示例能跑通，并由测试直接执行；执行时机写的与代码一致                  | ✅   |
| 3   | 旧库有一列实体已不声明：一种可空，一种非空且没有默认值    | `connect()`                                | 可空的忽略；非空的报错并点名这一列                                    | ✅   |
| 4   | 旧库有数据，实体新增可空字段                              | 连接后读旧行，修改旧行，新增一行           | 都成功；旧行该字段为空，其余字段不变                                  | ⬜   |
| 5   | 新增带常量默认值的文本、整数、布尔、日期字段              | 同上                                       | 旧行得到默认值，读出的类型和值与新建的库相同                          | ⬜   |
| 6   | 新增可空的多对一关系                                      | 连接，再写入指向不存在记录的外键           | 外键列、外键约束、索引与新建的库一致；写入被拒                        | ⬜   |
| 7   | 迁移里先 `ensureSchema`，再回填新字段，并给新实体写第一行 | `connect()`                                | 成功；回填与新行都在；迁移只执行一次                                  | ⬜   |
| 8   | 迁移把旧列改名为新字段                                    | `connect()`                                | 旧数据在新字段里；没有再补出一个空列                                  | ⬜   |
| 9   | 补列之后的步骤失败                                        | 修好后重新连接                             | 失败时库停在升级前，旧数据可读；再次连接成功                          | ✅   |
| 10  | 两个标签页同时打开同一个旧库                              | 同时 `connect()`                           | 列只补一次，两边都能读写                                              | ⬜   |
| 11  | 实体与迁移都没有变化                                      | 再次 `connect()`                           | 走引导指纹的快速路径，不多查列                                        | ⬜   |
| 12  | 库里有可写检出位的第二套表；补列之前有改动记录            | 连接后切到第二套表读写；撤销补列之前的改动 | 每套表都有新列；撤销成功                                              | ⬜   |
| 13  | 旧库已由手写迁移补过同一列                                | `connect()`                                | 不重复补，不报错                                                      | ✅   |
| 14  | AC#1、#3～#13                                             | 在 SQLite 系列与 PGlite 上跑同一组用例     | 结果一致                                                              | ⬜   |

验收证据：AC#1、#2、#3、#9、#13 见 [`entity-columns-upgrade.spec.ts`](../../../packages/rx-adapter-electron/src/__tests__/entity-columns-upgrade.spec.ts)，SQLite 与 PGlite 跑同一组；AC#2 直接执行中英两份文档里的示例代码。升级一开始就拿写锁见 [`upgrade-write-lock.spec.ts`](../../../packages/rx-adapter-electron/src/__tests__/upgrade-write-lock.spec.ts)。其余待实现。

## 实现文件

- `packages/rx/` — 引导顺序、`ensureSchema`、`AiaoRxColumnDriftError`
- `packages/rx-adapter-sqlite-core/`、`packages/rx-adapter-pglite/` — 读取现有列、生成加列 SQL
- `website/docs/migration/schema.md`

## References

- [US-030 声明式存储约束](US-030-declarative-storage-constraints.md)：约束漂移的先例
