---
name: aiao-rx
description: AiaoRX（@aiao/rx）包选型、槽位组合、插件时序与事务规则，覆盖 v0.0.33 发布范围。
license: MIT
---

# AiaoRX 组合指南

事实摘要：`3d97ca4856f491c033db1b9e0c32acbffb0bcb05e97f077b9675eecdef7fc0ac`。由事实源、manifest、插件源码与已验证样例生成，仅列 v0.0.33 已发布包。

## 何时使用

用于选包、槽位和插件组合，以及初始化、CRUD 和事务代码。

## 选型规则

- 核心 `@aiao/rx` 必须是消费者直接依赖。
- local、remote 各选一个 backend adapter，可组合本地与远端。
- 框架绑定按应用选一个；shared-impl、capability 不占槽位。

## 投递范围安装清单

清单与情景包名省略 `@aiao/`，安装时补全；其他 scope 原样保留。

|包|角色|槽位|宿主/备注|框架|
|---|---|---|---|---|
|code-editor|standalone||browser||
|code-editor-angular|binding||browser|angular|
|code-editor-react|binding||browser|react|
|code-editor-vue|binding||browser|vue|
|error-reporting|standalone||node；服务端包，不依赖任何 @aiao 包；只用 fetch 与标准库，Deno（Supabase Edge Function）与 Workers（workerd）跑同一份代码，hosts 词表里没有这两项。||
|orbit|standalone||browser,electron,tauri；设计参考 Tencent/wujie 后独立重写，来源与许可见包内 UPSTREAM.md、THIRD-PARTY-LICENSE.txt。||
|rx|core||browser,node,electron,tauri,miniprogram||
|rx-adapter-electron|backend|local|electron||
|rx-adapter-encrypted|capability||browser,node,electron,tauri；依赖 WebCrypto（crypto.subtle）。小程序宿主会随 sqlite-core 加载本包，但没有 crypto.subtle，加密能力不可用。||
|rx-adapter-http|backend|remote|browser,node||
|rx-adapter-miniprogram|backend|local|miniprogram；实验性；仅已登记平台；单连接，不承诺崩溃恢复；Android 验证状态见兼容性矩阵。||
|rx-adapter-pglite|backend|local|browser,node||
|rx-adapter-sqlite|backend|local|browser||
|rx-adapter-sqlite-core|shared-impl||browser,node,electron,tauri,miniprogram||
|rx-adapter-sqlite-wasm|backend|local|browser||
|rx-adapter-sqliteai|backend|local|browser||
|rx-adapter-supabase|backend|remote|browser,node||
|rx-adapter-tauri|backend|local|tauri||
|rx-adapter-wa-sqlite|backend|local|browser||
|rx-admin|model||browser,node||
|rx-admin-angular|binding||browser|angular|
|rx-admin-react|binding||browser|react|
|rx-admin-vue|binding||browser|vue|
|rx-angular|binding||browser|angular|
|rx-client-generator|tool||node||
|rx-devtools|tool||browser||
|rx-i18n|capability||browser,node,electron,tauri；依赖宿主 Intl 系列 API；小程序运行时不支持。静态目录模式不需要数据库。||
|rx-i18n-angular|binding||browser|angular|
|rx-i18n-react|binding||browser|react|
|rx-i18n-vue|binding||browser|vue|
|rx-model|model||browser,node||
|rx-model-angular|binding||browser|angular|
|rx-model-react|binding||browser|react|
|rx-model-vue|binding||browser|vue|
|rx-plugin-board|model||browser,node||
|rx-plugin-board-angular|binding||browser,node|angular|
|rx-plugin-board-react|binding||browser,node|react|
|rx-plugin-board-vue|binding||browser,node|vue|
|rx-plugin-graph|plugin||browser,node||
|rx-plugin-history|plugin||browser,node||
|rx-plugin-p2p|plugin||browser,node,electron,tauri||
|rx-plugin-querycache|plugin||browser,node||
|rx-plugin-replay|plugin||browser,node||
|rx-plugin-replay-angular|binding||browser|angular|
|rx-plugin-replay-react|binding||browser|react|
|rx-plugin-replay-vue|binding||browser|vue|
|rx-plugin-search|plugin||browser,node||
|rx-plugin-search-angular|binding||browser|angular|
|rx-plugin-search-react|binding||browser|react|
|rx-plugin-search-vue|binding||browser|vue|
|rx-plugin-storage|plugin||browser,node||
|rx-plugin-sync|plugin||browser,node||
|rx-plugin-team|plugin||browser,node；./server 子路径是提交交换的领域引擎与 fetch 风格的命令入口（Edge Function 与 Node 共用，验签用 @aiao/supabase-jwt、错误上报用 @aiao/error-reporting），不导入 node: 模块与数据库驱动，前端产物不引入；参考 SQL 随包发布在 sql/，其中成员表、授权快照与邀请由 @aiao/supabase-sql 的模板生成。提交交换要本库装 @aiao/rx-plugin-working-tree。||
|rx-plugin-team-angular|binding||browser|angular|
|rx-plugin-team-react|binding||browser|react|
|rx-plugin-team-vue|binding||browser|vue|
|rx-plugin-tree|plugin||browser,node||
|rx-plugin-tree-angular|binding||browser|angular|
|rx-plugin-tree-react|binding||browser|react|
|rx-plugin-tree-vue|binding||browser|vue|
|rx-plugin-working-tree|plugin||browser,node||
|rx-plugin-working-tree-angular|binding||browser|angular|
|rx-plugin-working-tree-react|binding||browser|react|
|rx-plugin-working-tree-vue|binding||browser|vue|
|rx-plugin-workspace|plugin||browser||
|rx-react|binding||browser|react|
|rx-taro|tool||node,miniprogram||
|rx-test|tool||browser,node||
|rx-vue|binding||browser|vue|
|supabase-dev|tool||node；开发期工具，不进产品构建产物；子入口 ./sql 只用 WebCrypto 与标准库，Edge Function 里也能导入。||
|supabase-jwt|standalone||node；服务端包，不依赖任何 @aiao 包；只用 WebCrypto 与标准库，Deno（Supabase Edge Function）与 Workers（workerd）跑同一份代码，hosts 词表里没有这两项。||
|supabase-sql|tool||node；生成期工具：按参数渲染出迁移 SQL，由使用方提交进自己的迁移目录；不进产品构建产物。||
|utils|standalone||browser,node,electron,tauri,miniprogram||

