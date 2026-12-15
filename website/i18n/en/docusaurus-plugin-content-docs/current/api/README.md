# API 文档

这里收录各包的自动生成 API 参考。建议先从文档主页理解模型、查询和适配器边界，再回到这里查具体类型与方法签名。

## 包列表

| 包                                                                              | 说明                                                                                                                         |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [code-editor](/api/code-editor/README.md)                                       | CodeMirror 6 editor core for Aiao applications.                                                                              |
| [code-editor-angular](/api/code-editor-angular/README.md)                       | Angular integration for the Aiao CodeMirror 6 editor.                                                                        |
| [code-editor-react](/api/code-editor-react/README.md)                           | React integration for the Aiao CodeMirror 6 editor.                                                                          |
| [code-editor-vue](/api/code-editor-vue/README.md)                               | Vue integration for the Aiao CodeMirror 6 editor.                                                                            |
| [rx](/api/rx/README.md)                                                         | TypeScript local-first data layer with reactive queries and SQLite adapters.                                                 |
| [rx-adapter-electron](/api/rx-adapter-electron/README.md)                       | Desktop host adapter for local SQLite files in Electron and Tauri applications.                                              |
| [rx-adapter-encrypted](/api/rx-adapter-encrypted/README.md)                     | Transparent AES-GCM field encryption wrapper for Aiao database adapters.                                                     |
| [rx-adapter-http](/api/rx-adapter-http/README.md)                               | HTTP remote adapter for AiaoRX QueryCache: JSON RuleGroup over your own REST API.                                            |
| [rx-adapter-miniprogram](/api/rx-adapter-miniprogram/README.md)                 | Experimental WeChat, Douyin and Alipay Mini Program adapter for local SQLite storage.                                        |
| [rx-adapter-pglite](/api/rx-adapter-pglite/README.md)                           | PGlite adapter for running PostgreSQL locally in the browser.                                                                |
| [rx-adapter-sqlite](/api/rx-adapter-sqlite/README.md)                           | Official SQLite WASM adapter for AiaoRX.                                                                                     |
| [rx-adapter-sqlite-core](/api/rx-adapter-sqlite-core/README.md)                 | Shared SQLite storage primitives for AiaoRX adapters.                                                                        |
| [rx-adapter-sqlite-wasm](/api/rx-adapter-sqlite-wasm/README.md)                 | SQLite WASM adapter with browser persistence for AiaoRX.                                                                     |
| [rx-adapter-sqliteai](/api/rx-adapter-sqliteai/README.md)                       | SQLiteAI adapter with vector and AI functions for AiaoRX.                                                                    |
| [rx-adapter-supabase](/api/rx-adapter-supabase/README.md)                       | Supabase adapter for remote data access and reactive synchronization.                                                        |
| [rx-adapter-tauri](/api/rx-adapter-tauri/README.md)                             | -                                                                                                                            |
| [rx-adapter-wa-sqlite](/api/rx-adapter-wa-sqlite/README.md)                     | wa-sqlite adapter for browser-local SQLite storage.                                                                          |
| [rx-admin](/api/rx-admin/README.md)                                             | Framework-agnostic admin shell core for AiaoRX: preferences, theme, layout, tabs, shortcuts, command palette and extensions. |
| [rx-admin-angular](/api/rx-admin-angular/README.md)                             | Angular bindings for the AiaoRX admin shell: layout, preferences drawer, tab bar, command palette and lock screen.           |
| [rx-admin-react](/api/rx-admin-react/README.md)                                 | React bindings for the AiaoRX admin shell: layout, preferences drawer, tab bar, command palette and lock screen.             |
| [rx-admin-vue](/api/rx-admin-vue/README.md)                                     | Vue bindings for the AiaoRX admin shell: layout, preferences drawer, tab bar, command palette and lock screen.               |
| [rx-angular](/api/rx-angular/README.md)                                         | Angular integration for AiaoRX reactive data.                                                                                |
| [rx-client-generator](/api/rx-client-generator/README.md)                       | Type-safe client and repository generator for AiaoRX models.                                                                 |
| [rx-devtools](/api/rx-devtools/README.md)                                       | Runtime development tools for inspecting AiaoRX databases.                                                                   |
| [rx-i18n](/api/rx-i18n/README.md)                                               | Reactive local-first client internationalization for AiaoRX.                                                                 |
| [rx-i18n-angular](/api/rx-i18n-angular/README.md)                               | Angular bindings for reactive AiaoRX internationalization.                                                                   |
| [rx-i18n-react](/api/rx-i18n-react/README.md)                                   | React bindings for reactive AiaoRX internationalization.                                                                     |
| [rx-i18n-vue](/api/rx-i18n-vue/README.md)                                       | Vue bindings for reactive AiaoRX internationalization.                                                                       |
| [rx-model](/api/rx-model/README.md)                                             | Framework-agnostic entity model core for AiaoRX: metadata-driven forms, details, editable tables and query builder.          |
| [rx-model-angular](/api/rx-model-angular/README.md)                             | Angular UI components for AiaoRX Model: metadata-driven entity list, detail, form, dialog, editable table and query builder. |
| [rx-model-react](/api/rx-model-react/README.md)                                 | React UI components for AiaoRX Model: metadata-driven entity list, detail, form, dialog, editable table and query builder.   |
| [rx-model-vue](/api/rx-model-vue/README.md)                                     | Vue UI components for AiaoRX Model: metadata-driven entity list, detail, form, dialog, editable table and query builder.     |
| [rx-plugin-board](/api/rx-plugin-board/README.md)                               | Board entities, kanban domain services and deterministic seeds for AiaoRX.                                                   |
| [rx-plugin-board-angular](/api/rx-plugin-board-angular/README.md)               | Angular bindings for the AiaoRX board plugin.                                                                                |
| [rx-plugin-board-react](/api/rx-plugin-board-react/README.md)                   | React bindings for the AiaoRX board plugin.                                                                                  |
| [rx-plugin-board-vue](/api/rx-plugin-board-vue/README.md)                       | Vue bindings for the AiaoRX board plugin.                                                                                    |
| [rx-plugin-graph](/api/rx-plugin-graph/README.md)                               | Graph entities and traversal queries for AiaoRX.                                                                             |
| [rx-plugin-history](/api/rx-plugin-history/README.md)                           | History, undo/redo and branch management for AiaoRX.                                                                         |
| [rx-plugin-p2p](/api/rx-plugin-p2p/README.md)                                   | LAN peer-to-peer sessions and large file sharing for AiaoRX.                                                                 |
| [rx-plugin-querycache](/api/rx-plugin-querycache/README.md)                     | Query-cache read engine (SyncType.QueryCache) for AiaoRX.                                                                    |
| [rx-plugin-replay](/api/rx-plugin-replay/README.md)                             | Opt-in rrweb session recording and replay for AiaoRX, with working-tree commit markers and restore-to-commit.                |
| [rx-plugin-replay-angular](/api/rx-plugin-replay-angular/README.md)             | Angular replayer component for the AiaoRX session replay plugin.                                                             |
| [rx-plugin-replay-react](/api/rx-plugin-replay-react/README.md)                 | React replayer component for the AiaoRX session replay plugin.                                                               |
| [rx-plugin-replay-vue](/api/rx-plugin-replay-vue/README.md)                     | Vue replayer component for the AiaoRX session replay plugin.                                                                 |
| [rx-plugin-search](/api/rx-plugin-search/README.md)                             | Reactive full-text search plugin for AiaoRX, backed by SQLite FTS5 or PostgreSQL tsvector.                                   |
| [rx-plugin-search-angular](/api/rx-plugin-search-angular/README.md)             | Angular bindings for the AiaoRX full-text search plugin.                                                                     |
| [rx-plugin-search-react](/api/rx-plugin-search-react/README.md)                 | React bindings for the AiaoRX full-text search plugin.                                                                       |
| [rx-plugin-search-vue](/api/rx-plugin-search-vue/README.md)                     | Vue bindings for the AiaoRX full-text search plugin.                                                                         |
| [rx-plugin-storage](/api/rx-plugin-storage/README.md)                           | File and quota storage plugin for AiaoRX.                                                                                    |
| [rx-plugin-sync](/api/rx-plugin-sync/README.md)                                 | Push/pull synchronization, conflict resolution and offline outbox for AiaoRX.                                                |
| [rx-plugin-tree](/api/rx-plugin-tree/README.md)                                 | Tree entities, hierarchy queries and incremental merge for AiaoRX.                                                           |
| [rx-plugin-tree-angular](/api/rx-plugin-tree-angular/README.md)                 | Angular bindings for the AiaoRX tree plugin.                                                                                 |
| [rx-plugin-tree-react](/api/rx-plugin-tree-react/README.md)                     | React bindings for the AiaoRX tree plugin.                                                                                   |
| [rx-plugin-tree-vue](/api/rx-plugin-tree-vue/README.md)                         | Vue bindings for the AiaoRX tree plugin.                                                                                     |
| [rx-plugin-working-tree](/api/rx-plugin-working-tree/README.md)                 | Local working tree and commit history for AiaoRX: capture uncommitted edits, review diffs, and commit them onto a branch.    |
| [rx-plugin-working-tree-angular](/api/rx-plugin-working-tree-angular/README.md) | Angular bindings for the AiaoRX working tree and commit history plugin.                                                      |
| [rx-plugin-working-tree-react](/api/rx-plugin-working-tree-react/README.md)     | React bindings for the AiaoRX working tree and commit history plugin.                                                        |
| [rx-plugin-working-tree-vue](/api/rx-plugin-working-tree-vue/README.md)         | Vue bindings for the AiaoRX working tree and commit history plugin.                                                          |
| [rx-plugin-workspace](/api/rx-plugin-workspace/README.md)                       | Staging, commit, and restore workflows for AiaoRX.                                                                           |
| [rx-react](/api/rx-react/README.md)                                             | React integration for AiaoRX reactive data.                                                                                  |
| [rx-taro](/api/rx-taro/README.md)                                               | Experimental Taro plugin and runtime entry that wire rx-adapter-miniprogram into WeChat and Douyin mini program builds.      |
| [rx-vue](/api/rx-vue/README.md)                                                 | Vue integration for AiaoRX reactive data.                                                                                    |
| [utils](/api/utils/README.md)                                                   | Shared TypeScript utilities for Aiao packages.                                                                               |
