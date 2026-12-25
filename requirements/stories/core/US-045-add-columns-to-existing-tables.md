---
id: US-045
title: 给已有实体加字段：旧库自动补列，补不了的在连接时报错
status: Backlog
priority: High
epic: epic-004-future-features
created: 2026-12-25
updated: 2026-12-25
tags: [core, schema, migration, sqlite, pglite]
admission: pending
---

# 用户故事：给已有实体加字段

## 作为/我想要/以便

**作为** 用 AiaoRX 开发、已经有用户在用的应用的开发者
**我想要** 在实体上加一个字段后，用户的旧库在下次打开时自动有这一列；平台补不了的，打开时就说清楚缺什么
**以便** 不用为每个字段手写两种数据库的 SQL，也不会发布之后才发现用户一保存就失败

## 立项

留在立项池，等 owner 排期。症状已经能在发布版上复现，两个产品各自绕过，不属于价值待证。准入前先定下面「准入前要 owner 决定」的两条。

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

**怎么复验**：用已发布的 0.0.31 与 sqlite-wasm，在浏览器里建一个只有 `Note { title }` 的库并写入一行；给实体加上 `level` 后用同一个库重新打开，分别试不写迁移、照抄文档示例、在迁移里给新实体写数据、手写 `ALTER TABLE … ADD COLUMN` 四种写法。只有最后一种正常。PGlite 没有实测，按代码**推断**第 1～3 条同样成立。

## 方案

连接时按这个顺序处理旧库：

1. 执行应用迁移。迁移里可以先调用 `executor.ensureSchema([Todo])`（名称可协商），把这些实体缺的列和表补上，再回填数据。
2. 给其余实体补上能安全补的列，再补建缺的表。
3. 比对列。还缺的，抛 `AiaoRxColumnDriftError`，一次列出全部实体与列。

哪些列能安全补：

| 新字段                          | 处理                                           |
| ------------------------------- | ---------------------------------------------- |
| 可空                            | 自动补，旧行为空                               |
| 有常量默认值                    | 自动补，旧行得到默认值                         |
| 可空的多对一、一对一关系        | 自动补外键列，外键约束与索引和新建的库一致     |
| 非空、没有默认值                | 不补，连接时报错，提示先回填或改为可空         |
| 非空，默认值是函数或当前时间    | 不补，连接时报错                               |
| 非空的加密字段                  | 不补，连接时报错：默认值写进建表语句会留下明文 |
| 同时声明了新的 CHECK 或唯一约束 | 列照补；约束仍按 US-030 报漂移，由迁移处理     |

SQLite 自身的限制与此一致：`ADD COLUMN` 不能带 `UNIQUE`；`NOT NULL` 必须有非空默认值；默认值不能是当前时间或括号表达式；带外键的列默认值必须为空（[官方说明](https://www.sqlite.org/lang_altertable.html)）。

## 交付阶段

| 阶段 | 内容                                               | AC    | 状态 |
| ---- | -------------------------------------------------- | ----- | ---- |
| A    | 连接时发现缺列就报错；改正公开文档的时机说明和示例 | 1～3  | ⬜   |
| B    | 自动补列；迁移里可以先补列、补表再回填             | 4～14 | ⬜   |

A 可以单独发布：它不改用户的库，只把「保存时才失败」提前成「打开时说清楚」。

## 范围边界

### In Scope

- 普通字段和外键列的补建、缺列比对、错误信息
- SQLite 系列适配器与 PGlite
- 可写检出位的每一套表（US-314）
- 改正 Schema 迁移文档

### Out of Scope

- 改名、改类型、删列、拆表：仍写迁移
- 约束的自动补建：US-030 已定由迁移承担
- 远端 Supabase 的表结构：由服务端迁移负责
- 自动降级

## 准入前要 owner 决定

1. **自动补，还是只报错？** 建议自动补。US-030 对约束选了不自动补，是因为旧数据可能违反约束；补一个可空或有默认值的列不会和旧数据冲突，和已经自动补建缺表是同一类事。
2. **旧库里多出来、非空又没有默认值的列怎么办？** 字段从实体上删掉后，新增会违反这一列的非空约束（**推断**）。建议连接时一并报错（AC#3）。

## 验收标准

| #   | 前置条件                                                  | 操作                                       | 预期结果                                                              | 状态 |
| --- | --------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------- | ---- |
| 1   | 旧库缺两个实体的共三列，其中有平台不能自动补的列          | `connect()`                                | 抛 `AiaoRxColumnDriftError`，一次列出全部实体与列；业务表没有任何改动 | ⬜   |
| 2   | Schema 迁移文档                                           | 按文档示例给旧库加字段并回填               | 示例能跑通，并由测试直接执行；执行时机写的与代码一致                  | ⬜   |
| 3   | 旧库有一列实体已不声明：一种可空，一种非空且没有默认值    | `connect()`                                | 可空的忽略；非空的报错并点名这一列                                    | ⬜   |
| 4   | 旧库有数据，实体新增可空字段                              | 连接后读旧行，修改旧行，新增一行           | 都成功；旧行该字段为空，其余字段不变                                  | ⬜   |
| 5   | 新增带常量默认值的文本、整数、布尔、日期字段              | 同上                                       | 旧行得到默认值，读出的类型和值与新建的库相同                          | ⬜   |
| 6   | 新增可空的多对一关系                                      | 连接，再写入指向不存在记录的外键           | 外键列、外键约束、索引与新建的库一致；写入被拒                        | ⬜   |
| 7   | 迁移里先 `ensureSchema`，再回填新字段，并给新实体写第一行 | `connect()`                                | 成功；回填与新行都在；迁移只执行一次                                  | ⬜   |
| 8   | 迁移把旧列改名为新字段                                    | `connect()`                                | 旧数据在新字段里；没有再补出一个空列                                  | ⬜   |
| 9   | 补列之后的步骤失败                                        | 修好后重新连接                             | 失败时库停在升级前，旧数据可读；再次连接成功                          | ⬜   |
| 10  | 两个标签页同时打开同一个旧库                              | 同时 `connect()`                           | 列只补一次，两边都能读写                                              | ⬜   |
| 11  | 实体与迁移都没有变化                                      | 再次 `connect()`                           | 走引导指纹的快速路径，不多查列                                        | ⬜   |
| 12  | 库里有可写检出位的第二套表；补列之前有改动记录            | 连接后切到第二套表读写；撤销补列之前的改动 | 每套表都有新列；撤销成功                                              | ⬜   |
| 13  | 旧库已由手写迁移补过同一列                                | `connect()`                                | 不重复补，不报错                                                      | ⬜   |
| 14  | AC#1、#3～#13                                             | 在 SQLite 系列与 PGlite 上跑同一组用例     | 结果一致                                                              | ⬜   |

验收证据：待实现。

## 实现文件

- `packages/rx/` — 引导顺序、`ensureSchema`、`AiaoRxColumnDriftError`
- `packages/rx-adapter-sqlite-core/`、`packages/rx-adapter-pglite/` — 读取现有列、生成加列 SQL
- `website/docs/migration/schema.md`

## References

- [US-030 声明式存储约束](US-030-declarative-storage-constraints.md)：约束漂移的先例
