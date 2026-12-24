---
id: ADMIN-US-292
title: 给已登记的实体加一个可空字段
status: Done
priority: High
epic: ADMIN-EPIC-007
created: 2026-12-24
updated: 2026-12-24
tags: [admin, workbench, schema, collaboration, upgrade]
dependsOn: [ADMIN-US-246, ADMIN-US-291]
capabilities: [rx:US-319]
---

# 用户故事：给已登记的实体加一个可空字段

## 作为/我想要/以便

**作为** 已经上线、工作台里有数据的产品的开发者
**我想要** 给已有的实体加一个可空字段，按平常的升级步骤登记、发布
**以便** 大家设备上的旧副本照常打开、编辑、拉取和切分支，没推送的修改一条不少

## 背景

[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md) 只支持新增实体与收紧约束，给已有实体加字段被清单门禁拦下，留给「加列能力验证通过后」另立的故事。[ADMIN-US-291](ADMIN-US-291-collaboration-in-other-repositories.md) 的首个使用方 aiao-media 上线后就要用到。服务端登记得了，断在浏览器：平台打开旧副本时只补缺的表，不补缺的列，而变更触发器按新的实体定义生成，这个实体的新增、修改、删除与拉取于是都失败。

## 范围边界

### In Scope

- 清单门禁放行加在已有实体上的可空、非必填字段，含可空的单值关联；这样的字段不能带默认值，也不能用在存储约束里
- 旧的本机副本打开时补上新列
- 还开着旧应用的标签页不导入新版本：拉取、合并之后的落地、打开此设备上没有的分支、重新载入本机副本
- 加字段之前的记录被变更请求删除时，刷新合并预览与推送照常
- 登记被平台拒绝时逐条列出不合格的记录
- 独占一个数据库的 Admin 与装进已有业务的库（宿主模式）行为相同

### Out of Scope

- 加必填字段：先以可空字段发布，补齐数据之后再按 ADMIN-US-246 收紧成 `required: true`；列保持可空，改成不可空由门禁拦下
- 给后加的字段声明默认值：加字段之前的记录在主干上没有这个值，各设备会各算各的
- 删字段、改取值类型、换命名空间、把实体移出注册清单：仍由清单门禁拦下
- 替已有记录回填新字段的值

## 验收标准

| #   | 前置条件                                                                                 | 操作                                                                     | 预期结果                                                                             | 状态 |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ---- |
| 1   | 已登记的清单含资产                                                                       | 给资产加一个可空、非必填的字段，运行生成命令与门禁                       | 写出清单与新的一行指纹，门禁通过                                                     | ✅   |
| 2   | 同上                                                                                     | 加的字段必填、不可空、带默认值，或用在存储约束里                         | 拒绝并写明是哪个字段、为什么；不写出清单，不追加指纹                                 | ✅   |
| 3   | 旧副本里有主干历史、一条分支与一条没推送的修改                                           | 用新应用打开                                                             | 没推送的修改还在；这个实体的新增、修改、删除、拉取与切分支都正常，旧记录的新字段为空 | ✅   |
| 4   | 同上，在真实浏览器的 sqlite-wasm 里                                                      | 同上                                                                     | 同上                                                                                 | ✅   |
| 5   | 工作台已登记新的数据模式，标签页还是旧应用                                               | 合并变更请求、打开此设备上没有的分支、重新载入本机副本、拉取途中登记生效 | 都不导入新版本，提示「应用有更新，刷新页面后可用」；本机副本没有被删或标成需要修复   | ✅   |
| 6   | 变更请求删除一条加字段之前的记录，并有一条已解决的必须处理讨论；另一次合并给它填了新字段 | 刷新合并预览、推送                                                       | 都成功，讨论按记录有没有变决定要不要重新打开；升级之前生成的预览同样适用             | ✅   |
| 7   | 主干上有不合新清单的记录，只有平台查得出                                                 | 登记                                                                     | 以 checks 拒绝，逐条写明记录、字段与说明，带总数                                     | ✅   |

