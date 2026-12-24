---
id: RV-01a2a75076f57e09bb6029db9d3f0db7
title: '身份摘要的域串随改名变了，0.0.29 绑定过身份的库把原主人判成别的身份'
project: 'rx'
status: Fixed
severity: 'P1'
anchors:
  [
    'packages/rx/src/system/identity-binding.ts#getAiaoRxIdentityKey',
    'packages/rx/src/system/identity-binding.ts#assertIdentityBinding',
    'packages/rx/src/AiaoRx.ts#writeIdentityBinding',
    'packages/rx-plugin-sync/src/scoped-sync.ts#identityFingerprint',
    'packages/rx-plugin-sync/src/remote-backend.ts#bindScopedIdentity'
  ]
affected_projects: ['rx-plugin-sync', 'rx-adapter-sqlite-core', 'rx-adapter-pglite', 'rx-adapter-supabase']
related_findings: ['RV-01a2118227d9715ab33e8ef2556bb4b6']
found_on_branch: 'refs/heads/fix/identity-digest'
found_view: commit
found_snapshot: '05cabef0c4894c6571679909689de996e350aad7'
found_range: project
found_base: null
created: 2026-12-24
updated: 2026-12-24
pr: null
---

# RV-01a2a75076f57e09bb6029db9d3f0db7：身份摘要的域串随改名变了，0.0.29 绑定过身份的库把原主人判成别的身份

## 问题与影响

身份摘要是 `SHA-256(JSON.stringify([域串, 1, scope, subject]))`。npm 上 0.0.29（`@aiao/rxdb`、`@aiao/rxdb-plugin-sync`）的域串是 `'rxdb-identity'`，
0.0.30 起是 `'rx-identity'`，编码版本仍是 1。摘要落在库里的身份绑定，也进按身份算的库名。

触发条件：在 0.0.29 上用过身份功能，再升级到 0.0.30 或 0.0.31。三种后果：

1. 声明了 `AiaoRxOptions.identity` 的库：原主人打开得到 `AiaoRxIdentityMismatchError`。恢复 0.0.29 的归档同样被拒。
2. 没声明身份、但同步插件写过绑定的库：打开正常，同步时得到 `IdentityMismatchError`，之后不再同步。
3. 按身份算的库名变了：应用打开新的空库，旧库里没推送的变更看起来像丢了。

影响版本：0.0.30、0.0.31。0.0.28 及更早没有身份绑定；从 0.0.30 起才开始用的不受影响。

定 P1：升级后在常见条件下行为错误，受影响的用户打不开自己的库或停止同步。不定 P0，是因为业务数据没有被改写或删除，换上认得旧摘要的版本即可恢复。

## 证据与根因

快照 `05cabef0c4894c6571679909689de996e350aad7`：

- `packages/rx/src/system/identity-binding.ts:120` 与 `packages/rx-plugin-sync/src/scoped-sync.ts:311` 各有一份 `JSON.stringify(['rx-identity', …])`。
- 0.0.29 的发布产物里，核心与同步插件的同一处是 `'rxdb-identity'`。对同一个身份 `{ scope: 'https://legacy-upgrade.example', subject: 'anon' }`，
  0.0.29 的产物算出 `8f011970b3fc…`，现在的代码算出 `bd034c8e6683…`。
- 适配器的旧系统名升级只换迁移表的行名前缀，行名里的摘要原样保留，所以升级后的绑定行仍是旧摘要。
- 用例测不出：`packages/rx-adapter-pglite/src/__tests__/legacy-system-names-upgrade.spec.ts:247` 的旧库由现在的代码建库，
  再由夹具 `legacy-pglite-fixture.ts:75` 换回旧前缀，摘要始终是新算法的值。

根因：改名时把参与取摘要的常量当成了普通的品牌名。这两个域串也没有登记进落盘标识账本，门禁拦不住。

## 修复方向

不能把字符串改回去：0.0.30、0.0.31 已经写下了新摘要的库。两种摘要都要认作本人，新写入只用现行摘要，旧摘要只用来认已经绑定的旧行。
库名函数是纯函数，不能探测旧库，另给一个返回旧库名的函数，由应用决定打开哪一个，平台不自动搬库。

一起核对：同步插件的绑定行、恢复归档时的身份核对、`SupabaseSession.databaseName()` 与 `scopedDatabaseName()`、Angular / React / Vue 绑定包。

## 处理记录

### EV-01a2a756edee77d8a0477ec6ede110ce：发现

