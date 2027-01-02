---
id: US-205
title: SQLiteAI 适配器（向量与 AI 能力）
status: Done
priority: High
epic: epic-001-core-mvp
created: 2026-04-20
updated: 2027-01-01
tags: [adapter, sqlite, ai, vector]
---

# 用户故事：SQLiteAI 适配器

## 作为/我想要/以便

**作为** 要在本地做语义检索的应用开发者
**我想要** 使用 `@sqliteai/sqlite-wasm` 作为存储后端
**以便** 在浏览器内同时获得标准 SQLite 能力与向量检索（`vector_init`、`vector_as_f32`、`vector_full_scan`、`vector_quantize_scan` 等 SQL 函数），无需引入额外向量库

## 验收标准

| #   | 前置条件                                                   | 操作                                          | 预期结果                                                                                        | 状态 |
| --- | ---------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---- |
| 1   | 应用装好 `@sqliteai/sqlite-wasm`                           | 创建适配器实例                                | 初始化连接，加载向量扩展                                                                        | ✅   |
| 2   | RuleGroup 查询                                             | 编译执行                                      | 与 wa-sqlite / sqlite-wasm 适配器一致                                                           | ✅   |
| 3   | 标准适配器测试套件                                         | 运行                                          | 全部通过                                                                                        | ✅   |
| 4   | 内置 vector 扩展                                           | 新建连接                                      | 扩展自带的表随连接建出，备份恢复按空库处理                                                      | ✅   |
| 5   | `benchmarks/` 应用                                         | 选择 sqliteai 适配器                          | 可跑单条 / 批量写入与查询场景                                                                   | ✅   |
| 6   | 构建过的包与打出来的 tgz                                   | 逐个文件核对                                  | 没有 `@sqliteai/sqlite-wasm` 的代码与 wasm；它只写在 `peerDependencies`，不是普通依赖也不是可选 | ✅   |
| 7   | 工作区外的应用自己装上游，照文档写 Vite 配置与 Worker 文件 | Vite 开发与生产两种模式下在 Chromium 里打开库 | 内存库能读写、向量函数可用；Worker 里的 OPFS 库断开重连、刷新页面后都读得回来                   | ✅   |

## 技术笔记

- 包：`packages/rx-adapter-sqliteai`
- **上游由使用方自己安装**（2027-01-01 定）：`@sqliteai/sqlite-wasm` 随包的 `LICENSE.md` 是修改过的 Elastic License 2.0，
  开源项目免费，非开源或商业生产环境要向 SQLite Cloud, Inc. 取得商业许可；我们的包是 MIT，不再带着它的代码分发。
  对方的 `package.json` 与 GitHub 仓库根目录的 `LICENSE`（2026-10-20 加上）写的是 Apache-2.0，与随包的许可文件不一致，以对方说明为准。
  - 以前带进来的是 `./testing` 入口的 Worker：Vite 给 Worker 另走一次打包，不看主构建的 `external`，于是 `dist/assets/` 里有三个文件带着它的代码，其中两个内联了 wasm。
    现在 `worker.rolldownOptions.external` 也写上它，产物只按包名引用
  - `scripts/audit/sqliteai-bundle.mjs` 逐个文件核对，包的 `build` 与 `release-consumers` 都跑它；`scripts/audit/sqliteai-worker-consumer.mjs` 在工作区外按文档的写法真开库
  - peer 写精确版本：上游发布的全是预发布号，`^` 只放行同一个 `3.50.4` 的预发布号，而且像 `9-vector` 与 `10-vector` 这样的段按字符串比，排不出先后；
    同步、向量、记忆三个扩展的版本都藏在预发布号里，任何一个变了都没测过。升级上游时连同许可文件一起核对
- 复用 `rx-adapter-sqlite-core`，仅替换 backend client（`SqliteaiClient`）
- 向量能力来自固定版本自带的 sqlite-vector 1.2.0，通过 SQL 直接使用：向量存进 `BLOB` 列（`vector_as_f32()` 等把 JSON 数组转成向量），`vector_init()` 登记列、维度与距离算法，再用表值函数 `vector_full_scan()` 或 `vector_quantize()` + `vector_quantize_scan()` 查最近的行
- `PropertyType` 没有向量类型，适配器不另建向量列抽象
- 固定版本里没有 `embedding()`、`cosine_distance()`，也不在本地运行模型：向量要由应用自己算好再写入

## 实现文件

- `packages/rx-adapter-sqliteai/src/AiaoRxAdapterSqliteai.ts`
- `packages/rx-adapter-sqliteai/src/SqliteaiClient.ts`
- `benchmarks/src/utils/rx-factory.ts` — benchmarks 应用的 sqliteai 接入
- `scripts/audit/sqliteai-bundle.mjs` — 产物里没有上游的代码与 wasm
- `scripts/audit/sqliteai-worker-consumer.mjs`、`scripts/audit/lib/vite-consumer.mjs` — 工作区外的使用方检查

## 范围外

- 把向量函数封装成独立的插件 API：没有对应的包与排期
- 在本地生成向量或运行模型

## References

- [Epic: 核心 MVP 功能](../../epics/epic-001-core-mvp.md)