验收证据（[PR #32](https://github.com/aiao-io/aiao/pull/32)）：

- AC#1、AC#2：协作包 `src/schema-lock.spec.ts` 的「给已有实体加可空字段（ADMIN-US-292）」一组，产品根 `scripts/schema-manifest.spec.mjs` 的「ADMIN-US-292：……」；收紧成 `required: true` 放行、改成不可空拒绝也在前一组里。
- AC#3：`src/client/added-columns.spec.ts`，跑共用场景 `added-columns.suite.testing.ts`（Node 里的 SQLite）：没推送的修改、新增修改删除、切分支、拉取、放弃与恢复、挂上旧的工作树、只读打开、隔了几版才打开，补出来的列、外键与索引与新建的副本逐项相同。
- AC#4：`src/client/added-columns.browser.spec.ts`，真实 Chromium 里的 sqlite-wasm 与 IndexedDB，跑同一份场景，装着全文搜索；另有一条新字段参与搜索的。目标是 `admin-collaboration:test-browser`。
- AC#5：`src/client/controller.spec.ts`（拉取、合并之后的落地、打开此设备上没有的分支、重新载入本机副本，按编号判定），共用场景里的「旧应用不导入新版本」（按版本内容判定，编号还没读到时也拦）。
- AC#6：`src/server/team-history.spec.ts` 的「加字段之前的记录被预览删除……」，真实 PostgreSQL 上另有 `src/server/repository.integration.spec.ts` 的「给已有实体加一个可空字段（ADMIN-US-292）」。
- AC#7：`src/server/schema-deploy.spec.ts`、`src/server/team-errors.spec.ts`，真实 PostgreSQL 上另有 `src/server/repository.integration.spec.ts` 的「登记只被平台拒绝（ADMIN-US-292 AC#7）」。

## 技术笔记

- 补列放在协作包里（`teamDatabaseOptions()` 给出的 `AiaoRxOptions.migrations`），不改平台包：使用方装的是 npm 上的 `@aiao/*`，平台的改动要等发版。迁移名带着注册清单的短哈希，同一版应用只跑一次；隔了几版才打开时一次补齐。新建的副本由平台直接建出全部列，不跑它。
- 补出来的列可空、没有默认值，与登记时的规则一致。后加的字段因此有四条限制，都由清单门禁拦下：加的时候可空且非必填；不能有默认值（新设备从头载入时会给旧记录填上，旧副本里是空，两边之后对不上）；不能用在表级的存储约束里（已有的表加不上）；之后不能改成不可空（新设备重放加字段之前的新增会写不进去，首次载入就失败）。补齐数据之后要收紧，用 `required: true`。
- 新字段参与全文搜索时，搜索插件认出索引的字段变了会拒绝安装，搜索就一直不可用；补列时把这张表的索引与它的安装记录一起删掉，插件照新的字段重建并回填。
- 旧应用不导入新版本有两道：读到的编号比内置的高时先停下，不删也不改本机副本；编号还没读到时，按版本里有没有不认识的实体与字段判定。
- 刷新合并预览要比较讨论锚定的记录有没有变，原来让平台重算旧预览的增量。旧记录当时没有新字段这个键，主干填过值再倒回去是空值，与存下的摘要对不上，整条命令失败。改用 Admin 自己存下的那份修改，已有的预览不用迁移。

### 没有覆盖的

- 旧标签页与新标签页同开一份副本时，旧应用切一次分支，分支上新增的记录在本机表里的新字段会变空（版本与没推送的修改里还在，用新应用再切一次即恢复）。旧标签页此时只提示刷新，不拦切分支。
- 平台自己的只读查询 `readTeamCandidate()` 读过期的预览时仍会重算增量，遇到 AC#6 的数据会报 `candidate_inconsistent`。Admin 的界面不用它，读的是自己存下的修改。部署注入的检查也重算增量，但只对没过期的预览做，主干没有动过，不受影响。
- 从一开始就有的字段由可空改成不可空，新设备载入更早的空值时按同样的道理也会失败；这属于 ADMIN-US-246 的收紧约束，门禁今天不拦，这里没有改。

## 实现文件

- `packages/collaboration/src/schema-lock.ts`、`scripts/schema-manifest.mjs`
- `packages/collaboration/src/client/added-columns.ts`、`short-hash.ts`、`team-database.ts`
- `packages/collaboration/src/client/schema-gate.ts`、`sync-reasons.ts`、`controller.ts`
- `packages/collaboration/src/server/team-history.ts`、`team-side-data.ts`
- `packages/collaboration/src/team-commands/errors.ts`
- `packages/collaboration/vitest.browser.config.mts`
