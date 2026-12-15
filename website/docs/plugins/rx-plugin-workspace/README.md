# @aiao/rx-plugin-workspace

`@aiao/rx-plugin-workspace` 是工作区插件，把**尚未入库的 NEW 实体草稿**保存在内存和 IndexedDB 中，并通过 BroadcastChannel 在同源标签页之间同步。刷新或重开页面后草稿自动恢复，可以继续编辑、保存或丢弃。

## 当前状态

已可用：

- NEW 草稿缓存 + IndexedDB 持久化（`idb-keyval`），重启后 `install()` 自动恢复
- `list()` 查看草稿快照，`discard(cacheId)` 丢弃单条草稿
- `entity.save()` 落主表后自动移出草稿缓存
- `flush()` 写盘屏障、`autoSave` 开关、`changes$` 变更通知
- 同源标签页之间的 add / remove 同步

> 范围仅限 NEW 草稿。已存在实体的**未保存 UPDATE 暂存**与基于 inverse patch 的 **restore / rollback** 均未提供，受 AiaoRX 核心事件入口限制，详见「当前边界」。

## 适用场景

- 新建对象的本地暂存（尚未保存到数据库）
- 页面刷新后的“未提交新建”现场恢复
- 多标签页共享同一份新建草稿

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-workspace
```

## 使用

```ts
import { aiaoRxPluginWorkspace } from '@aiao/rx-plugin-workspace';

// db 已按所选 adapter 的文档完成配置。
db.use(aiaoRxPluginWorkspace, { autoSave: true });
db.init();
await db.workspace.ready;

// 新建实体即进入草稿缓存
const todo = new Todo({ title: '写文档' });

const drafts = db.workspace.list(); // WorkspaceCacheEntry[]

await todo.save(); // 落主表，草稿自动移出缓存
db.workspace.discard(drafts[0].cacheId); // 或直接丢弃草稿

await db.workspace.flush(); // 显式等待 IndexedDB 写入
```

`autoSave` 默认为 `true`。设为 `false` 后事件仍更新内存队列与跨标签页状态，但不会自动写 IndexedDB，调用方必须在需要持久化时 `await db.workspace.flush()`。

## 可写检出位：草稿按检出位分区

挂着工作树插件的可写检出位（`db.workingTree.checkouts`）时，每条草稿属于它存下去会写进的那套表：

- 挂在可写检出位上新建的草稿只在这个检出位上看得到；主检出位上的草稿只在主检出位上看得到。`list()`、`discard()`、跨标签页同步都只看本实例此刻挂的那一套。不进检出位影子表的实体（QueryCache 同步的这类）无论挂哪套都写主表，它们的草稿在每个检出位上都看得到。
- 换挂（`checkouts.mount()` / `mountMain()`）时，排着队的写先落盘，再换成新挂那套表的草稿；`await db.workspace.ready` 等它换完。排队的写按带分区的完整键记账：`ready` 之前在新挂那套表上新建（或从别的标签页收到）同 UUID 的草稿，不会顶掉旧分区还没落盘的那一条。
- IndexedDB 里主检出位的草稿键照旧是 `namespace:entity:id`，可写检出位的草稿键前面加那套表的后缀（`wt_xxx:namespace:entity:id`）；以前存下的草稿不用迁移。
- 换挂之前拿到的实体对象（包括没存的草稿）不能在另一套表上保存：`save()` 抛 `WorktreeTableSetMismatchError`。挂回原来那套表再存，或在当前检出位上重新新建。

## 当前边界

- 目标是临时工作区能力，不是通用同步方案；不负责正式数据持久化协议
- **未保存 UPDATE 暂存：未支持。** 全局 UPDATE 事件在写库成功之后派发，不代表 Proxy 中尚未保存的编辑
- **restore / rollback：未支持。** NEW 草稿在安装时自动恢复；现有实体回滚需要完整 base/inverse patch 模型。当前只有 `discard(cacheId)`，没有 `restore()`
- **DELETE 撤销：未支持。** REMOVE / CREATE 事件只负责清理对应 NEW 草稿
- **不收草稿的实体**：系统表（核心与插件登记的），以及关闭变更日志（`@Entity({ log: false })`）的实体，如 storage 插件的文件元数据。后者保存时不派发 CREATE，草稿会一直等不到清理；旧版本留在 IndexedDB 里的这两类草稿在 `install()` 时删除
- 依赖浏览器 `crypto.randomUUID()` 与 IndexedDB，不可在 SSR 渲染阶段构造插件
- BroadcastChannel 不是鉴权边界，草稿也不加密：不要把不应落盘或不应暴露给同源脚本的数据放进草稿

因此当前版本还不能作为完整的 Git 式 entity workspace。

## 下一步

- 完整 API 说明见 [API 文档](../../api/rx-plugin-workspace/README.md)
- 如果你只需要稳定能力，优先使用核心实体与本地适配器
- 如果你需要文件存储，看 [@aiao/rx-plugin-storage](../rx-plugin-storage/README.md)
