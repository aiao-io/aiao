---
id: RV-01a2708816dd7fd0888a775fbe7e397c
title: '孤立的媒体输入对象没有自动清理，过期引用不会回收 R2 对象'
project: 'aiao-media-api'
status: Fixed
severity: 'P2'
anchors:
  [
    'aiao-media/apps/api/src/media-input-api.ts#uploadMediaInput',
    'aiao-media/apps/api/src/media-input-api.ts#readMediaInput',
    'aiao-media/apps/api/src/relay-task.ts#cleanupInput',
    'aiao-media/apps/api/wrangler.json'
  ]
affected_projects: []
related_findings: []
found_on_branch: 'refs/heads/codex/review-main-2d-20261213'
found_view: commit
found_snapshot: 'f291a9f5978706ad18a54c3488e35c8df93b8057'
found_range: branch
found_base: '04f53175653a98918b585e2093b3fa13c2744880'
created: 2026-12-14
updated: 2026-12-14
pr: https://github.com/aiao-io/rxdb/pull/275
---

# RV-01a2708816dd7fd0888a775fbe7e397c：孤立的媒体输入对象没有自动清理，过期引用不会回收 R2 对象

## 问题与影响

已认证用户向 `POST /api/media/inputs` 上传合法 WAV 后，如果没有创建 relay 任务，或在创建任务前浏览器关闭、网络中断，输入对象仍会写入 `MEDIA_INPUTS` R2，但不会有任务行携带 `input_id` 触发后续删除。引用的 `expiresAt` 只阻止过期对象被读取，不会删除对象；当前部署配置也没有为 `MEDIA_INPUTS` 配置生命周期规则。

因此用户可以反复上传最多约 16 MiB 的音频并放弃后续流程，使临时对象长期留在 R2，形成持续存储成本和资源泄漏。定为 P2：需要特定的中断/放弃路径，未造成用户数据丢失或未授权访问，但清理契约对短期输入不完整。

## 证据与根因

代码快照 `f291a9f5978706ad18a54c3488e35c8df93b8057`：

- `aiao-media/apps/api/src/media-input-api.ts:109-127` 的 `uploadMediaInput()` 生成 10 分钟 `expiresAt` 并把字节写入 `inputs/${id}`；响应只返回引用，没有创建任务或登记独立清理记录。
- `aiao-media/apps/api/src/media-input-api.ts:143-162` 的 `readMediaInput()` 只检查引用时间、对象存在、所有权和内容摘要；过期时直接拒绝读取，没有删除对象。
- `aiao-media/apps/api/src/media-input-api.ts:98-106` 的 `removeStoredMediaInput()` 是唯一的对象删除辅助函数，依赖调用方提供输入 ID 和所有者。
- `aiao-media/apps/api/src/relay-task.ts:253-256` 的 `cleanupInput()` 只有在已有 relay 任务行存在、且其中有 `input_id` 时才调用删除辅助函数；上传后未建任务的对象不经过这条路径。
- `aiao-media/apps/api/wrangler.json:45-53,78-86,115-123` 只声明 `MEDIA_INPUTS` 绑定，没有生命周期规则。`aiao-media/deploy/cloudflare/local-first-pages.md:83-88` 只为 `aiao-media-relay-results` 给出 1 天生命周期命令，没有为 `aiao-media-relay-inputs` 给出等价规则。

触发路径：

1. 已认证用户调用 `POST /api/media/inputs` 并上传合法 WAV。
2. `uploadMediaInput()` 成功写入 `MEDIA_INPUTS`，随后客户端不创建 relay 任务，或请求在上传成功后中断。
3. 没有 `relay_task.input_id`，因此 `RelayTask.cleanupInput()` 永远不会处理这个对象。
4. 十分钟后引用失效，但 R2 对象仍可物理存在；后续请求只会收到“输入已过期”。

现有测试覆盖了引用过期时拒绝读取，但没有覆盖“过期对象物理删除”或“上传成功后不创建任务”的路径。

## 修复方向

为 `MEDIA_INPUTS` 增加与 10 分钟引用契约匹配的 R2 生命周期规则，并保留任务成功、失败、放弃路径的显式删除作为加速清理；同时补充上传后未创建任务、引用过期后的对象回收测试。发布文档、`wrangler` 的本地/生产配置和三端调用契约需要一起核对，避免只修一套环境。

