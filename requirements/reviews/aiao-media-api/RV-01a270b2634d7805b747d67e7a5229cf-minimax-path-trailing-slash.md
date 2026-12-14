---
id: RV-01a270b2634d7805b747d67e7a5229cf
title: 'MiniMax 原生接口路径允许尾斜杠但 native 协议判断会失效'
project: 'aiao-media-api'
status: Fixed
severity: 'P2'
anchors:
  [
    'aiao-media/apps/api/src/media-provider.ts#nativeMiniMaxSpeech',
    'aiao-media/apps/api/src/media-provider.ts#nativeMiniMaxAsr',
    'aiao-media/apps/api/src/media-capabilities.ts#pathValue',
    'aiao-media/apps/admin/src/app/admin-capability-editor.ts#submit'
  ]
affected_projects: ['aiao-media-admin', 'aiao-media']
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

# RV-01a270b2634d7805b747d67e7a5229cf：MiniMax 原生接口路径允许尾斜杠但 native 协议判断会失效

## 问题与影响

管理员配置 MiniMax 的合法接口路径 `/t2a_v2/` 或 `/speech_to_text/` 后，配置校验会接受该值，但服务端把 `baseUrl + path` 拼成完整 URL 后，native 协议判断要求 URL 精确以 `/t2a_v2` 或 `/speech_to_text` 结尾。尾斜杠使判断返回 false，任务会错误地走 OpenAI 兼容协议。

因此尾斜杠配置下，MiniMax TTS 不会生成官方 `text`、`voice_setting`、`audio_setting` 请求体，MiniMax ASR 不会生成官方 multipart 请求和 `language` 请求头；上游会拒绝请求或返回无法按当前路径解析的结果。定为 P2：需要管理员录入一个被当前校验接受的边界形式，影响对应能力的全部任务，但不扩大到其他供应商或其他路径。

## 证据与根因

代码快照 `f291a9f5978706ad18a54c3488e35c8df93b8057`：

- `aiao-media/apps/api/src/media-capabilities.ts:34` 的 `pathValue` 允许路径包含尾部 `/`；`aiao-media/apps/admin/src/app/admin-capability-editor.ts:223` 使用同样的正则，提交 `/t2a_v2/` 与 `/speech_to_text/` 不会被拦截。
- `aiao-media/apps/api/src/media-provider.ts:165-170` 使用 `url.endsWith('/t2a_v2')` 和 `url.endsWith('/speech_to_text')`，没有在比较前去掉尾斜杠或规范化路径。
- `aiao-media/apps/api/src/media-provider.ts:172-186`、`211-219` 依据上述判断选择 MiniMax 专用 TTS JSON 或 ASR multipart；判断失败后分别落入 OpenAI 兼容 body 与 `_format: 'media-input'` 的普通分支。
- 现有 `aiao-media/apps/api/scripts/relay-task.test.mjs:256-279` 只覆盖无尾斜杠的 `/speech_to_text`，`aiao-media/apps/api/scripts/relay-task.test.mjs:169-203` 只覆盖无尾斜杠的 `/t2a_v2`，没有覆盖已被配置校验接受的尾斜杠形式。

触发路径：

1. 管理员在媒体能力编辑器中保存 MiniMax TTS 的 `path=/t2a_v2/`，或 ASR 的 `path=/speech_to_text/`。
2. 后端配置解析接受路径并拼接 URL，例如 `https://api.minimax.cn/v1/t2a_v2/`。
3. `nativeMiniMaxSpeech()` / `nativeMiniMaxAsr()` 返回 false。
4. Relay 任务向 MiniMax 发送错误协议，任务失败或结果归一化失败。

## 修复方向

在服务端统一规范化配置路径或在 native 判断处比较去除尾斜杠后的 pathname；管理端、服务端校验和三端配置同步使用同一规范。补充 TTS、ASR 尾斜杠路径的回归测试，断言请求体、multipart 字段、语言请求头和结果解析仍走 MiniMax 原生协议。

