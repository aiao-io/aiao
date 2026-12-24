# 数据库适配器

适配器决定数据在哪执行、怎么持久化、什么时候跟远端交换。选型前记住三个边界：

- SQLite 适配器是浏览器内的真实执行层，不是缓存封装
- Supabase 适配器是同步接入方案，不等于托管云服务本身
- OPFS 是 SQLite 的持久化增强，不是独立的适配器

## 适配器总览

| 包                             | 文档                                      | 底层引擎                                | FTS5 | 全文搜索 | AI/向量 | 用途                                                                    |
| ------------------------------ | ----------------------------------------- | --------------------------------------- | ---- | -------- | ------- | ----------------------------------------------------------------------- |
| `@aiao/rx-adapter-wa-sqlite`   | [SQLite](./sqlite.md)                     | wa-sqlite                               | ❌   | ❌       | ❌      | 默认浏览器本地存储，**推荐**                                            |
| `@aiao/rx-adapter-sqlite`      | [SQLite](./sqlite.md)                     | @sqlite.org/sqlite-wasm                 | ✅   | ✅       | ❌      | 官方构建，通用场景                                                      |
| `@aiao/rx-adapter-sqlite-wasm` | [SQLite WASM](./sqlite-wasm.md)           | @subframe7536/sqlite-wasm               | ✅   | ✅       | ❌      | 全文搜索 / 跨平台 VFS                                                   |
| `@aiao/rx-adapter-sqliteai`    | [SQLiteAI](./sqliteai.md)                 | @sqliteai/sqlite-wasm                   | ✅   | ✅       | ✅      | 本地 AI / 语义检索                                                      |
| `@aiao/rx-adapter-pglite`      | [PGlite](./pglite.md)                     | PGlite (PostgreSQL)                     | —    | ✅       | —       | 更强 SQL / PostgreSQL 兼容                                              |
| `@aiao/rx-adapter-supabase`    | [Supabase](./supabase.md)                 | —                                       | —    | —        | —       | 远端 PostgreSQL 同步                                                    |
| `@aiao/rx-adapter-http`        | [HTTP](./http.md)                         | —                                       | —    | —        | —       | 自有 REST API 远端，仅 QueryCache                                       |
| `@aiao/rx-adapter-encrypted`   | [字段加密](./encrypted.md)                | —                                       | —    | —        | —       | AES-GCM-256 字段加密，叠加在本地适配器上                                |
| `@aiao/rx-adapter-sqlite-core` | —                                         | —                                       | —    | —        | —       | SQLite 共享核心代码（内部依赖）                                         |
| `@aiao/rx-adapter-electron`    | [Electron](./electron.md)                 | node:sqlite / PGlite（Electron 主进程） | —    | ❌       | ❌      | Electron 真文件落盘；注册名 `sqlite-electron`（另有 `pglite-electron`） |
| `@aiao/rx-adapter-tauri`       | [Tauri](./tauri.md)                       | rusqlite（Rust 宿主，自备）             | —    | ❌       | ❌      | Tauri 真文件落盘；注册名 `sqlite-tauri`                                 |
| `@aiao/rx-adapter-miniprogram` | [小程序](./miniprogram.md)                | wa-sqlite（小程序 WASM 入口）           | —    | ❌       | ❌      | 微信/抖音/支付宝小程序，实验性；注册名 `wa-sqlite-miniprogram`          |
| `@aiao/rxdb-adapter-desktop`   | [拆包迁移](../migration/desktop-split.md) | —                                       | —    | —        | —       | 旧桌面适配器（注册名 `desktop`），已拆分为 electron / tauri             |

桌面端（electron / tauri）本地库的一致性备份与恢复见 [备份与恢复](./backup.md)。

> **一句话决策**：默认 wa-sqlite → 全文搜索换 sqlite-wasm → AI 换 sqliteai → SQL 复杂换 PGlite → 云同步叠 Supabase（自有 REST API 则叠 HTTP）→ 只存本机的库要加密字段用 encrypted。小程序走 [Taro 插件入口](../frameworks/taro.md) 一步接入。

> **字段加密与云同步目前不要叠加**：换设备后解不开。密钥环的身份是每个本地库随机生成的，另一台设备或重建后的本地库拿着同一份密钥也解不开同步过来的密文。

## 数据类型支持

| 适配器             | `bigint`            | `binary`           | 远程同步 |
| ------------------ | ------------------- | ------------------ | -------- |
| 四个 SQLite 适配器 | SQLite `INTEGER`    | SQLite `BLOB`      | —        |
| PGlite             | PostgreSQL `bigint` | PostgreSQL `bytea` | —        |
| Supabase           | ❌                  | ❌                 | ❌       |
| HTTP               | ❌                  | ❌                 | ❌       |

所有本地适配器均支持 `bigint` 和 `Uint8Array` 的 CRUD、查询、索引及 change 历史。
Supabase 与 HTTP 不支持这两种类型的远程同步；仅在本地使用的实体可与远程同步实体共存。

## 推荐阅读顺序

1. [快速开始](../getting-started/README.md)
2. [模型定义](../model-definition/README.md)
3. [模型查询](../model-query/README.md)
4. 回到这里挑适配器