## 处理记录

### EV-01a27088170375d5a29ea423fc4713b4：发现

- 时间：2026-12-14T01:52:01+0800
- 操作：review/incremental
- 执行者：ai；unknown/unknown；会话 unknown
- 输入快照：`f291a9f5978706ad18a54c3488e35c8df93b8057`
- 输出快照：同输入
- 状态：未登记 → Open
- 结论：成立。上传后的临时输入只在 relay 任务清理路径中删除；上传后未建任务的孤立对象没有清理入口，过期引用不会导致 R2 删除，且 `MEDIA_INPUTS` 没有生命周期规则。
- 验证：静态复核 `media-input-api.ts`、`relay-task.ts`、`wrangler.json` 和 Cloudflare 发布文档；`pnpm nx run aiao-media-api:test --output-style=static`、`pnpm nx run aiao-media-api:typecheck --output-style=static`、`pnpm nx run aiao-media-api:relay-test --output-style=static` 均通过（relay-test 37/37）。未运行真实 Cloudflare R2 生命周期回收测试。
- 剩余事项：补充孤立输入的自动回收策略和回归测试，并在真实 R2 环境核对生命周期规则是否生效。

### EV-01a272df7a3974e7b1f5373d924b4e15：修复

- 时间：2026-12-14T12:49:39+0800
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 0026b0e4-e17d-47eb-ab8a-81f8728aac4a（Claude Code）
- 输入快照：`82970631104b58f85a5e0293dd891b1be3c4c6b7`（提交视图；本问题涉及的源码与文档与 `f291a9f5` 相同）
- 输出快照：工作区树 `10769069cf44752dd6d37effca9f21b9283ade4c`（`ai-review snapshot --worktree`，基于 `82970631`，未提交）
- 状态：Open → Fixed
- 结论：成立，而且缺得比原记录多一步：发布文档只为 `aiao-media-relay-results` 写了建 bucket 与 1 天生命周期命令，`wrangler.json` 三处环境都绑定的 `aiao-media-relay-inputs`（`MEDIA_INPUTS`）连建 bucket 的步骤都没有。上传后没建任务的临时 WAV 只能靠 bucket 规则回收。
- 改动：
  - `aiao-media/deploy/cloudflare/local-first-pages.md`「正式发布」补上建 `aiao-media-relay-inputs` 与 `relay-inputs-1d --expire-days 1`，写明这条规则回收哪些对象、已有 bucket 的部署只需补 `lifecycle add`。R2 生命周期最短以天计，1 天覆盖 10 分钟引用与任务执行窗口。
  - `aiao-media/deploy/supabase/platform-services.md` 的 Cloudflare 条目同步写上 `MEDIA_INPUTS` 与它的 1 天规则。
  - 不在 Worker 里另加定时清理：过期回收交给 R2 生命周期，与现有 `RELAY_RESULTS` 同一做法；任务成功、失败、放弃时的显式删除不变。
  - 新增 `aiao-media/apps/api/scripts/r2-lifecycle-docs.test.mjs`（随 `script-test` 运行）：读 `wrangler.json` 顶层与各环境绑定的全部 R2 bucket，逐个断言发布文档里有建 bucket 与 `--expire-days 1` 的生命周期命令，以后新增 bucket 漏写规则会直接失败。
- 验证：新用例修复前失败（`aiao-media-relay-inputs 缺少创建命令`），修复后通过。`aiao-media-api` 的 `script-test` 77/77、`relay-coverage` 77/77、`relay-test` 40/40、`platform-relay-test` 16/16、`node-test` 7/7、`credits-test` 4/4、`test`（node 36 通过、1 跳过，vitest 17 通过、3 跳过）、`lint`、`typecheck` 通过。
- 剩余事项：线上 bucket 要账号所有者执行文档里的 `wrangler r2 bucket lifecycle add aiao-media-relay-inputs relay-inputs-1d --expire-days 1` 才生效。本次没有连 Cloudflare 核对或修改线上 bucket，真实 R2 回收未验证。
