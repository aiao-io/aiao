---
id: epic-007-public-api-gates
status: In Progress
startDate: 2026-08-24
targetDate: TBD
owner: jimmy
---

# 公开 API 门禁

## 愿景

让 [versioning-policy.md](../versioning-policy.md) 第 2 节定义的「公开 API」**全部**处在自动化门禁之下：
凡是被策略文档承诺为公开的入口，破坏性变更都必须在 CI 上被拦住，而不是靠 PR 作者记得声明。
公开 API 的对外表达同样有真相源与门禁。
承诺与门禁之间的每一处差额，要么补齐门禁，要么改小承诺——不允许长期停在「文档说受保护，实际没扫」。

## 为什么单列一个 Epic

epic-001～006 都以**产品能力**分组（核心引擎、同步、UI、平台扩展、类型系统、工作树）。
门禁不是产品能力，它是这些能力的发布约束，因此挂进任何一个都会让那个 Epic 的愿景失真——
[epic-004](epic-004-future-features.md) 的愿景是「全文搜索、桌面原生文件存储等中长期能力」，
把「扫描器覆盖子路径」塞进去只会让读者以为它是一项用户可见功能。

同时这类工作有稳定的复现模式：**某道门禁的覆盖面小于它被引用时暗示的范围**。
一次评审即一次性暴露了三处（见下方目标），说明它需要一个能持续接收此类缺口的归属，
而不是每次现补一个「杂项」故事。

## 目标

- [x] `api-surface.mjs` 覆盖 `exports` 子路径入口的导出表面（[US-601](../stories/tooling/US-601-subpath-api-surface-baseline.md)）——
      全部公开包的全部入口都进基线（`requirements/api-baseline/`，`node scripts/audit/api-surface.mjs` 复验）；
      `rx-test` 非产品 API 整包不扫；无导出表面的资产入口（小程序 Worker 脚本与 model 绑定包的 CSS）
      由 `ASSET_SUBPATHS` 白名单显式跳过
- [x] 迁移发布门禁的四个 git 钩子（`bridgeTagExists` / `bridgeTagIsInHistory` / `bridgeTagSupportsProtocol` /
      `bridgeTagVersionConstants`）进入 PR CI，而不只在打 tag 时跑——已挂进 `ci-template.yml` 的 `setup` job（不带 `--release-tag`，
      配 `fetch-tags: true` 与按 `GITHUB_REF_TYPE` 解析 tag），未单开故事，落点见
      [release-plan 的执行顺序第 0 步](../release-plan.md#执行顺序)
- [x] 手工发布路径的前置校验：[US-603](../stories/tooling/US-603-manual-release-preflight.md) 将校验结果与待发布提交和产物绑定，
      背景见 [release-plan「开项：版本漂移」](../release-plan.md#开项版本漂移)
- [x] 发布产物的语义事实源进漂移门禁：公开包的用途与关系有单一事实源，README / 站点 / 包元数据与它不一致即红
      （[US-602](../stories/tooling/US-602-ai-comprehensible-artifacts.md) 阶段 A1；A2 / B / C 已随其后全部关闭，故事 Done 2026-10-15）
- [ ] 发版前所有使用方升级到候选版并测试通过：[US-606](../stories/tooling/US-606-downstream-verified-before-release.md)。US-603 的前置检查只看本仓库，看不到 aiao-io 里的其他使用方
- [ ] 发布任务只拿得到经过全量校验的产物，凭据不经过人手：[US-607](../stories/tooling/US-607-publish-from-github-actions.md)。手工发布时，校验、构建与发布权限都在同一台电脑上

新缺口进入本 Epic 的判据只有一条：**它是一道门禁的覆盖面问题**。
「某个功能还没做」不属于本 Epic，哪怕它会顺带改到门禁配置。

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-601 子路径入口纳入 API 表面基线](../stories/tooling/US-601-subpath-api-surface-baseline.md) (Medium)
- [US-602 发布产物面向 AI 的可理解性](../stories/tooling/US-602-ai-comprehensible-artifacts.md) (Medium)
- [US-603 手工发布入口的提交与校验结果一致性](../stories/tooling/US-603-manual-release-preflight.md) (Medium)
- [US-604 站点全文按包分片](../stories/tooling/US-604-llms-api-shards.md) (Medium)
- [US-606 发版前所有使用方升级到候选版并测试通过](../stories/tooling/US-606-downstream-verified-before-release.md) (High)
- [US-607 用 GitHub Actions 发布 npm 包](../stories/tooling/US-607-publish-from-github-actions.md) (High)

## 非目标

- 替代类型契约测试与 `public-contract` 消费者：本 Epic 只管「导出表面被增删改」这一层信号，
  不做完整签名快照（口径见 [api-surface.mjs](../../scripts/audit/api-surface.mjs) 的设计取舍）
- 覆盖率阈值的调整：`coverage-check.mjs` 的 80% / 90% 硬门槛已生效，改阈值是策略决策不是覆盖面缺口
- `apps/` / `modules/` / `examples/` 等非发布项目的 API 稳定性——它们不对外发布，没有公开 API 承诺
- 把门禁从「拦 CI」升级为「自动改代码」：门禁只负责拦截与指明，修复始终是作者的动作
