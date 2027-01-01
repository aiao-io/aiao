# Aiao 包组合知识（v0.0.33）

事实摘要：`b6fed2252e735ed6f6da4332928f791976bb407db2704275b1b47c4bcc34f496`。本文件由事实源、manifest、插件源码与已验证样例生成。
安装清单只包含此发布标签树里的包；工作区新增能力见同目录 JSON 的 development 部分。
情景的插件组合与下方样例取自工作区源码（样例在 CI 中执行过），可能新于此发布标签。

## 包选型

每个 local / remote 槽位分别选一个 backend；插件可以组合，框架绑定按应用框架选择。
shared-impl 与 capability 不占后端槽位，tool 与 standalone 不要求 AiaoRX 后端。

| 包 | 角色 | 槽位 | 宿主 | 框架 |
| --- | --- | --- | --- | --- |
| @aiao/code-editor | standalone |  | browser |  |
| @aiao/code-editor-angular | binding |  | browser | angular |
| @aiao/code-editor-react | binding |  | browser | react |
| @aiao/code-editor-vue | binding |  | browser | vue |
| @aiao/error-reporting | standalone |  | node |  |
| @aiao/orbit | standalone |  | browser, electron, tauri |  |
| @aiao/rx | core |  | browser, node, electron, tauri, miniprogram |  |
| @aiao/rx-adapter-electron | backend | local | electron |  |
| @aiao/rx-adapter-encrypted | capability |  | browser, node, electron, tauri |  |
| @aiao/rx-adapter-http | backend | remote | browser, node |  |
| @aiao/rx-adapter-miniprogram | backend | local | miniprogram |  |
| @aiao/rx-adapter-pglite | backend | local | browser, node |  |
| @aiao/rx-adapter-sqlite | backend | local | browser |  |
| @aiao/rx-adapter-sqlite-core | shared-impl |  | browser, node, electron, tauri, miniprogram |  |
| @aiao/rx-adapter-sqlite-wasm | backend | local | browser |  |
| @aiao/rx-adapter-sqliteai | backend | local | browser |  |
| @aiao/rx-adapter-supabase | backend | remote | browser, node |  |
| @aiao/rx-adapter-tauri | backend | local | tauri |  |
| @aiao/rx-adapter-wa-sqlite | backend | local | browser |  |
| @aiao/rx-admin | model |  | browser, node |  |
| @aiao/rx-admin-angular | binding |  | browser | angular |
| @aiao/rx-admin-react | binding |  | browser | react |
| @aiao/rx-admin-vue | binding |  | browser | vue |
| @aiao/rx-angular | binding |  | browser | angular |
| @aiao/rx-client-generator | tool |  | node |  |
| @aiao/rx-devtools | tool |  | browser |  |
| @aiao/rx-i18n | capability |  | browser, node, electron, tauri |  |
| @aiao/rx-i18n-angular | binding |  | browser | angular |
| @aiao/rx-i18n-react | binding |  | browser | react |
| @aiao/rx-i18n-vue | binding |  | browser | vue |
| @aiao/rx-model | model |  | browser, node |  |
| @aiao/rx-model-angular | binding |  | browser | angular |
| @aiao/rx-model-react | binding |  | browser | react |
| @aiao/rx-model-vue | binding |  | browser | vue |
| @aiao/rx-plugin-board | model |  | browser, node |  |
| @aiao/rx-plugin-board-angular | binding |  | browser, node | angular |
| @aiao/rx-plugin-board-react | binding |  | browser, node | react |
| @aiao/rx-plugin-board-vue | binding |  | browser, node | vue |
| @aiao/rx-plugin-graph | plugin |  | browser, node |  |
| @aiao/rx-plugin-history | plugin |  | browser, node |  |
| @aiao/rx-plugin-p2p | plugin |  | browser, node, electron, tauri |  |
| @aiao/rx-plugin-querycache | plugin |  | browser, node |  |
| @aiao/rx-plugin-replay | plugin |  | browser, node |  |
| @aiao/rx-plugin-replay-angular | binding |  | browser | angular |
| @aiao/rx-plugin-replay-react | binding |  | browser | react |
| @aiao/rx-plugin-replay-vue | binding |  | browser | vue |
| @aiao/rx-plugin-search | plugin |  | browser, node |  |
| @aiao/rx-plugin-search-angular | binding |  | browser | angular |
| @aiao/rx-plugin-search-react | binding |  | browser | react |
| @aiao/rx-plugin-search-vue | binding |  | browser | vue |
| @aiao/rx-plugin-storage | plugin |  | browser, node |  |
| @aiao/rx-plugin-sync | plugin |  | browser, node |  |
| @aiao/rx-plugin-team | plugin |  | browser, node |  |
| @aiao/rx-plugin-team-angular | binding |  | browser | angular |
| @aiao/rx-plugin-team-react | binding |  | browser | react |
| @aiao/rx-plugin-team-vue | binding |  | browser | vue |
| @aiao/rx-plugin-tree | plugin |  | browser, node |  |
| @aiao/rx-plugin-tree-angular | binding |  | browser | angular |
| @aiao/rx-plugin-tree-react | binding |  | browser | react |
| @aiao/rx-plugin-tree-vue | binding |  | browser | vue |
| @aiao/rx-plugin-working-tree | plugin |  | browser, node |  |
| @aiao/rx-plugin-working-tree-angular | binding |  | browser | angular |
| @aiao/rx-plugin-working-tree-react | binding |  | browser | react |
| @aiao/rx-plugin-working-tree-vue | binding |  | browser | vue |
| @aiao/rx-plugin-workspace | plugin |  | browser |  |
| @aiao/rx-react | binding |  | browser | react |
| @aiao/rx-taro | tool |  | node, miniprogram |  |
| @aiao/rx-test | tool |  | browser, node |  |
| @aiao/rx-vue | binding |  | browser | vue |
| @aiao/supabase-dev | tool |  | node |  |
| @aiao/supabase-jwt | standalone |  | node |  |
| @aiao/supabase-sql | tool |  | node |  |
| @aiao/utils | standalone |  | browser, node, electron, tauri, miniprogram |  |

