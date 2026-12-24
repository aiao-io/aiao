---
id: RV-01a2a71c54e7743db7e0cbe2a3e03c6f
title: 'QueryCache 离线重放拿远端行的服务端写入时刻当编辑时刻，更晚的离线编辑会输给更早编辑、更晚推送的一方'
project: 'rx-plugin-sync'
status: Open
severity: 'P2'
anchors:
  [
    'packages/rx-plugin-sync/src/query-cache-outbox.ts#synthesizeRemoteChange',
    'packages/rx-plugin-sync/src/query-cache-outbox.ts#decide'
  ]
affected_projects: ['rx', 'rx-plugin-querycache', 'rx-adapter-http']
related_findings: ['RV-01a1c69f40f3733580461be6cd60d9af']
found_on_branch: 'refs/heads/fix/ancestor-pull-snapshot'
found_view: commit
found_snapshot: '05cabef0c4894c6571679909689de996e350aad7'
found_range: project
found_base: null
created: 2026-12-24
updated: 2026-12-24
pr: null
---

# RV-01a2a71c54e7743db7e0cbe2a3e03c6f：QueryCache 离线重放拿远端行的服务端写入时刻当编辑时刻，更晚的离线编辑会输给更早编辑、更晚推送的一方

## 问题与影响

离线写重放时，默认的 LWW 拿本机变更的编辑时刻（`createdAt`，客户端时钟）和远端行的 `updatedAt` 比。后者是服务端收下这次写的时刻，不是对方编辑的时刻。

场景一，两台设备：

1. A 在 10:00 离线编辑一行；
2. B 在 10:10 离线编辑同一行；
3. A 在 10:30 联网重放，服务端把 `updatedAt` 记成 10:30；
4. B 在 10:40 重放：10:30 晚于 10:10，判远端胜。B 的编辑不发送，本机缓存换成 A 的那一版。

编辑更晚的 B 被丢弃。两边重放的先后换过来，B 就能保留，所以结果取决于谁先联网，不取决于谁后编辑。

场景二，一台设备、时钟偏慢：设备慢 5 分钟，在线写在服务端记成 10:05；两分钟后离线编辑，本机记成 10:02。重放时这次编辑输给自己上一次写。

方向是单向的：服务端收下的时刻不早于编辑时刻，所以时钟准确时只会让本机错输，不会错赢。本机时钟偏快时本机占优，那是 LWW 本身的限制。

影响范围：

- 用 `SyncType.QueryCache`、远端实现了 `create` / `update` / `delete` 的实体。HTTP 适配器配置了 `onCreate` / `onUpdate` / `onDelete` 就属于这一类，协议文档要求服务端自己定 `updatedAt`；
- 自己实现远端、后端用参考 SQL 的 `rx_enable_sync_for_table`（它装 `rx_update_timestamp_trigger`）的，同样受影响；
- 仓库里的 Supabase 适配器没有这三个写动词，QueryCache 的写在排队之前就抛错，走不到这里；
- `Full` / `Filter` 不受影响：日志把编辑时刻存在 `createdAt`、推送时刻存在 `updatedAt`（RV-01a1c69f40f3733580461be6cd60d9af）；
- `v0.0.30` 与 `v0.0.31` 都有这段代码，更早的版本没有核对。

定 P2，不定 P1：要两台设备离线改同一行、且先编辑的一方在对方编辑之后才推送，或设备时钟偏慢；被丢弃的编辑会经 `SyncState` 报成远端胜出的冲突，不是静默丢失。

## 证据与根因

快照 `05cabef0c4894c6571679909689de996e350aad7`：

