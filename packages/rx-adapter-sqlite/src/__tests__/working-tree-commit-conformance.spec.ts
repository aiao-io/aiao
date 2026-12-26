/**
 * @fileoverview sqlite（官方 wasm 构建） 后端的提交侧一致性调用点（T043）。
 *
 * @remarks
 * 套件本体在 `@aiao/rx-plugin-working-tree/testing`，六个 v1 后端各有一个这样的文件。**断言一律不写在这里**：
 * 一旦某个后端在本地加一条「它自己的」断言，六份就开始各测各的，而这套套件存在的理由
 * 恰恰是「六个后端对同一组语义给出同一个答案」。这里只负责两件事：造一个已启用的库，
 * 以及在用例之间把它关掉。
 *
 * 库由本包既有的 {@link sqliteOfficialFactory} 建，不另写一份 `new AiaoRx(...)`：连法（VFS / worker /
 * host / 选项）是这个后端的属性，写第二遍就意味着共享套件跑的后端与本包其余测试跑的后端
 * 可以在无人察觉的情况下分岔。工厂交还的是**适配器**，数据库取它的 `rx`。
 *
 * 契约（`suite-context.ts`）要求每次调用都交出一个**全新**实例，所以这里不复用同一个库；
 * 契约没有 teardown 钩子，于是回收落在调用点自己身上——文件级 `afterEach` 在套件内层钩子
 * 之后跑，把本条用例开过的库全部断开。`cleanupAdapter` 无条件调用（它在
 * `AdapterFactory` 上本就是可选成员）：本包今天有没有定义它是会变的，而漏掉它的代价是
 * worker 泄漏到文件结束。
 *
 * **{@link aiaoRxPluginHistory} 与被测插件一起装。** 套件的 §2.2 用 `database.versionManager`
 * 建分支——US-025 把 `VersionManager` 从核心搬进了 `@aiao/rx-plugin-history`，核心上不再有
 * 这个成员。它不是被测对象，只是「新建一条分支」这个动作在今天唯一的入口；工作树的
 * `writeBranchRows` 贡献正是挂在那个动作上，缺了它 §2.2 两条用例拿到的是 `undefined`。
 *
 * **`entities` 里那一个 {@link ConformanceNote} 不是给谁写的**，套件对它一次 `save()` 都不调。
 * 注册它是因为 FR-038：`writeCommit` 会拿每个变更单元的 `namespace` / `entity` 去
 * `schemaManager` 解析目标元数据（要知道哪几列是加密列），解析不到就 fail-closed 地抛。
 * 于是套件里全部单元的身份都取自这个真注册过的实体。捕获侧清单里的另一个实体（声明了
 * `SyncType.QueryCache` 的那个）**不在这里注册**：它会连带要求三个插件与一个远端适配器名，
 * 而提交侧一条断言都用不到它。
 */

import type { AiaoRx, EntityType } from '@aiao/rx';
import type { AdapterCleanupTarget } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import {
  ConformanceBlob,
  ConformanceNote,
  WORKING_TREE_HANDOVER_ENTITIES,
  workingTreeBranchesConformanceSuite,
  workingTreeCommitConformanceSuite,
  workingTreeImportToBranchConformanceSuite,
  workingTreeShallowImportConformanceSuite,
  workingTreeSpecialValuesConformanceSuite,
  workingTreeSwitchWindowConformanceSuite,
  workingTreeUniqueHandoverConformanceSuite,
  workingTreeWritePreconditionsConformanceSuite
} from '@aiao/rx-plugin-working-tree/testing';
import { afterEach } from 'vitest';

import { sqliteOfficialFactory } from './sqlite-official-factory.js';

const opened: AdapterCleanupTarget[] = [];

afterEach(async () => {
  const pending = opened.splice(0);
  for (const adapter of pending) {
    await adapter.rx.disconnectAll();
    await sqliteOfficialFactory.cleanupAdapter?.(adapter);
  }
});

const contextWith = (entities: EntityType[]) => ({
  name: 'sqlite',
  createDatabase: async (): Promise<AiaoRx> => {
    const adapter = await sqliteOfficialFactory.createAdapter<AdapterCleanupTarget>({
      entities,
      plugins: [aiaoRxPluginHistory, aiaoRxPluginWorkingTree]
    });
    opened.push(adapter);
    await adapter.rx.workingTree.enable();
    return adapter.rx;
  }
});

const context = contextWith([ConformanceNote, ConformanceBlob]);

workingTreeCommitConformanceSuite(context);
// 同一个库再问一件事：切分支算完增量之后、切换事务开始之前落进来的写入不丢、不串分支
workingTreeSwitchWindowConformanceSuite(context);
// 同一个库再问：带预期分支与记录基线的写入，落库事务里对不上就整笔拒绝（US-333）
workingTreeWritePreconditionsConformanceSuite(context);
// 同一个库再问：三端共用的分支命令与分支汇总，在真库上与 VersionManager、status() 读回的一致（US-106、US-330）
workingTreeBranchesConformanceSuite(context);
// 同一个库再问：远端提交导入到非激活分支，拉取全程不切换（US-332）
workingTreeImportToBranchConformanceSuite(context);
// 同一个库再问：导入支持已知浅边界（US-329）
workingTreeShallowImportConformanceSuite(context);
// 同一个库再问：bigint 与 binary 列保存、提交、放弃、导入导出、切分支都是原值，旧版本存坏的字节读得回来
workingTreeSpecialValuesConformanceSuite(context);
// 换一组带唯一索引的实体再问：换手进了一个提交，别的设备照样导得进来
workingTreeUniqueHandoverConformanceSuite(contextWith([...WORKING_TREE_HANDOVER_ENTITIES]));