## 组合情景

### angular

必需包：@aiao/rx、@aiao/rx-adapter-wa-sqlite、@aiao/rx-angular

插件（顺序不限）：无

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite"
}

时序：use-before-connect

### react

必需包：@aiao/rx、@aiao/rx-adapter-wa-sqlite、@aiao/rx-react

插件（顺序不限）：无

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite"
}

时序：use-before-connect

### vue

必需包：@aiao/rx、@aiao/rx-adapter-wa-sqlite、@aiao/rx-vue

插件（顺序不限）：无

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite"
}

时序：use-before-connect

### 独立编辑器

必需包：@aiao/code-editor

插件（顺序不限）：无

槽位：{}

时序：无

### 图插件

必需包：@aiao/rx、@aiao/rx-adapter-wa-sqlite、@aiao/rx-plugin-graph

插件（顺序不限）：aiaoRxPluginGraph

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite"
}

时序：use-before-init

### HTTP QueryCache

必需包：@aiao/rx、@aiao/rx-adapter-http、@aiao/rx-adapter-wa-sqlite、@aiao/rx-plugin-history、@aiao/rx-plugin-querycache、@aiao/rx-plugin-sync

插件（顺序不限）：aiaoRxPluginHistory、aiaoRxPluginQueryCache、aiaoRxPluginSync

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite",
  "remote": "@aiao/rx-adapter-http"
}

时序：use-before-connect

### 纯本地

必需包：@aiao/rx、@aiao/rx-adapter-pglite

插件（顺序不限）：无

槽位：{
  "local": "@aiao/rx-adapter-pglite"
}

时序：use-before-connect

### 双向同步

必需包：@aiao/rx、@aiao/rx-adapter-supabase、@aiao/rx-adapter-wa-sqlite、@aiao/rx-plugin-history、@aiao/rx-plugin-sync

插件（顺序不限）：aiaoRxPluginHistory、aiaoRxPluginSync

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite",
  "remote": "@aiao/rx-adapter-supabase"
}

时序：use-before-connect

### 树插件

必需包：@aiao/rx、@aiao/rx-adapter-wa-sqlite、@aiao/rx-plugin-tree

插件（顺序不限）：aiaoRxPluginTree

槽位：{
  "local": "@aiao/rx-adapter-wa-sqlite"
}

时序：use-before-init

## Node 离线样例

在 ESM 项目中运行（`package.json` 设置 `"type": "module"`），使用下面的编译选项。
下方开发依赖包含 TypeScript、Node 与 PGlite 公共声明所需的 Emscripten 类型。执行 `tsc` 后用 `node` 运行输出文件。

```sh
pnpm add --save-exact @aiao/rx@0.0.33 @aiao/rx-adapter-pglite@0.0.33 @aiao/rx-plugin-history@0.0.33
pnpm add -D typescript@~6.0.3 @types/node@^26.6.12 @types/emscripten@^1.41.6
```

```json
{
  "experimentalDecorators": true,
  "module": "NodeNext",
  "moduleResolution": "NodeNext",
  "skipLibCheck": false,
  "strict": true,
  "target": "ES2022",
  "types": [
    "node",
    "emscripten"
  ]
}
```

```ts
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import assert from 'node:assert/strict';

@Entity({
  name: 'AiNote',
  namespace: 'ai_example',
  tableName: 'notes',
  log: false,
  properties: [{ name: 'label', type: PropertyType.string, required: true }]
})
export class Note extends EntityBase {
  label!: string;
}

const database = new AiaoRx({
  dbName: 'aiao-ai-local',
  context: { userId: 'ai-example' },
  entities: [Note],
  sync: { local: { adapter: 'pglite' }, type: SyncType.None }
});

database.use(aiaoRxPluginHistory);
database.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));

try {
  const adapter = await database.connect('pglite');
  assert.ok(adapter instanceof AiaoRxAdapterPGlite);
  await adapter.transaction(async executor => {
    const repository = executor.getRepository(Note);
    const draft = database.entityManager.instantiate(Note);
    draft.label = 'created';
    const created = await repository.create(draft);
    const query = { where: { combinator: 'and' as const, rules: [] } };
    const rows = await repository.find(query);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.label, 'created');
    await repository.update(created, { label: 'updated' });
    assert.equal((await repository.find(query))[0]?.label, 'updated');
    await repository.remove(created);
    assert.equal((await repository.find(query)).length, 0);
  });
  console.log('✅ 离线样例：初始化、CRUD 与事务执行器全部通过');
} finally {
  await database.disconnectAll();
}
```