- `packages/rx-plugin-sync/src/query-cache-outbox.ts:795`：`synthesizeRemoteChange` 把远端 `updatedAt` 填进合成变更的 `createdAt`；`:770` 交给解决器，本地一侧是 `entry.lastChange`；`:780` 判远端胜就丢弃本机编辑并恢复远端那一版。
- `packages/rx/src/sync-contract/LWWConflictResolver.ts:45`：比较两侧的 `createdAt`，它的说明写的是编辑时刻。
- `docker/sql/02-rx-sync-functions.sql:17`：`NEW."updatedAt" = pg_catalog.now()`，由 `rx_enable_sync_for_table` 装成 BEFORE UPDATE 触发器。
- `website/docs/adapters/http-protocol.md:202`：要求服务端重新定 `updatedAt`；`apps/dev-rx-http-server/src/recipes-repository.ts:295`：参考服务端忽略请求体里的 `updatedAt`。
- `packages/rx-plugin-querycache/src/query-cache-primary.ts:329`：远端没有对应写动词时，在线与离线都先抛错，不排队。

根因是 `updatedAt` 在这里有两个用途：新鲜度比较要的是服务端写入时刻，LWW 要的是编辑时刻。远端元数据只有 `{ id, updatedAt }`，给不出后者。

复现：在 `query-cache-outbox.spec.ts` 的假件上，让两个客户端共用一条远端行，`update` 时把 `updatedAt` 改成服务端当时的时刻，再依次重放。场景一与场景二都失败，场景一换过重放先后的对照用例通过。

## 修复方向

还没有选定，需要维护者决定：

1. 远端多给一个编辑时刻。`QueryCacheEntityMetadata` 加一个可选字段，写请求也带上它，服务端原样存。能修好两个场景里对方编辑时刻的部分，与 `Full` / `Filter` 口径一致。
   代价：远端表要加列，HTTP 协议与适配器契约要改；没升级的服务端仍是现在的行为，新旧客户端混用时旧客户端不写这一列。时钟偏慢的问题不变。
2. 先比版本再比时刻。本机第一条待推变更的 `inversePatch` 里有编辑前的 `updatedAt`（触发器只跳过 `id`，更新会改写 `updatedAt`；这是读代码得出的，没有实测），它就是编辑所基于的远端版本。
   远端 `updatedAt` 与它相同，说明没有别人写过，直接保留本机，不进 LWW。能修好场景二，不改协议。
   代价：场景一是真冲突，仍要编辑时刻，单靠它修不好；两端时间精度要先归一；一批只重放了一部分时，基准版本已经变了，要另外处理。
3. 服务端保留客户端传来的 `updatedAt`。不建议：晚推送的写会带着旧时刻，别的客户端按 `updatedAt` 判新鲜度时认为自己的缓存没过期，从此读不到这次写。
4. 不改行为，只在 `website/docs/collaboration/sync.md` 的 QueryCache 一节和 HTTP 协议文档写明：重放时先联网的一方可能胜过编辑更晚的一方。代价最小，丢编辑的情况还在。

可以先做 2 再做 1：2 不动协议就能去掉没有真冲突却判负的情况，1 解决真冲突的先后。

## 处理记录

### EV-01a2a724b5e376e298e05e1004388661：发现

- 时间：2026-12-24T09:08:39+01:00
- 操作：review/independent
- 执行者：ai；anthropic/claude-opus-5-6；会话 164da6cb-0797-4d29-b39d-a092c0186efc（子智能体 a18c328ee0546f7a8）
- 输入快照：`05cabef0c4894c6571679909689de996e350aad7`
- 输出快照：同输入（`query-cache-outbox.ts` 没有改动）
- 状态：未登记 → Open
- 结论：成立。编辑更晚的一方会错输；时钟准确时没有错赢的路径。
- 验证：临时文件 `tmp-lww.spec.ts`（没有提交），`pnpm nx test rx-plugin-sync -- src/__tests__/tmp-lww.spec.ts --maxWorkers=2 --coverage.enabled=false`：2 条失败、1 条通过。
  场景一远端最终是 A 的 `servings: 4`，B 的重放 `discarded: 1`、`conflicts: ["r1"]`；场景二同样 `discarded: 1`；对照用例通过。
  没有在真实 HTTP 服务端或 Supabase 上跑。
- 剩余事项：选定修法，再补回归并修复。
