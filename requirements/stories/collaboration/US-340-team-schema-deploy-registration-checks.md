---
id: US-340
title: 团队 schema 由部署登记：部署身份的幂等登记、可关掉的成员会话登记、导出的预演与可扩展的记录检查
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, schema, checks, security, admin]
candidate_acs: [8]
---

# 用户故事：团队 schema 由部署登记

## 作为/我想要/以便

**作为** 部署团队数据应用的部署方与应用开发者（Admin：数据模式只由部署登记，成员会话一律不能登记）
**我想要** 平台有一条只供部署调用的 schema 登记路径：操作者记为部署身份、同编号同内容重跑无变化；应用可以关掉成员会话经命令入口登记；平台导出不写库的预演；记录检查能覆盖类型、格式、范围与规范化的唯一值，或由应用注入检查
**以便** 管理员会话登记 schema 这条安全口子可以关上，部署可以反复执行，Admin 改用平台之后检查不变弱

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 5 项（owner 拍板）：平台加部署专用、幂等的登记路径，应用可以关掉成员会话的登记，[ADMIN-US-246](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) AC#4、AC#5 不变。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置（AC#10）。

## Admin 踩到的症状

- 平台的 `POST workbench/schema` 对持有 manage 的成员开放；Admin 只许部署登记，管理员会话也被拒（ADMIN-US-246 AC#5，协作包 `server/schemas.ts` 的 `schemaGuards`）。照平台现状迁过去，管理员能绕过部署改数据模式。
- 部署脚本每次发布都登记一遍：平台对同编号返回 `state`，重跑就失败；Admin 要同内容无变化、不写审计，操作者记为部署身份（ADMIN-US-246 AC#4）。
- Admin 的检查按完整的字段描述做类型、格式、范围与步长校验，唯一值按规范化之后比较（布尔、日期时刻，迁移 `202612010001_normalize_unique_keys`），部署还能注入 `RecordCheck`（协作包 `checks.ts`）；平台只有必填、唯一、引用、取值四种规则，唯一值按原始 JSON 比较。照平台现状迁过去，Admin 今天拒绝的值会被放行（[D-09](../../../rx-admin-template/requirements/decisions.md#d-09协作后端收敛方向) 第 4 条）。
- 部署前的 `--schema-dry-run` 在平台没有对应。

## 现状

1. [`registerTeamSchema`](../../../packages/rx-plugin-team/src/server/pull-engine.ts) 要求调用者是持有 manage 的成员；第一次登记要求主干为空（[`assertTrunkEmpty`](../../../packages/rx-plugin-team/src/server/pull-engine.ts)）；版本号不大于当前版本报 `state`（`schema_version_not_newer`），同内容重跑也一样；审计的操作者是调用者。
2. 命令入口的 `POST workbench/schema` 路由对所有成员会话开放，权限只在引擎里按 manage 判；装配项 [`TeamCommitHandlerOptions`](../../../packages/rx-plugin-team/src/server/commit-handler.ts) 没有关掉它的开关。
3. 清单的字段规则只有 [`TeamSchemaField`](../../../packages/rx-plugin-team/src/pull-protocol.ts) 的 `required`、`unique`、`references`、`values`；唯一检查 [`uniqueFindings`](../../../packages/rx-plugin-team/src/pull-checks.ts) 按规范化的 JSON 文本比较，`true` 与 `1`、同一时刻的两种日期写法算不同的值。
4. [`checkTeamRecords`](../../../packages/rx-plugin-team/src/pull-checks.ts) 从 `./server` 导出，但没有「拿一份清单对主干现有数据预演登记」的入口。

## 范围边界

### In Scope

- **部署登记**：一个不经成员会话的服务端入口（函数，给部署脚本在服务端连接上调用），操作者记为部署身份（如 `deploy:<发布号>`，由调用方给）；第一次登记照旧要求主干为空（可以有空的根）；同编号同内容重跑无变化、不写审计、不加修订；同编号不同内容以 `state` 拒绝并写明。
- **关掉成员会话登记**：命令入口加一个选项，打开后 `POST workbench/schema` 对任何成员会话以 `forbidden` 拒绝；默认不变（manage 成员照旧可以登记）。
- **预演**：导出一个不写库的函数，对主干现有数据按新清单跑登记时的全部检查，返回不合规的记录与总数。
- **更强的检查**：二选一，实现前定——清单字段加类型、格式、范围与步长规则并规范化唯一值；或者命令入口接受应用注入的记录检查（拿到清单与改到的记录，返回检查发现），在生成候选、合并与登记时与平台规则一起跑。两种都要让唯一值按规范化之后比较。
- 检查发现的形状不变（`TeamCheckFinding`），三端无改动。

### Out of Scope

- Admin 的部署脚本、发布号与 `schema-dry-run` 命令行：ADMIN-US-290 阶段 C（`bootstrap.ts`、`bootstrap-task.ts`）。
- schema 清单由实体声明生成（`teamSchemaOf()`）的扩充：随检查规则一并做，但不改它的现有输出。

## 验收标准

| #   | 前置条件                                                                   | 操作                                                                        | 预期结果                                                                                            | 状态                                                                |
| --- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | 空分区（主干只有空的根或还没有主干）                                       | 部署入口以 `deploy:r1` 登记版本 1                                           | 工作台建立，schema 版本 1；审计的操作者是 `deploy:r1`；不需要任何成员会话                           | ✅                                                                  |
| 2   | 同 AC#1，已登记                                                            | 部署入口以 `deploy:r2` 登记同一份版本 1；再拿一份编号 1、内容不同的清单登记 | 前者无变化：工作台修订、审计行数都不变；后者以 `state` 拒绝，写明编号已登记且内容不同               | ✅                                                                  |
| 3   | 主干有一条不满足新版本的记录                                               | 部署入口登记版本 2；先跑预演                                                | 预演返回这条记录与总数 1、什么都不写；登记以 `invalid`（`schema_violations`）拒绝，工作台仍是版本 1 | ✅                                                                  |
| 4   | 命令入口打开「关掉成员会话登记」                                           | 持有 manage 的管理员与只读成员各经 `POST workbench/schema` 发一份部署清单   | 都以 `forbidden` 拒绝；工作台与审计不变                                                             | ✅                                                                  |
| 5   | 默认配置                                                                   | 跑 US-322 AC#7 与现有登记用例                                               | 不改断言通过：manage 成员照旧可以登记，版本号不递增照旧报 `state`                                   | ✅                                                                  |
| 6   | 清单把数量字段声明为 1～100 的整数、邮箱字段声明为邮箱格式、日期字段为日期 | PR 里分别写入 101、3.5、非邮箱字符串、非日期字符串                          | 生成候选时逐条给出检查发现（实体、主键、字段、规则），合并被拒；同样的值登记新版本时也被列出        | ✅                                                                  |
| 7   | 一个布尔字段与一个日期字段声明唯一                                         | 两条记录分别写 `true` 与 `1`；另两条写同一时刻的两种日期写法                | 都判为重复，给出唯一检查发现                                                                        | ✅                                                                  |
| 8   | 若选注入检查：命令入口给一个应用检查，它拒绝某实体的某个组合               | 生成候选、合并、登记新版本                                                  | 应用检查的发现与平台规则的发现合在一起返回，三处结论一致；不给应用检查时行为不变                    | ⬜ 移出：实现前定选清单规则（见「实现时定下的设计」），不做注入检查 |
| 9   | 一次性 Supabase 栈，Node 与 Edge Function 两个入口                         | 两个入口各跑一遍 AC#1～#7（部署入口在服务端连接上调用）                     | 结论一致                                                                                            | ✅                                                                  |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`；内存里的用例在 `src/__tests__/schema-deploy.spec.ts`（部署登记、预演、关掉成员会话登记与取值规则的引擎用例）、`pull-checks.spec.ts`「US-340 清单的取值规则」、`pg-pull-store.spec.ts`「US-340 按类型查同值」与 `pull-handler.spec.ts`「US-340 AC#4」，真栈用例在 `src/__tests__/stack/schema.stack.spec.ts`，两个入口经 `describe.each` 跑同一组。Admin 一侧由 ADMIN-US-290 AC#10 验收）：

- **AC#1**：`schema-deploy.spec.ts`：`deployTeamSchema({ deployId: 'deploy:r1' })` 在空分区上交回 `changed: true` 与平台默认规则的工作台；审计只有一行 `schema`，`actorId` 是 `deploy:r1`、`details` 是 `{ version: 1, previous: null }`，schema 历史记作 `deploy:r1`；这个事务只拿团队行与主干引用两把锁（`lockLog`），不读也不锁任何成员行，团队频道收到 `workbench`。主干只有空的根时照样登记，第一次登记可以指定主干名并采用传入的默认规则，之后换主干名以 `invalid`（`trunk_fixed`）拒绝；主干上有不经合并的提交以 `state`（`trunk_not_empty`）拒绝、什么都不写；`deployId` 不是 `deploy:` 开头、分区或主干名不合规、清单不合规都以 `invalid` 拒绝，团队不存在是 `not_found`（`no_team`）。真栈 AC#1 两个入口经 `<前缀>/deploy/schema`（不带任何令牌，在入口自己的 `rx_team_commands` 连接池上调同一个函数）登记，库里 `workbenches.updated_by`、`schema_versions.registered_by` 与 `audit.actor_id` 都是 `deploy:r1`；先上传空的根再登记同样成功。
- **AC#2**：`schema-deploy.spec.ts`：`deploy:r2` 重跑同一份版本 1（每个对象的键倒过来写）交回 `changed: false`，内存库的整份状态（工作台、schema 历史、审计、团队修订号与通知）与重跑之前逐项相同；编号 1、内容不同的清单以 `state`（`schema_content_differs`，`version: 1`）拒绝、状态不变；登记版本 2 之后再交版本 1 以 `state`（`schema_version_not_newer`）拒绝。真栈 AC#2 两个入口：重跑之后库里工作台的版本、修改者与修改时刻、schema 历史、审计与团队修订号逐字不变，内容不同的回 409 同样的细节。
- **AC#3**：`schema-deploy.spec.ts`：主干上 p2 的币种不满足版本 2，`previewTeamSchema()` 交回 `{ unchanged: false, total: 1, violations: [p2 的 currency / value] }`、内存库状态不变；`deployTeamSchema()` 以 `invalid`（`schema_violations`，同样的 `total` 与 `violations`）拒绝，工作台仍是版本 1。预演与登记同一套判定：同编号同内容是 `unchanged: true`，同编号不同内容、清单不合规、主干不空照样拒绝，预演不拿任何锁。真栈 AC#3 两个入口：预演回 200 同样的结果、库里什么都没变，登记回 400 同样的细节、库里仍是版本 1。
- **AC#4**：`pull-handler.spec.ts`（`test-runtimes` 在 Node 与 Supabase Edge Runtime v1.74 上各跑一遍）：命令入口打开 `deployOnlySchema` 时持有 manage 的管理员与只读成员发部署清单都回 403 `forbidden`（`schema_deploy_only`），不带令牌回 401（先验签），读工作台仍为空、审计没有一行；`schema-deploy.spec.ts` 经内存命令入口 `memoryTeamServer({ deployOnlySchema: true })` 同样被拒，部署入口登记之后管理员再发版本 2 仍回 403、状态不变。真栈 AC#4 两个入口挂在 `<前缀>/deploy-only` 的入口（`teamCommitHandlerFromEnv(…, { deployOnlySchema: true })`）对管理员与只读成员都回 403，库里没有这个分区的工作台；部署登记之后管理员再发版本 2 仍回 403，库里逐字不变。
- **AC#5**：默认配置下 US-322 的 `pull-engine.spec.ts`（「只有 manage 能登记与改规则」与 AC#7「登记新 schema 版本」，版本号不递增报 `schema_version_not_newer`）、`pull-handler.spec.ts`、`extension-placement.contract.spec.ts`（登记 schema 第一次与之后的存储调用序列）与真栈 `pulls.stack.spec.ts`、`stages.stack.spec.ts` 不改断言全部通过；`schema-deploy.spec.ts` 与真栈 AC#5 另确认默认的命令入口上 manage 成员照旧登记，同编号再登记回 409 `schema_version_not_newer`。
- **AC#6**：`schema-deploy.spec.ts`：清单把库存声明为 1～100 的整数、联系人为邮箱、上架日期为日期，PR 写入 101、3.5、非邮箱与非日期，候选的 `findings` 逐条给出实体、主键、字段与规则（`range`、`type`、`format`、`type`），批准回 `not_approvable`，合并回 `blocked` 且原因里有 `checks_failed`；同样的值先按不带规则的清单合进主干，再登记带规则的版本 2 时预演、部署登记与成员登记都列出同样四条。`pull-checks.spec.ts` 逐项钉住类型（含布尔收 0 / 1、日历上不存在的日期）、格式（邮箱、链接、电话、标识）、范围与步长（浮点容差同 `@aiao/rx`）、每个字段至多一条发现、空值只归必填管、声明了类型时 `values` 与唯一同一套规范化（布尔字段的 `1` 当 `true`，不带类型的字段照旧按原值），以及配错的规则（格式配在非文本上、上下界配在非数值上、`min` 大于 `max`、`step` 不大于 0、非有限数）以 `invalid_schema` 指出位置。真栈 AC#6 两个入口结论相同。
- **AC#7**：`schema-deploy.spec.ts`：声明唯一的布尔与日期字段，同一个 PR 里 `true` 与 `1`、`2026-12-18T08:00:00+08:00` 与 `2026-12-18T00:00:00.000Z` 四条都给出 `unique`；主干上已有 `true` 与零点的日期时，PR 写 `1` 与只有日期的写法，经存储的查找（`findRecords` 按字段类型规范化）判为重复；不带规则时合进主干的同样四条，在登记声明唯一的版本 2 时全部列出。`pull-checks.spec.ts` 另确认不带类型的唯一字段照旧按原值（`true` 与 `1` 不算重复）、不带时区的日期时间原样比较；`pg-pull-store.spec.ts` 钉住 PostgreSQL 的查法：布尔把 `true` 与 `1` 一起按包含查（不加日期前缀那一支），日期另按前后一天的三个日期前缀取候选、再按规范化的取值筛，不给类型时语句与之前逐字相同。真栈 AC#7 两个入口：主干上的 `true` 与 `2026-12-18T00:00:00Z`，PR 写 `1` 与 `+08:00` 的同一时刻都判为重复；登记声明唯一的版本 2 时四条都列出。
- **AC#9**：`schema.stack.spec.ts` 的 AC#1～#7 在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致，部署登记在入口自己的服务端连接上调用；同一次 `test-stack` 里 fresh、app-owned 与 full 三组全部通过。

AC#8 移出（`candidate_acs`）：「更强的检查」两种做法实现前定为清单规则，注入检查不做，理由见下文「实现时定下的设计」。

## 技术笔记

- **部署入口的身份**：部署入口不走验签，只在服务端连接上调用（与 `rx_team.ensure_team()` 同一类可信操作），所以它不进命令入口的路由；审计表的操作者列要能存非用户标识。
- **同内容判定**：清单按规范化的 JSON 比较（键序无关），与 US-322 读回候选时按 jsonb 规则重排键序的做法一致。
- **两种检查做法的取舍**：清单加规则让检查跨应用复用、客户端也能用同一份清单校验；注入检查接口面小、Admin 能原样搬 `RecordCheck`，但客户端与服务端的校验会分成两份。
- **实现时定下的设计**：
  - **检查选清单规则，不做注入检查**（AC#8 移出）：AC#6 的前置条件本身是「清单把字段声明为……」，而规范化的唯一值要知道字段是布尔还是日期，两种做法都离不开清单上的类型；规则在清单里，客户端与服务端用同一份清单校验。字段加 `type`（`string`、`number`、`integer`、`boolean`、`date`）、`format`（`email`、`url`、`phone`、`uuid`，只配 `string`）、`min` / `max` / `step`（只配数值类型），判定照 `@aiao/rx` 的 `validateFieldValue()` 与 Admin 协作包的 `decodeDate()` / `decodeBoolean()` / `uniqueValue()` 写在纯模块 `pull-checks.ts` 里（服务端不导入 `@aiao/rx`）。Admin 的 `RecordCheck`（部署注入、默认没有）若要搬，挂在 US-334 的 `mergeBlockers` 上。
  - **检查发现的形状**：`TeamCheckFinding` 的字段不变，`problem` 多了 `type`、`format`、`range` 三个取值；三端绑定只透传发现，没有改动。
  - **部署身份**：`deployId` 必须是 `deploy:` 加发布号（字母或数字开头，至多 120 位），前缀保证它与成员的用户标识不会相同；审计、schema 历史与工作台的操作者列本来就是 `text`，SQL 不用改。
  - **部署入口不进命令入口的路由**：`deployTeamSchema()` 是 `./server` 的函数，锁团队行（团队不存在即 `not_found`）、不读成员；不经扩展钩子、不记回执，幂等靠同编号同内容无变化。
  - **预演**：`previewTeamSchema()` 与部署登记共用判定（同一个内部函数），不写、不加锁、不核对团队是否存在；部署时在自己的事务里重新检查，以部署时的结论为准。
  - **PostgreSQL 上的规范化查找**：`findRecords` 多一个可选的取值类型。布尔把 `0` / `1` 与 `false` / `true` 一起按包含查，照旧走 `fields` 的索引；日期的时区写法无穷多，包含查不全，另按 UTC 日期前后一天的三个日期前缀取候选、再按规范化的取值筛，这一支只扫这个实体的行（只有声明唯一的日期字段走到；Admin 现有清单没有唯一的布尔或日期字段）。不给类型时语句与之前逐字相同。
  - **`teamSchemaOf()` 不变**：它照旧只生成 `required`、`unique`、`references`、`values`，现有输出不变；要取值规则的应用在清单里自己写。
- **后续（Admin [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 构建计划 C11、T9 的检查语料发现，待修）**：Admin 把只含空白的文本当作缺失——必填报错，类型、取值集合、格式与唯一都不查；平台的空值只认不存在、`null` 与空串，只含空白的文本照样按类型、取值集合、格式与唯一检查，必填却不报。语料（Admin `packages/rx-collaboration/src/server/team-schema.spec.ts`，随机历史编辑、规划、每种格式、产品清单与唯一日期布尔共 281 份）里两边只在一边出现的位置，除了这一条，只有唯一字段平台多报第一个持有者（两边都拦）与网址限定协议（Admin 更严）。Admin 更严的一侧由 Admin 扩展的合并阻塞 `ext:checks` 补上；平台更严的一侧（只含空白的文本落在有类型、取值集合、格式或唯一的字段上，平台拦、Admin 放行）要在 Admin 阶段 C 的命令入口接上之前修掉。把只含空白的文本当作空，必填一侧对平台的其他使用方是收紧，修法要平台负责人确认。
  - **已修（2026-12-20，Admin [D-45](../../../rx-admin-template/requirements/decisions.md#d-45阶段-c-与现行引擎不同的四处) 第 4 项，平台负责人选「加开关」）**：清单加可选的 `blankText: 'value' | 'empty'`。不设或 `'value'` 时照旧当作取值，平台其他使用方不受影响；`'empty'` 时只含空白的文本（`trim()` 之后为空串）与不存在、`null`、空串同样算空——必填报 `required`，类型、取值集合、格式、唯一与引用都不查。`assertTeamSchema()` 只收这两个取值，别的以 `invalid_schema`（`path: '$.blankText'`）拒绝。Admin 翻出来的清单带 `'empty'`，检查语料里两边不再有这一处差异。用例：`src/__tests__/blank-text.spec.ts`（缺省与 `'value'` 照查、`'empty'` 都不查且必填报、前后带空白的取值照查、形状校验）先红后绿；Admin `team-schema.spec.ts` 的语料里平台拦下、Admin 放行的样本归零。
- **要改的文件**：`src/server/pull-engine.ts`（部署登记、同内容无变化、预演）、`src/server/commit-handler.ts`（关掉成员会话登记的选项；注入检查）、`src/pull-protocol.ts` 与 `src/pull-checks.ts`（规则、规范化唯一值）、`src/pulls.ts`（`teamSchemaOf()` 生成新规则）、`src/server/pg-pull-store.ts` 与 `sql/07-pulls.sql`（审计操作者）、`src/server.ts`（导出）、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)（AC#7，「实现时定下的设计」：检查只认清单）
- Admin [D-09](../../../rx-admin-template/requirements/decisions.md#d-09协作后端收敛方向) 第 4 条、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-246](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