- 时间：2026-12-24T09:07:00+01:00（约；红测试首次运行的时间）
- 操作：review/independent
- 执行者：ai；anthropic/claude-opus-5-6；会话 unknown
- 输入快照：`05cabef0c4894c6571679909689de996e350aad7`
- 输出快照：同输入（只加了用例）
- 状态：未登记 → Open
- 结论：成立。用写死的 0.0.29 真实摘要造旧库，原主人被判成别的身份，同步插件同样拒绝原会话。
- 验证：新用例跑在基线实现上，
  - `pnpm nx test rx`（两份 identity-binding 用例与 backup-target）：9 条失败、29 条通过，其中 8 条是原主人被 `AiaoRxIdentityMismatchError` 或 `incompatible_archive` 拒绝；
    另有 1 条是夹具的事务回滚把模拟的对端写入也撤销了，属于用例自身的错，已改夹具。纯函数那份用例因导入的函数还不存在，整份没有跑起来；
  - `pnpm nx run rx-plugin-sync:test`（scoped-sync）：3 条失败、20 条通过；
  - memdb 旧库升级套件：6 条失败、9 条通过；
  - PGlite 旧库升级：7 条失败，其中 3 条是身份不匹配；另外 4 条（含 3 条原有用例）是 30 秒超时，当时机器负载很高，不作为证据。
- 剩余事项：修复。

### EV-01a2a756ef967b83851e391d69c941d3：修复

- 时间：2026-12-24T10:17:02+01:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-6；会话 unknown
- 输入快照：`05cabef0c4894c6571679909689de996e350aad7`
- 输出快照：代码 `2ad69b2d9b3ef51431b04e8963da3c59522e49e5`，文档 `8cbc07110f58d02cd5ab824863eefbae51444f82`
- 状态：Open → Fixed
- 结论：两种摘要都认作本人；别人的行照样拒绝，库里同时有本人与别人的行也拒绝。
- 改动：
  - 核心：`getAiaoRxIdentityKeys()` 同时算两种键；`assertIdentityBinding()` 只在库里恰好是现行键时返回 `true`；
    `#writeIdentityBinding()` 在一个事务里读、核对、先建现行行再删旧行。迁移行的 `name` 是只读属性，不能原地改；先建还能让并发的另一方撞上唯一索引，重读后收敛；
  - 恢复归档与 `AiaoRx.bindIdentity()` 用同一个判定，一并生效；
  - 同步插件：绑定行记着旧指纹时，在同一个事务里先收敛核心绑定、再改写指纹；
  - 公开面：新增 `getLegacyAiaoRxIdentityDatabaseName()`，API 基线与命名登记同步补上；三端绑定包不转出这类函数，没有要补的；
  - 门禁：`'rx-identity'`、`'rxdb-identity'` 以 frozen 登记进 `requirements/persisted-identifiers.json`；
  - 夹具：旧库的摘要改为写死的 0.0.29 真实值，遇到没登记的摘要直接抛错；核心与同步插件各有一组黄金值断言；
  - 文档：`website/docs/migration/persisted-identifiers.md`（中英）写明谁受影响、怎样找到并打开旧库、不处理会怎样；`website/docs/collaboration/sync.md` 加指引。
- 验证：
  - `rx` 五份相关用例 120 条通过；`rx-plugin-sync` 三份相关用例 49 条通过；
  - 旧库升级套件：memdb、wa-sqlite、sqlite-wasm、sqlite、sqliteai 各 15 条通过，electron 14 条通过、1 条跳过；其中包括同一身份两个实例同时首次打开；
  - PGlite `legacy-system-names-upgrade.spec.ts`：整份 15 条通过一次；之后删掉其中一条末尾的重复步骤，四条身份用例再跑通过。期间多次出现 30 秒超时，
    每次超时的用例不同，也包括没有改动的原有用例；8 核机器当时负载 40 到 70，同一轮对照里新用例比原有用例快；
  - 门禁能拦住改名：临时把核心的域串改掉，`persisted-identifiers.mjs --check` 报缺失，还原后通过；
  - 临时用例（未提交）：wa-sqlite 上对没升级过的 0.0.29 旧库调用 `inspectStorage()` 得到 `populated`，不存在的库得到 `missing`，探测前后库内容不变；
  - `api-surface`、`legacy-names`、`requirements-consistency` 通过；`rx`、`rx-plugin-sync`、`rx-adapter-sqlite-core`、`rx-adapter-pglite` 的 lint 与 typecheck 通过。
- 剩余事项：各包整包测试与 e2e 留给 CI；PGlite 恢复 0.0.29 归档时的身份核对只由核心单测覆盖；没有用 0.0.29 的真实客户端建库再升级的端到端用例。
