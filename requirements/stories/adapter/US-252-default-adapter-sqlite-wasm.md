---
id: US-252
title: 默认推荐的浏览器适配器从 wa-sqlite 换成 sqlite-wasm
status: Backlog
priority: Medium
epic: epic-004-future-features
created: 2026-12-31
updated: 2026-12-31
tags: [adapter, sqlite-wasm, wa-sqlite, docs, onboarding]
---

# 用户故事：默认推荐 sqlite-wasm

## 作为/我想要/以便

**作为** 第一次用 AiaoRX 的开发者
**我想要** 照着快速开始装上的适配器，以后要加全文搜索、换存储方式时不用再换
**以便** 不会在应用写了一半时才发现默认选项不支持全文搜索，还得换适配器、处理旧库

## 今天的症状

[适配器选择](../../../website/docs/adapters/README.md)写的是「默认 wa-sqlite → 全文搜索换 sqlite-wasm」，快速开始、安装页、两份 README 与随包的 Skill 都装 wa-sqlite。[wa-sqlite 没有 FTS5](../../../website/docs/adapters/sqlite-wasm.md#与-wa-sqlite-对比)，[搜索插件](../../../packages/rx-plugin-search/src/backend/backend-registry.ts)不放行它。照默认路径走的应用，加搜索就要换适配器。

两者共用 [`@aiao/rx-adapter-sqlite-core`](../../../packages/rx-adapter-sqlite-core/package.json)，都能在主线程上用 IndexedDB；sqlite-wasm 另有 FTS5 与更多存储方式。

## 范围边界

### In Scope

- 先量两者的体积与打开时间，结果写进文档；结果不支持更换时停下，交 owner 定
- 文档、README、随包 Skill 与包组合登记的默认项换成 sqlite-wasm
- 说明 wa-sqlite 与官方 SQLite（`@aiao/rx-adapter-sqlite`）各自适合什么场景
- 说明已有的 wa-sqlite 应用要不要换、换了旧库怎么办

### Out of Scope

- 弃用或移除任何适配器：`@aiao/rx-adapter-sqlite` 保留（owner 2026-12-31 定），wa-sqlite 与 sqliteai 也不动
- 改适配器的代码、存储格式或默认的 VFS
- 替应用搬旧库的工具

## 验收标准

| #   | 前置条件                                                                           | 操作                                                           | 预期结果                                                                                   | 状态 |
| --- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---- |
| 1   | 同一个最小 Todo 应用，分别用两个适配器，IndexedDB                                  | 量首屏下载体积（JS 与 WASM，压缩后）、首次打开与再次打开的时间 | 数字与测量方法写进适配器文档；sqlite-wasm 明显更差时不更换，把数字交给 owner               | ⬜   |
| 2   | 干净的 Vite 项目                                                                   | 照快速开始与安装页逐步操作                                     | 装的是 sqlite-wasm，建库、读写、刷新后数据还在；不需要跨源隔离响应头                       | ⬜   |
| 3   | 文档站的适配器选择、兼容矩阵、快速开始、安装页，根 README 与核心包 README 的中英文 | 阅读并跑示例代码检查                                           | 默认项一致写 sqlite-wasm；「全文搜索换 sqlite-wasm」这一步没有了；示例代码检查通过         | ⬜   |
| 4   | 包组合登记                                                                         | 重新生成随包 Skill，按 npm 与 pnpm 各装一遍登记的组合          | 本地槽位是 sqlite-wasm 的组合都装得上、跑得起来；漂移门禁通过                              | ⬜   |
| 5   | 默认路径装好的应用                                                                 | 加上搜索插件                                                   | 不换适配器就能建索引、搜到中文                                                             | ⬜   |
| 6   | 用 wa-sqlite 与 IndexedDB 建过库的应用                                             | 换成 sqlite-wasm 打开同名的库                                  | 能不能直接接着用，由用例给出结论并写进文档；不能接着用时，打开要报错或当新库，不得损坏旧库 | ⬜   |
| 7   | 三个 SQLite 浏览器适配器的文档页                                                   | 阅读                                                           | 各写明适合的场景与不适合的场景；没有「弃用」字样，已在用的不要求更换                       | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 随包 Skill 与站点的组合表由 [package-graph.json](../../package-graph.json) 的场景生成，改登记再重新生成，不手改产物。
- README 里可以直接打开的在线示例用的是 wa-sqlite，换的时候要真的打开跑一遍。
- 小程序适配器底层也用 wa-sqlite 家族，不在这次更换的范围里。

## 实现文件

- `website/docs/adapters/`、`website/docs/getting-started/`、`website/docs/compatibility.md` 与英文版
- `README.md`、`README.zh-CN.md`、`packages/rx/README.md`、`packages/rx/README.zh-CN.md`
- `requirements/package-graph.json`、`packages/rx/skills/aiao-rx/SKILL.md`（生成）

## References

- [sqlite-wasm 适配器文档](../../../website/docs/adapters/sqlite-wasm.md)
- [US-602 让 AI 读得懂的发布产物](../tooling/US-602-ai-comprehensible-artifacts.md)
