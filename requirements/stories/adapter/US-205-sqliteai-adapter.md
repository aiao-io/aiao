---
id: US-205
title: SQLiteAI 适配器（向量与 AI 能力）
status: Done
priority: High
epic: epic-001-core-mvp
created: 2026-04-20
updated: 2026-12-24
tags: [adapter, sqlite, ai, vector]
---

# 用户故事：SQLiteAI 适配器

## 作为/我想要/以便

**作为** 要在本地做语义检索的应用开发者
**我想要** 使用 `@sqliteai/sqlite-wasm` 作为存储后端
**以便** 在浏览器内同时获得标准 SQLite 能力与向量检索（`vector_init`、`vector_as_f32`、`vector_full_scan`、`vector_quantize_scan` 等 SQL 函数），无需引入额外向量库

## 验收标准

| #   | 前置条件                     | 操作                 | 预期结果                                   | 状态 |
| --- | ---------------------------- | -------------------- | ------------------------------------------ | ---- |
| 1   | `@sqliteai/sqlite-wasm` 安装 | 创建适配器实例       | 初始化连接，加载向量扩展                   | ✅   |
| 2   | RuleGroup 查询               | 编译执行             | 与 wa-sqlite / sqlite-wasm 适配器一致      | ✅   |
| 3   | 标准适配器测试套件           | 运行                 | 全部通过                                   | ✅   |
| 4   | 内置 vector 扩展             | 新建连接             | 扩展自带的表随连接建出，备份恢复按空库处理 | ✅   |
| 5   | `benchmarks/` 应用           | 选择 sqliteai 适配器 | 可跑单条 / 批量写入与查询场景              | ✅   |

## 技术笔记

- 包：`packages/rx-adapter-sqliteai`
- 复用 `rx-adapter-sqlite-core`，仅替换 backend client（`SqliteaiClient`）
- 向量能力来自固定版本自带的 sqlite-vector 1.2.0，通过 SQL 直接使用：向量存进 `BLOB` 列（`vector_as_f32()` 等把 JSON 数组转成向量），`vector_init()` 登记列、维度与距离算法，再用表值函数 `vector_full_scan()` 或 `vector_quantize()` + `vector_quantize_scan()` 查最近的行
- `PropertyType` 没有向量类型，适配器不另建向量列抽象
- 固定版本里没有 `embedding()`、`cosine_distance()`，也不在本地运行模型：向量要由应用自己算好再写入

## 实现文件

- `packages/rx-adapter-sqliteai/src/AiaoRxAdapterSqliteai.ts`
- `packages/rx-adapter-sqliteai/src/SqliteaiClient.ts`
- `benchmarks/src/utils/rx-factory.ts` — benchmarks 应用的 sqliteai 接入

## 范围外

- 把向量函数封装成独立的插件 API：没有对应的包与排期
- 在本地生成向量或运行模型

## References

- [Epic: 核心 MVP 功能](../../epics/epic-001-core-mvp.md)