## 处理记录

### EV-01a270b28a907fb181e47637486548e1：发现

- 时间：2026-12-14T02:10:00+0800
- 操作：review/incremental
- 执行者：ai；unknown/unknown；会话 unknown
- 输入快照：`f291a9f5978706ad18a54c3488e35c8df93b8057`
- 输出快照：同输入
- 状态：未登记 → Open
- 结论：成立。配置层接受尾斜杠路径，而 native 协议选择层用不含尾斜杠的精确后缀判断；同一条合法配置会选择错误的上游协议。影响由 TTS/ASR 的请求构造直接可见。
- 验证：静态复核 `media-capabilities.ts`、`admin-capability-editor.ts`、`media-provider.ts` 与 MiniMax relay 测试；`pnpm nx run aiao-media-api:test --output-style=static`、`pnpm nx run aiao-media-api:typecheck --output-style=static`、`pnpm nx run aiao-media-api:relay-test --output-style=static` 均通过，但现有测试没有尾斜杠用例。
- 剩余事项：补充尾斜杠配置的 TTS/ASR 回归测试，并在修复后核对管理端保存、平台配置同步与 Worker 实际请求。

### EV-01a272df7a687d2e9c2f31b077af7e9e：修复

- 时间：2026-12-14T12:49:39+0800
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 0026b0e4-e17d-47eb-ab8a-81f8728aac4a（Claude Code）
- 输入快照：`82970631104b58f85a5e0293dd891b1be3c4c6b7`（提交视图；本问题涉及的源码与文档与 `f291a9f5` 相同）
- 输出快照：工作区树 `10769069cf44752dd6d37effca9f21b9283ade4c`（`ai-review snapshot --worktree`，基于 `82970631`，未提交）
- 状态：Open → Fixed
- 结论：成立，且影响多一项：ASR 路径带末尾斜杠时，服务端 `validateSelection()` 与管理端保存前的「MiniMax 转写最长 500 秒」检查同样按 `endsWith('/speech_to_text')` 判断，会失效，超过 500 秒的输入会被接单并发给上游。
- 改动：
  - 服务端 `aiao-media/apps/api/src/media-capabilities.ts` 解析能力目录时去掉接口路径末尾的 `/`（`canonicalPath()`，与 `base()` 去掉供应商地址末尾 `/` 同一口径）。之后拼出的请求地址、原生协议判断（`nativeMiniMaxSpeech()`、`nativeMiniMaxAsr()`）与 500 秒检查都用规范路径；已保存的带斜杠配置无需迁移，下次解析即生效。
  - 管理端 `aiao-media/apps/admin/src/app/admin-capability-editor.ts` 保存连接时同样去掉末尾 `/` 再写 `path`，500 秒检查也用规范路径。
  - 选规范化而不是只放宽原生判断：MiniMax 的接口不带末尾斜杠，只放宽判断会按原生协议把请求发到 `/t2a_v2/`。
- 验证：`aiao-media/apps/api/scripts/relay-task.test.mjs` 新增 TTS、ASR 带末尾斜杠各一个用例，500 秒检查改成两种路径各跑一遍；修复前 3 个失败（请求发到带斜杠的地址、超长 WAV 被接单），修复后通过，`relay-test` 40/40。`aiao-media/apps/admin/src/app/admin-platform-config.spec.ts` 新增用例：路径填 `/speech_to_text/`、时长上限 600000 时被拦，改回 500000 后保存的 `path` 是 `/speech_to_text`；修复前失败（照常保存），修复后 `aiao-media-admin:test` 18 个文件、222 个用例通过。`aiao-media-api`、`aiao-media-admin` 的 `lint`、`typecheck` 通过。
- 剩余事项：没有用真实 MiniMax 账号核对；Worker 实际请求只在单测与本地 relay 替身里验证。