## 组合情景

### angular
必需包：rx、rx-adapter-wa-sqlite、rx-angular
插件（注册工厂，顺序不限）：无
槽位：local=rx-adapter-wa-sqlite
时序：首次 connect() 之前 use

### react
必需包：rx、rx-adapter-wa-sqlite、rx-react
插件（注册工厂，顺序不限）：无
槽位：local=rx-adapter-wa-sqlite
时序：首次 connect() 之前 use

### vue
必需包：rx、rx-adapter-wa-sqlite、rx-vue
插件（注册工厂，顺序不限）：无
槽位：local=rx-adapter-wa-sqlite
时序：首次 connect() 之前 use

### 独立编辑器
必需包：code-editor
插件（注册工厂，顺序不限）：无
槽位：无
时序：无

### 图插件
必需包：rx、rx-adapter-wa-sqlite、rx-plugin-graph
插件（注册工厂，顺序不限）：aiaoRxPluginGraph
槽位：local=rx-adapter-wa-sqlite
时序：init() 之前 use

### HTTP QueryCache
必需包：rx、rx-adapter-http、rx-adapter-wa-sqlite、rx-plugin-history、rx-plugin-querycache、rx-plugin-sync
插件（注册工厂，顺序不限）：aiaoRxPluginHistory、aiaoRxPluginQueryCache、aiaoRxPluginSync
槽位：local=rx-adapter-wa-sqlite、remote=rx-adapter-http
时序：首次 connect() 之前 use

### 纯本地
必需包：rx、rx-adapter-pglite
插件（注册工厂，顺序不限）：无
槽位：local=rx-adapter-pglite
时序：首次 connect() 之前 use

### 双向同步
必需包：rx、rx-adapter-supabase、rx-adapter-wa-sqlite、rx-plugin-history、rx-plugin-sync
插件（注册工厂，顺序不限）：aiaoRxPluginHistory、aiaoRxPluginSync
槽位：local=rx-adapter-wa-sqlite、remote=rx-adapter-supabase
时序：首次 connect() 之前 use

### 树插件
必需包：rx、rx-adapter-wa-sqlite、rx-plugin-tree
插件（注册工厂，顺序不限）：aiaoRxPluginTree
槽位：local=rx-adapter-wa-sqlite
时序：init() 之前 use

## 时序与事务

- 插件可叠加。贡献仓储或系统贡献的插件必须在 `init()`（首次 `connect()`）前 `use()`；晚装时前者按旧注册表初始化，后者抛错。普通插件可晚装，立即安装。
- 事务内禁止 `await entity.save()`：会落回队列并永久挂起。事务内经 `executor.getRepository(...)` 读写，见下方样例。

## Node 离线样例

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
