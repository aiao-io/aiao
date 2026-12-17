import { AiaoRx, type AiaoRxIdentity } from '@aiao/rx';
import type { SqliteOptions } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { teamDatabaseOptions, type TeamDatabaseOpenOptions, type TeamScope } from '@rx-admin-template/collaboration';
import { appConfig } from '../app-config';
import { ENTITIES } from '../entities/workbench-entities';

/**
 * 团队库工厂（ADMIN-US-221）：按「用户 × 团队 × 应用」创建一个尚未初始化的团队库，交给协作包打开。
 *
 * @remarks
 * 配置由协作包的 `teamDatabaseOptions()` 生成（本机工作台库已下线，ADMIN-US-267，工作台副本是唯一的库），约定见协作包的 `TeamDatabaseFactory`：
 * - 库名以本应用的库名为前缀，作用域里的用户、团队、应用三项经协作包散列进库名，所以不同作用域、不同应用互不串库；
 *   库名已按作用域区分，不再叠加端到端测试的库名后缀；
 * - 库按协作包交给它的身份绑定（ADMIN-US-222）：库记下它属于谁，换了账号就打不开别人的团队库；
 * - `context.userId` 是作用域里的真实用户：团队任务里记录的创建者与提交作者都是他，不是匿名本机身份；
 * - 整库属于这个团队应用（库级作用域，ADMIN-US-224）：实体是业务实体的克隆，取库级作用域、增删改要 `edit`，
 *   三端实体列表按团队库的授权快照显隐新增、编辑与删除；注册清单里的原类没有规则。同一个实体类不能注册到两个 AiaoRx 实例，
 *   所以每次调用都克隆一份新的；
 * - 本地适配器是 sqlite-wasm（主线程 + IndexedDB，FTS5 可用），库级同步关闭、实体只存本地：团队库的数据只经协作命令交换，
 *   远端（Supabase）只用来核对身份、读授权快照，由协作包以全局会话的客户端登记；
 *   与 React/Vue 相比多传 `wasmUrl`：不传时适配器交给 @subframe7536/sqlite-wasm 的默认地址（相对打进 bundle 的分包模块按
 *   `import.meta.url` 解析 `wa-sqlite-async.wasm`），Angular 的构建不为它产出资产；本应用的构建把 wasm 拷到站点根的
 *   `sqlite-wasm/`（project.json assets），这里显式指向该地址（见下方注释）；
 * - 装 history 插件（切分支与从提交建分支依赖它）与全文搜索插件（ADMIN-US-247；协作包要求不装时不装，见
 *   `TeamDatabaseOpenOptions.search`）。working-tree 由协作包在连接前装上；工作台的概览不显示最近活动，不装活动索引。
 *
 * 这里既不调用 `init()` 也不调用 `connect()`：带系统贡献的插件必须在 `init()` 之前登记，协作包要先装上 working-tree。
 *
 * @param scope - 用户 × 团队 × 应用。
 * @param identity - 本机库的身份：后端标识取自全局会话，主体是 `scope.userId`。
 * @param options - 协作包给的打开选项（ADMIN-US-246）：应用的数据模式比工作台新时以只读打开，原样交给 `teamDatabaseOptions()`。
 * @returns 尚未初始化的团队库。
 */
export function createTeamDatabase(
  scope: TeamScope,
  identity: AiaoRxIdentity,
  options?: TeamDatabaseOpenOptions
): AiaoRx {
  const database = new AiaoRx(teamDatabaseOptions(appConfig.dbName, scope, identity, ENTITIES, 'sqlite-wasm', options));
  database.use(aiaoRxPluginHistory);
  if (options?.search !== false) database.use(aiaoRxPluginSearch, { debounce: 300, pageSize: 20, snippetLength: 64 });
  return database.adapter('sqlite-wasm', async db => {
    const { AiaoRxAdapterSqlite } = await import('@aiao/rx-adapter-sqlite-wasm');
    const options: SqliteOptions = {
      // 主线程 + IndexedDB：sqlite-wasm 构建自带 FTS5，全文搜索可用
      vfs: 'idb',
      // Angular 构建方式的必要差异（React/Vue 不传）：不传时 @subframe7536/sqlite-wasm 按 `new URL('wa-sqlite-async.wasm', import.meta.url)`
      // 相对打进 bundle 的分包解析，Angular 的构建不会把它改写成产出的资产地址；构建把 wasm 拷到站点根的 sqlite-wasm/
      // （project.json assets），这里显式指向该地址。删除它的安全性本阶段无法用生产构建与端到端验证确认，保留（spec 保留断言）。
      wasmUrl: new URL('sqlite-wasm/wa-sqlite-async.wasm', document.baseURI).href
    };
    return new AiaoRxAdapterSqlite(db, options);
  });
}
