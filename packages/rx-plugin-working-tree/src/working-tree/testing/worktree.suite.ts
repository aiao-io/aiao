/**
 * @fileoverview `worktreeConformanceSuite` —— 只读检出位一致性套件（US-313）。
 *
 * @remarks
 * 判据只有一条：只读检出位里读到的，与「真的切过去读到的」逐行一致，而主实例一处都没动。
 * 比对去掉 `ENTITY_BOOKKEEPING_FIELDS`：切换写回的行 `updatedAt` 取写入时刻，快照复制的行保留原值。
 *
 * **调用点的义务**（{@link WorktreeConformanceSuiteContext.createDatabase}）：注册
 * {@link WORKTREE_CONFORMANCE_ENTITIES}，装上历史插件与带 `worktrees.adapter` 的工作树插件，
 * `enable()` 之后交回。密钥环由套件自己解锁（{@link WORKTREE_CONFORMANCE_KEY}）。
 * 持久归属的检出位放开之后要能原样再打开（AC10）：这条用例的库来自
 * {@link WorktreeConformanceSuiteContext.createDatabaseWithPersistentSnapshots}，没给就用 `createDatabase`，
 * 那时 `worktrees.adapter` 要造**持久**存储的快照库。快照库开在持久存储上很贵的后端（每个快照库一个 Worker），
 * 平时给内存档、只在这条用例上给持久档。
 *
 * 必填的上下文形状与另外两套相同：六个后端各写三个调用点，形状分叉的话写调用点的人就得逐套件回忆参数。
 *
 * 从提交建分支（US-314 阶段 A）也收在这里：判据同口径——切到新分支读到的，与那次 `commit()` 刚完成时读到的逐行一致。
 * 这套的调用点建得了分支（`SyncType.None`），捕获套件那边建不了。不切换的对比与合并预览（US-312）的真库冒烟同理收在这里。
 *
 * 导入远端提交（US-319）收在这里：两台设备各是一个库，一台提交、导出，另一台经一次 JSON 往返（模拟服务端）导入，
 * 判据是两台设备的提交历史与业务表逐行一致——布尔、日期、JSON 列与多对多中间表都在里面。合并提交由用例自己按
 * 「相对第一父的增量」拼出来，与首个使用方的服务端做的事相同。加密列的信封绑在写下它的那个库的密钥环身份上，
 * 另一台设备解不开：那条路径钉的是「整笔回滚、一个字节都没写」。
 *
 * 可写检出位（US-314 B1.5）同理：`checkouts.add()` 开出来、`mount()` 挂上之后，写捕获进持有分支的工作树、提交进它的历史，
 * 主检出位一处不动；播种出来的、在检出位里写过的，都与「删掉检出位再切过去读到的」逐行一致。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AiaoRx,
  EntityRelationManyToManyMetadata,
  EntityType,
  IAiaoRxPlugin,
  LocalAiaoRxAdapter,
  SwitchVersionActions
} from '@aiao/rx';
import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxReadOnlyError,
  ENTITY_BOOKKEEPING_FIELDS,
  ENTITY_LOCAL_NEW_EVENT,
  getEntityMetadata,
  uuid,
  WorktreeBranchHeldError,
  WorktreeTableSet,
  WorktreeTableSetMismatchError
} from '@aiao/rx';
import { WorktreeUnavailableError } from '../../checkout/worktree-errors.js';
import { holdWorktreeLock, worktreeLockName } from '../../checkout/worktree-locks.js';
import type { WorktreeView } from '../../checkout/worktree-manager.js';
import type { WorktreeTarget } from '../../checkout/worktree-target.js';
import { openActivationRow } from '../../checkout/worktree-writable.js';
import { Worktree } from '../../checkout/worktree.entity.js';
import { computeCommitContentFingerprint } from '../../commit/change-unit.js';
import { CommitErrorCode } from '../../commit/commit-error-codes.js';
import type { CommitExchangeRecord } from '../../commit/commit-exchange.js';
import { CommitForkPoint } from '../../commit/commit-fork-point.entity.js';
import { CommitGraphCorruptedError } from '../../commit/commit-graph-guard.js';
import { Commit } from '../../commit/commit.entity.js';
import { readCommitBranchRef } from '../../commit/list-commits.js';
import { WorkingTreeActivationState } from '../working-tree-activation-state.entity.js';
import type { WorktreeConformanceSuiteContext } from './suite-context.js';
import {
  WORKTREE_CONFORMANCE_ENTITIES,
  WORKTREE_CONFORMANCE_KEY,
  WorktreeConformanceLabel,
  WorktreeConformanceSecret,
  WorktreeConformanceTask
} from './worktree-conformance-entities.js';

/** 套件里另开的那条分支。 */
const FEATURE = 'worktree-feature';

/** 可写检出位里切分支要用到的第三条分支（US-314 B2.2）。 */
const SIDE = 'worktree-side';

/** 两个后端的加密门面都长这样；套件只用解锁与上锁。 */
interface EncryptionCapable {
  readonly encryption: {
    unlock(options: { readonly keyBytes: Uint8Array; readonly idleTimeoutMs: number }): Promise<void>;
    lock(): void;
  };
}

const localAdapterOf = (rx: AiaoRx): Promise<LocalAiaoRxAdapter> => firstValueFrom(rx.localAdapter$);

const encryptionOf = async (rx: AiaoRx): Promise<EncryptionCapable['encryption']> =>
  ((await localAdapterOf(rx)) as unknown as EncryptionCapable).encryption;

/** 比对口径：日期按毫秒，其余原样。 */
const plain = (value: unknown): unknown => (value instanceof Date ? value.toISOString() : value);

/**
 * 一张表的全部行：去掉簿记列，按 id 排序。
 *
 * @param rx - 读哪个实例
 * @param EntityClass - 该实例上的实体类
 */
const rowsOf = async (rx: AiaoRx, EntityClass: EntityType): Promise<Record<string, unknown>[]> => {
  const repository = rx.entityManager.getRepository(EntityClass);
  const entities = await firstValueFrom(repository.findAll({ where: { combinator: 'and', rules: [] } }));
  const fields = [...getEntityMetadata(EntityClass).propertyMap.keys()].filter(
    field => !ENTITY_BOOKKEEPING_FIELDS.includes(field)
  );
  return entities
    .map(entity => Object.fromEntries(fields.map(field => [field, plain(Reflect.get(entity, field))])))
    .sort((left, right) => String(left['id']).localeCompare(String(right['id'])));
};

/** 任务与标签之间的中间表：主实例的 `SchemaManager` 生成的那个类。 */
const labelsJunction = (): EntityType => {
  const relation = getEntityMetadata(WorktreeConformanceTask).relationMap.get('labels');
  const junction = (relation as EntityRelationManyToManyMetadata | undefined)?.junctionEntityType;
  if (!junction) throw new Error('任务的 labels 关系没有中间表：主实例还没初始化');
  return junction;
};

/** 中间表的外键对，排好序：中间表行的 id 与簿记列不是关系的一部分。 */
const junctionPairsOf = async (rx: AiaoRx, Junction: EntityType): Promise<unknown[][]> => {
  const columns = (getEntityMetadata(Junction).foreignKeyColumnNames ?? []).map(column => `"${column}"`).join(', ');
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(`SELECT ${columns} FROM ${executor.tableRef(Junction)} ORDER BY ${columns}`);
    return rows;
  }, false);
};

/** 套件实体的全部表与中间表的外键对；传 `view` 时读只读实例上的对应类。 */
const tablesOf = async (rx: AiaoRx, view?: WorktreeView): Promise<Record<string, unknown[]>> => {
  const resolve = <T extends EntityType>(EntityClass: T): T => (view ? view.entityOf(EntityClass) : EntityClass);
  const tables: Record<string, unknown[]> = {};
  for (const EntityClass of WORKTREE_CONFORMANCE_ENTITIES) {
    tables[getEntityMetadata(EntityClass).name] = await rowsOf(rx, resolve(EntityClass));
  }
  tables['labels'] = await junctionPairsOf(rx, resolve(labelsJunction()));
  return tables;
};

const save = async <T extends EntityType>(
  rx: AiaoRx,
  EntityClass: T,
  fields: Partial<InstanceType<T>>
): Promise<InstanceType<T>> => {
  const entity = rx.entityManager.instantiate(EntityClass);
  Object.assign(entity, fields);
  await entity.save();
  return entity;
};

/** 工作树当前的三个捕获位。 */
const credentialsOf = async (rx: AiaoRx) => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  };
};

const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const result = await rx.workingTree.commit(message, {
    ...(await credentialsOf(rx)),
    authorId: 'worktree-conformance',
    operationId: uuid()
  });
  if (!result.ok) throw new Error(`提交「${message}」没落库：${JSON.stringify(result.conflict)}`);
  return result.commitId;
};

const activeBranchOf = async (rx: AiaoRx): Promise<string | undefined> =>
  (await rx.versionManager.getCurrentBranch())?.id;

/** 库里全部分支的 id，排好序。 */
const branchIdsOf = async (rx: AiaoRx): Promise<string[]> => {
  const branches = await firstValueFrom(
    rx.entityManager.getRepository(AiaoRxBranch).findAll({ where: { combinator: 'and', rules: [] } })
  );
  return branches.map(branch => branch.id).sort();
};

/** 当前分支历史里的提交 id，HEAD 在前。 */
const historyOf = async (rx: AiaoRx): Promise<string[]> =>
  (await rx.workingTree.listCommits()).entries.map(entry => entry.commitId);

/** 两条分支各有提交与未提交变更（AC1 的前置条件）。 */
const seedTwoBranches = async (rx: AiaoRx) => {
  const main = await activeBranchOf(rx);
  if (main === undefined) throw new Error('没有 active 分支');
  const shared = await save(rx, WorktreeConformanceTask, {
    title: '共同',
    done: false,
    priority: 1,
    dueAt: new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 678)),
    meta: { tags: ['a', 'b'] }
  });
  const mainOnly = await save(rx, WorktreeConformanceTask, {
    title: '只在主线',
    priority: null,
    dueAt: null,
    meta: null
  });
  const secret = await save(rx, WorktreeConformanceSecret, { title: '密文', note: '主线的秘密' });
  const sharedLabel = await save(rx, WorktreeConformanceLabel, { name: '共同标签' });
  shared.labels$.add(sharedLabel);
  await shared.save();
  await commitAll(rx, 'base');

  await rx.versionManager.createBranch(FEATURE);
  await rx.versionManager.switchBranch(FEATURE);
  shared.title = '特性改名';
  shared.done = true;
  shared.labels$.remove(sharedLabel);
  await shared.save();
  await mainOnly.remove();
  const featureOnly = await save(rx, WorktreeConformanceTask, {
    title: '只在特性',
    priority: 5,
    meta: { nested: { x: 1 } }
  });
  const featureLabel = await save(rx, WorktreeConformanceLabel, { name: '特性标签' });
  featureOnly.labels$.add(featureLabel, sharedLabel);
  await featureOnly.save();
  secret.note = '特性的秘密';
  await secret.save();
  const featureCommitId = await commitAll(rx, 'feature work');
  // 特性分支上的未提交变更
  featureOnly.priority = 7;
  await featureOnly.save();

  await rx.versionManager.switchBranch(main);
  // 主线上的未提交变更
  shared.priority = 2;
  await shared.save();
  return { main, shared, mainOnly, featureOnly, secret, sharedLabel, featureCommitId };
};

/**
 * 套件实体的全部表在库里的原值：按 id 排序的整行。
 *
 * @remarks
 * 不经实体缓存：写被拒之后，内存里那个实体仍带着没落库的改动，按实体读会把它当成库里的数据。
 */
const storedTablesOf = async (rx: AiaoRx, view?: WorktreeView): Promise<Record<string, unknown[][]>> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const tables: Record<string, unknown[][]> = {};
    for (const EntityClass of [...WORKTREE_CONFORMANCE_ENTITIES, labelsJunction()]) {
      const target = view ? view.entityOf(EntityClass) : EntityClass;
      const { rows } = await executor.query(`SELECT * FROM ${executor.tableRef(target)} ORDER BY "id"`);
      tables[getEntityMetadata(EntityClass).name] = rows;
    }
    return tables;
  }, false);
};

/** 主实例此刻的可见状态：active 分支、工作树、业务表。 */
const mainStateOf = async (rx: AiaoRx) => ({
  branch: await activeBranchOf(rx),
  status: await rx.workingTree.status(),
  tables: await tablesOf(rx)
});

/** 只读实例上的一行任务，供写入用例拿来改。 */
const firstTaskOf = async (view: WorktreeView): Promise<WorktreeConformanceTask> => {
  const ViewTask = view.entityOf(WorktreeConformanceTask);
  const tasks = await firstValueFrom(
    view.rx.entityManager.getRepository(ViewTask).findAll({ where: { combinator: 'and', rules: [] } })
  );
  const task = tasks[0];
  if (!task) throw new Error('只读实例上一行任务都没有');
  return task;
};

/** 一条插入动作：变更日志存储形态，补丁里只放明文列。 */
const insertTaskActions = (id: string): SwitchVersionActions => {
  const { namespace, name } = getEntityMetadata(WorktreeConformanceTask);
  return {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map([[`${namespace}:${name}:${id}`, { patch: { id, title: '越权', done: 0 }, inversePatch: null }]])
  };
};

/** 一张表某一列在库里的原值（加密列即信封）。 */
const storedColumnOf = async (rx: AiaoRx, EntityClass: EntityType, column: string): Promise<unknown[]> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(`SELECT "${column}" FROM ${executor.tableRef(EntityClass)}`);
    return rows.map(row => row[0]);
  }, false);
};

/** 激活态表里的行：主检出位一行，每个可写检出位各一行（US-314 B2.2）。 */
const activationRowIdsOf = async (rx: AiaoRx): Promise<unknown[]> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(
      `SELECT "id" FROM ${executor.tableRef(WorkingTreeActivationState)} ORDER BY "id"`
    );
    return rows.map(row => row[0]);
  }, false);
};

/** 按目录列出现存的可写检出位表集（US-314 B2.6）。 */
const tableSetSuffixesOf = async (rx: AiaoRx): Promise<readonly string[]> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(executor => adapter.listWorktreeTableSetSuffixes!(executor), false);
};

/** 只删一个检出位的登记行：表集、持有键与激活态行都还在，成了孤儿（外部干预、旧版本留下的这类）。 */
const dropRegistryRow = async (rx: AiaoRx, id: string): Promise<void> => {
  const adapter = await localAdapterOf(rx);
  await adapter.transaction(async executor => {
    const worktrees = executor.getRepository(Worktree);
    const records = await worktrees.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
    });
    for (const record of records) await worktrees.remove(record);
  }, false);
};

/** 带建表集钩子的探针插件（US-314 B2.6）：记下每次建表集；指纹与抛不抛错由用例改 */
interface TableSetProbe {
  readonly created: string[];
  fingerprint: string;
  failure: Error | undefined;
}

const useTableSetProbe = (rx: AiaoRx): TableSetProbe => {
  const probe: TableSetProbe = { created: [], fingerprint: 'v1', failure: undefined };
  rx.use((): IAiaoRxPlugin => ({
    name: 'worktreeTableSetProbe',
    install: () => undefined,
    worktreeTableSet: {
      created: async (_executor, tableSet) => {
        probe.created.push(String(tableSet.suffix));
        if (probe.failure) throw probe.failure;
      },
      fingerprint: () => probe.fingerprint
    }
  }));
  return probe;
};

/** 变更日志的行数：开、删检出位都不该多出一行。 */
const changeCountOf = async (rx: AiaoRx): Promise<number> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(`SELECT count(*) FROM ${executor.tableRef(AiaoRxChange)}`);
    return Number(rows[0][0]);
  }, false);
};

/** 拿现读的三个捕获位丢弃整棵工作树（US-320）。 */
const discardAll = async (rx: AiaoRx) => rx.workingTree.discard(await credentialsOf(rx));

/** 拿现读的三个捕获位把工作树恢复到一个提交（US-320）。 */
const restoreTo = async (rx: AiaoRx, commitId: string) => rx.workingTree.restore({ commitId }, await credentialsOf(rx));

/**
 * 在 {@link seedTwoBranches} 铺好的主线上留一批跨实体的未提交改动：改、删、新建、关联增减、改密文。
 *
 * @remarks
 * 「草稿」的全部形状都在里面——插入、修改、删除三种操作，普通表、多对多中间表与加密列三类表。
 * 少一类，discard 的回写在那一类上写错（比如中间表的行没删掉、密文被写成明文）就没有用例会红。
 */
const writeDrafts = async (rx: AiaoRx, seed: Awaited<ReturnType<typeof seedTwoBranches>>): Promise<void> => {
  const { shared, mainOnly, secret, sharedLabel } = seed;
  shared.title = '草稿改名';
  shared.done = true;
  shared.meta = { draft: true };
  shared.labels$.remove(sharedLabel);
  await shared.save();
  await mainOnly.remove();
  const draft = await save(rx, WorktreeConformanceTask, { title: '草稿新建', priority: 8, meta: { draft: 1 } });
  const draftLabel = await save(rx, WorktreeConformanceLabel, { name: '草稿标签' });
  draft.labels$.add(draftLabel, sharedLabel);
  await draft.save();
  secret.note = '草稿里的秘密';
  await secret.save();
};

/** 把一个提交落库的内容指纹改坏：行还在，按内容重算出来的指纹与它对不上。 */
const tamperCommit = async (rx: AiaoRx, commitId: string): Promise<void> => {
  const adapter = await localAdapterOf(rx);
  await adapter.transaction(async executor => {
    const commits = executor.getRepository(Commit);
    const [commit] = await commits.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: commitId }] }
    });
    if (!commit) throw new Error(`库里没有提交 ${commitId}`);
    await commits.update(commit, { contentFingerprint: 'tampered-fingerprint' });
  }, false);
};

/** 一条分支的 HEAD 与健康位，拷成普通对象：两次读交还的是实体缓存里同一个对象，不拷就比不出变化。 */
const branchHealthOf = async (rx: AiaoRx, branchId: string) => {
  const adapter = await localAdapterOf(rx);
  const ref = await adapter.transaction(executor => readCommitBranchRef(executor, branchId), false);
  return { headCommitId: ref.headCommitId, headRevision: ref.headRevision, status: ref.status };
};

/** {@link injectRewriteFailure} 注入的那次失败；判别位用类，不用文案。 */
class InjectedRewriteFailure extends Error {
  constructor() {
    super('注入：回写已经落进业务表，事务提交之前出错');
    this.name = 'InjectedRewriteFailure';
    Object.setPrototypeOf(this, InjectedRewriteFailure.prototype);
  }
}

/**
 * 让下一次 `mergeChanges` 先把回写**真的写进去**、再抛错（US-320 AC4）。
 *
 * @remarks
 * 注入点挑在「写完之后」而不是「写之前」：写之前抛，测的只是「没写就没变化」；写完再抛，业务表里
 * 已经躺着回写的结果，要它回到原样，只能靠回写与条目、revision 同在一笔事务里一起回滚。
 *
 * 换的是适配器实例上的那个方法（捕获层装上的包装）：执行器的 `mergeChanges` 每次都现取
 * `adapter.mergeChanges` 再绑到事务门面上调，替身因此落在真实的写路径上，生产代码里不需要为它开口子。
 */
const injectRewriteFailure = async (rx: AiaoRx): Promise<() => void> => {
  const adapter = await localAdapterOf(rx);
  const original = adapter.mergeChanges;
  const spy = vi.spyOn(adapter, 'mergeChanges').mockImplementationOnce(async function (
    this: unknown,
    ...args: unknown[]
  ): Promise<never> {
    await Reflect.apply(original, this, args);
    throw new InjectedRewriteFailure();
  } as LocalAiaoRxAdapter['mergeChanges']);
  return () => spy.mockRestore();
};

/**
 * 模拟服务端：交换记录经一次 JSON 往返再交出去，时间还原成 `Date`（US-319）。
 *
 * @remarks
 * 首个使用方的线上格式就是 JSON。往返之后指纹仍然对得上，才说明「落库形态的单元就是交换格式」这件事在每个后端上都成立
 * ——`bigint` / `binary` 的包装、加密列的信封、JSON 列里的对象都得原样穿过去。
 */
const viaServer = (records: readonly CommitExchangeRecord[]): CommitExchangeRecord[] =>
  (JSON.parse(JSON.stringify(records)) as (Omit<CommitExchangeRecord, 'createdAt'> & { createdAt: string })[]).map(
    record => ({ ...record, createdAt: new Date(record.createdAt) })
  );

/** 拿现读的三个捕获位导入一批提交（US-319）。 */
const importInto = async (rx: AiaoRx, commits: readonly CommitExchangeRecord[]) =>
  rx.workingTree.importCommits(commits, await credentialsOf(rx));

/** 当前分支的提交历史：与提交身份有关的那几列都在条目上。 */
const commitLogOf = async (rx: AiaoRx) => (await rx.workingTree.listCommits()).entries;

/** `rx_commit` 全表的行数：被拒的导入一个节点都不该写。 */
const commitRowCountOf = async (rx: AiaoRx): Promise<number> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(`SELECT count(*) FROM ${executor.tableRef(Commit)}`);
    return Number(rows[0][0]);
  }, false);
};

/** 被拒的导入前后要逐字相同的东西：原始业务行、提交历史、提交节点数、工作树摘要。 */
const importSnapshotOf = async (rx: AiaoRx) => ({
  stored: await storedTablesOf(rx),
  history: await commitLogOf(rx),
  commits: await commitRowCountOf(rx),
  status: await rx.workingTree.status()
});

/**
 * 在一台设备上铺两次提交：c1 建任务（布尔、整数、日期、JSON 各一列）与标签关联，c2 改名、删行（US-319）。
 *
 * @remarks
 * 多对多关联在这里一次建完：两个库共用同一份实体类，后初始化的那个库会把关系上的中间表类换成它自己的，
 * 所以另一台设备要在这之后才建，这台设备之后也不再动关联。
 *
 * 不碰加密列：信封绑在写下它的那个库的密钥环身份（kid）上，同一份密钥在两个库里也是两个 kid——另一台设备解不开，
 * 那条路径单独一条用例（「加密列的信封来自另一台设备」）。
 */
const seedSharedHistory = async (rx: AiaoRx) => {
  const first = await save(rx, WorktreeConformanceTask, {
    title: '第一条',
    done: false,
    priority: 1,
    dueAt: new Date(Date.UTC(2026, 10, 1, 8, 30)),
    meta: { tags: ['x', 'y'] }
  });
  const second = await save(rx, WorktreeConformanceTask, {
    title: '第二条',
    priority: null,
    dueAt: null,
    meta: null
  });
  const label = await save(rx, WorktreeConformanceLabel, { name: '共享标签' });
  first.labels$.add(label);
  await first.save();
  const c1 = await commitAll(rx, 'c1');
  first.title = '第一条改名';
  first.done = true;
  await first.save();
  await second.remove();
  const c2 = await commitAll(rx, 'c2');
  return { first, c1, c2 };
};

/**
 * 服务端拼出来的合并提交：ChangeSet 是合并结果相对第一父的增量，指纹按内容现算（US-319）。
 *
 * @param parentIds - 第一父在前
 * @param units - 相对第一父的增量
 */
const mergeRecordOf = (parentIds: readonly string[], units: CommitExchangeRecord['units']): CommitExchangeRecord => {
  const message = '合并任务分支';
  const authorId = 'server';
  return {
    commitId: uuid(),
    parentIds,
    kind: 'merge',
    message,
    authorId,
    createdAt: new Date(Date.UTC(2026, 10, 2)),
    contentFingerprint: computeCommitContentFingerprint({ kind: 'merge', parentIds, message, author: authorId, units }),
    units
  };
};

/**
 * 服务端拼出来的一个普通提交：单父，ChangeSet 由服务端给，指纹按内容现算（US-319 前像核对）。
 *
 * @param parentId - 父
 * @param units - 相对父的增量；服务端按哪一份数据算的，前像核对就核对那一份
 */
const serverCommitOf = (parentId: string, units: CommitExchangeRecord['units']): CommitExchangeRecord => {
  const message = '服务端拼的提交';
  const authorId = 'server';
  const parentIds = [parentId];
  return {
    commitId: uuid(),
    parentIds,
    kind: 'normal',
    message,
    authorId,
    createdAt: new Date(Date.UTC(2026, 10, 3)),
    contentFingerprint: computeCommitContentFingerprint({
      kind: 'normal',
      parentIds,
      message,
      author: authorId,
      units
    }),
    units
  };
};

/** 主库里出现过的全部信封：业务表现值，加变更日志里每条补丁的值。 */
const mainEnvelopesOf = async (rx: AiaoRx, column: string): Promise<Set<unknown>> => {
  const envelopes = new Set(await storedColumnOf(rx, WorktreeConformanceSecret, column));
  const adapter = await localAdapterOf(rx);
  const changes = await adapter.transaction(
    executor => executor.getRepository(AiaoRxChange).find({ where: { combinator: 'and', rules: [] } }),
    false
  );
  for (const change of changes) {
    for (const patch of [change.patch, change.inversePatch]) {
      const value = patch?.[column];
      if (value !== undefined && value !== null) envelopes.add(value);
    }
  }
  return envelopes;
};

/**
 * 只读检出位一致性套件
 *
 * @param context - 后端接入点；调用点的义务见文件头
 * @returns 无；直接向当前 `describe` 作用域注册用例
 */
export const worktreeConformanceSuite = (context: WorktreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 只读检出位一致性`, () => {
    let database: AiaoRx;
    const views: WorktreeView[] = [];

    /** 造一个库并解锁密钥环 */
    const prepare = async (create: () => Promise<AiaoRx>): Promise<AiaoRx> => {
      const created = await create();
      await (await encryptionOf(created)).unlock({ keyBytes: WORKTREE_CONFORMANCE_KEY, idleTimeoutMs: 0 });
      return created;
    };

    beforeEach(async () => {
      database = await prepare(context.createDatabase);
    });

    afterEach(async () => {
      for (const view of views.splice(0)) await view.close();
    });

    const open = async (target: string | WorktreeTarget): Promise<WorktreeView> => {
      const view = await database.workingTree.checkouts.open(
        typeof target === 'string' ? { branchId: target } : target
      );
      views.push(view);
      return view;
    };

    describe('分支视图（AC1）', () => {
      it('每张业务表与「切过去读到的数据」逐行一致；active 分支、工作树、业务表都不变', async () => {
        const { main } = await seedTwoBranches(database);
        const before = await mainStateOf(database);

        const view = await open(FEATURE);
        const viewed = await tablesOf(view.rx, view);
        // 特性分支上两条关联、主线上一条：比对不是在两张空表之间做的
        expect(viewed['labels']).toHaveLength(2);
        expect(before.tables['labels']).toHaveLength(1);

        expect(await mainStateOf(database)).toEqual(before);
        expect(before.branch).toBe(main);

        await database.versionManager.switchBranch(FEATURE);
        expect(viewed).toEqual(await tablesOf(database));
      });

      it('打开 active 分支自己：与主实例此刻读到的一致', async () => {
        const { main } = await seedTwoBranches(database);
        const view = await open(main);
        expect(await tablesOf(view.rx, view)).toEqual(await tablesOf(database));
      });

      it('登记表里有这条检出位；关闭后撤销', async () => {
        await seedTwoBranches(database);
        const view = await open(FEATURE);
        const records = await database.workingTree.checkouts.list();
        expect(records.map(record => [record.id, record.branchId, record.state])).toEqual([
          [view.id, FEATURE, 'ready']
        ]);

        await view.close();
        views.splice(views.indexOf(view), 1);
        expect(await database.workingTree.checkouts.list()).toEqual([]);
      });

      it('分支不存在：WorktreeUnavailableError(branch_not_found)，不留登记', async () => {
        const error = await database.workingTree.checkouts.open({ branchId: 'no-such-branch' }).catch(e => e);
        expect(error).toBeInstanceOf(WorktreeUnavailableError);
        expect((error as WorktreeUnavailableError).reason).toBe('branch_not_found');
        expect(await database.workingTree.checkouts.list()).toEqual([]);
      });
    });

    describe('只读（AC2）', () => {
      it('公开写入口抛 AiaoRxReadOnlyError；快照库与主库都不变', async () => {
        await seedTwoBranches(database);
        const before = await mainStateOf(database);
        const view = await open(FEATURE);
        const stored = await storedTablesOf(view.rx, view);
        const ViewTask = view.entityOf(WorktreeConformanceTask);
        const repository = view.rx.entityManager.getRepository(ViewTask);
        const task = await firstTaskOf(view);

        await expect(repository.update(task, { title: '越权' })).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        await expect(repository.remove(task)).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        const created = view.rx.entityManager.instantiate(ViewTask);
        created.title = '越权';
        await expect(repository.create(created)).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        task.title = '越权';
        await expect(task.save()).rejects.toBeInstanceOf(AiaoRxReadOnlyError);

        expect(await storedTablesOf(view.rx, view)).toEqual(stored);
        expect(await mainStateOf(database)).toEqual(before);
      });

      it('适配器层的批量写、raw 写与执行器写都被拒；快照库不变', async () => {
        await seedTwoBranches(database);
        const view = await open(FEATURE);
        const stored = await storedTablesOf(view.rx, view);
        const ViewTask = view.entityOf(WorktreeConformanceTask);
        const adapter = await localAdapterOf(view.rx);
        const { name } = getEntityMetadata(ViewTask);

        await expect(adapter.mergeChanges(insertTaskActions(uuid()))).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        await expect(
          (async () => firstValueFrom(adapter.upsertMany(name, [{ id: uuid(), title: '越权' }])))()
        ).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        await expect((async () => firstValueFrom(adapter.deleteByIds(name, [uuid()])))()).rejects.toBeInstanceOf(
          AiaoRxReadOnlyError
        );

        expect(adapter.rawQuery, '后端没有 rawQuery').toBeDefined();
        const table = await adapter.transaction(async executor => executor.tableRef(ViewTask), false);
        await expect(adapter.rawQuery!(`DELETE FROM ${table}`)).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        // 会话设置能把引擎封印解开（SQLite 系的 `query_only`、PGlite 的只读默认值），raw 入口一律拒
        for (const sql of ['PRAGMA query_only = 0', 'SET SESSION default_transaction_read_only = off']) {
          await expect(adapter.rawQuery!(sql)).rejects.toBeInstanceOf(AiaoRxReadOnlyError);
        }
        // PGlite 能在一条读语句里改会话默认值，raw 门认不出它；改掉之后的事务也得照样只读。
        // SQLite 系没有这个函数，报错即可——结果不论，只看下面的写还拒不拒
        await Promise.allSettled([
          adapter.rawQuery!("SELECT set_config('default_transaction_read_only', 'off', false)")
        ]);
        // 执行器写不经核心写入口，也不经挂载点：只剩引擎封印
        const intruder = view.rx.entityManager.instantiate(ViewTask);
        intruder.title = '越权';
        await expect(adapter.transaction(executor => executor.saveMany([intruder]), false)).rejects.toThrow(
          /read-only|readonly/i
        );

        expect(await storedTablesOf(view.rx, view)).toEqual(stored);
      });
    });

    describe('不污染主实例（AC3）', () => {
      it('只读实例的实体不进主实例的实体缓存', async () => {
        const { shared, mainOnly, featureOnly } = await seedTwoBranches(database);
        const ids = [shared.id, mainOnly.id, featureOnly.id];
        const cachedOf = () => ids.map(id => database.entityManager.getEntityRef(WorktreeConformanceTask, id));
        const cachedBefore = cachedOf();

        const view = await open(FEATURE);
        const ViewTask = view.entityOf(WorktreeConformanceTask);
        const viewTasks = await firstValueFrom(
          view.rx.entityManager.getRepository(ViewTask).findAll({ where: { combinator: 'and', rules: [] } })
        );

        // 主实例缓存里的条目一个都没变：没有新增，也没有被换成只读实例的对象
        cachedOf().forEach((cached, index) => expect(cached).toBe(cachedBefore[index]));
        for (const task of viewTasks) {
          expect(task).toBeInstanceOf(ViewTask);
          expect(database.entityManager.getEntityRef(WorktreeConformanceTask, task.id)).not.toBe(task);
        }
        expect(viewTasks.find(task => task.id === shared.id)?.title).toBe('特性改名');
        expect(shared.title).toBe('共同');
      });

      // 核心系统实体两个实例都登记：静态调用（三端查询 hook 走的就是它）要落到主实例，而不是报多实例
      it('检出位开着时，主实例上系统实体的静态查询照常落到主实例', async () => {
        await seedTwoBranches(database);
        await open(FEATURE);
        const all = { where: { combinator: 'and' as const, rules: [] } };

        const viaStatic = await firstValueFrom(AiaoRxBranch.findAll(all));
        const viaInstance = await firstValueFrom(database.entityManager.getRepository(AiaoRxBranch).findAll(all));

        expect(viaStatic.map(branch => branch.id).sort()).toEqual(viaInstance.map(branch => branch.id).sort());
        expect(viaStatic.map(branch => branch.id)).toContain(FEATURE);
      });

      // 草稿缓存（`@aiao/rx-plugin-workspace`）装在主实例上，只在主实例的 NEW 事件上记新草稿（CREATE / REMOVE 是删草稿），
      // 系统实体与不记日志的实体它不收（US-311）：只读实例上的查询与新建实例不能把业务实体的 NEW 派发到主实例，
      // 否则预览实体会被当成新草稿。只看 NEW：有的后端经变更流派发 CREATE，播种时的那批会晚到，与只读实例无关
      it('只读实例上的查询与实例化不在主实例上派发业务实体的 NEW', async () => {
        await seedTwoBranches(database);
        const business = new Set(
          WORKTREE_CONFORMANCE_ENTITIES.map(EntityClass => {
            const { namespace, name } = getEntityMetadata(EntityClass);
            return `${namespace}:${name}`;
          })
        );
        const seen: string[] = [];
        const record = (event: { readonly entities: readonly { namespace: string; entity: string }[] }) => {
          for (const { namespace, entity } of event.entities) seen.push(`${namespace}:${entity}`);
        };
        const fresh = uuid();
        const seenOnView: string[] = [];
        database.addEventListener(ENTITY_LOCAL_NEW_EVENT, record);
        try {
          const view = await open(FEATURE);
          const ViewTask = view.entityOf(WorktreeConformanceTask);
          const delivered = Promise.withResolvers<void>();
          view.rx.addEventListener(ENTITY_LOCAL_NEW_EVENT, event => {
            for (const { id } of event.entities) {
              seenOnView.push(String(id));
              if (id === fresh) delivered.resolve();
            }
          });
          await firstValueFrom(
            view.rx.entityManager.getRepository(ViewTask).findAll({ where: { combinator: 'and', rules: [] } })
          );
          view.rx.entityManager.instantiate(ViewTask, { id: fresh });
          // 微任务只保证开始派发；有事件事务上下文时还要等 COMMIT 放行。
          await delivered.promise;
        } finally {
          database.removeEventListener(ENTITY_LOCAL_NEW_EVENT, record);
        }

        // 正对照：新建实例那条 NEW 确实派发了，只是落在只读实例自己身上
        expect(seenOnView).toContain(fresh);
        expect(
          seen.filter(key => business.has(key)),
          `主实例收到的 NEW：${seen.join(', ') || '无'}`
        ).toEqual([]);
      });
    });

    describe('加密（AC4）', () => {
      it('快照里每个密文都是主库已有信封的逐字节拷贝；密钥环上锁照样建得出来', async () => {
        const { secret } = await seedTwoBranches(database);
        const envelopes = await mainEnvelopesOf(database, 'note');
        const encryption = await encryptionOf(database);

        encryption.lock();
        const view = await open(FEATURE);
        const copied = await storedColumnOf(view.rx, view.entityOf(WorktreeConformanceSecret), 'note');
        expect(copied.length).toBeGreaterThan(0);
        for (const value of copied) expect(envelopes.has(value), `密文 ${String(value)} 不是主库已有的信封`).toBe(true);

        await encryption.unlock({ keyBytes: WORKTREE_CONFORMANCE_KEY, idleTimeoutMs: 0 });
        const [viewSecret] = await rowsOf(view.rx, view.entityOf(WorktreeConformanceSecret));
        expect(viewSecret).toMatchObject({ id: secret.id, note: '特性的秘密' });
      });
    });

    describe('提交视图（AC6、AC7）', () => {
      it('当前分支上一个可达提交：已跟踪实体与那次 commit() 刚完成时读到的逐行一致', async () => {
        const { shared, mainOnly, secret, sharedLabel } = await seedTwoBranches(database);
        const target = await commitAll(database, '目标提交');
        const atTarget = await tablesOf(database);

        // 目标之后：一次提交改名、新建、改密文、删关联、删行，再留一批未提交变更
        shared.title = '目标之后改名';
        shared.labels$.remove(sharedLabel);
        await shared.save();
        const later = await save(database, WorktreeConformanceTask, { title: '目标之后新建', priority: 3 });
        secret.note = '目标之后的秘密';
        await secret.save();
        await mainOnly.remove();
        await commitAll(database, '目标之后');
        later.priority = 9;
        await later.save();
        shared.done = true;
        await shared.save();
        const before = await mainStateOf(database);

        const view = await open({ commitId: target });

        expect(await tablesOf(view.rx, view)).toEqual(atTarget);
        expect(await mainStateOf(database)).toEqual(before);
        expect((await database.workingTree.checkouts.list()).map(record => [record.kind, record.commitId])).toEqual([
          ['commit', target]
        ]);
      });

      it('不在当前分支 HEAD 可达父链上的提交：unreachable_target，与 restore 同口径', async () => {
        const { featureCommitId } = await seedTwoBranches(database);

        const error = await database.workingTree.checkouts.open({ commitId: featureCommitId }).catch(e => e);
        expect(error).toBeInstanceOf(WorktreeUnavailableError);
        expect((error as WorktreeUnavailableError).reason).toBe('unreachable_target');
        const restored = await database.workingTree.restore(
          { commitId: featureCommitId },
          await credentialsOf(database)
        );
        expect(restored).toMatchObject({ ok: false });
        expect(await database.workingTree.checkouts.list()).toEqual([]);
      });

      it('有进行中的恢复：restoring_working_tree', async () => {
        await seedTwoBranches(database);
        const first = await commitAll(database, '第一');
        const latest = await save(database, WorktreeConformanceTask, { title: '第二' });
        expect(latest.id).toBeDefined();
        await commitAll(database, '第二');
        const restored = await database.workingTree.restore({ commitId: first }, await credentialsOf(database));
        expect(restored).toMatchObject({ ok: true });

        const error = await database.workingTree.checkouts.open({ commitId: first }).catch(e => e);
        expect((error as WorktreeUnavailableError).reason).toBe('restoring_working_tree');
      });
    });

    describe('对比与合并预览（US-312，真库冒烟）', () => {
      // 两者的区间查询（`id > 起点 AND id <= 终点 AND revertChangeId = null`）在每个后端的规则引擎上各翻译一遍。
      // 判据是「切过去读到的」与「合并真正落的」；只比任务的标题与存在性——补丁不解码，布尔、日期、加密列各后端存法不同
      it('compareBranches 列出的任务与切过去读到的一致；previewMerge 的条目就是随后 mergeBranch 落的', async () => {
        const { main } = await seedTwoBranches(database);
        const taskName = getEntityMetadata(WorktreeConformanceTask).name;
        const titles = async (): Promise<Map<string, unknown>> =>
          new Map((await rowsOf(database, WorktreeConformanceTask)).map(row => [String(row['id']), row['title']]));
        const titleOf = (patch: Record<string, unknown> | null): unknown => patch?.['title'];
        const onMain = await titles();
        await database.versionManager.switchBranch(FEATURE);
        const onFeature = await titles();
        await database.versionManager.switchBranch(main);

        const compared = (await database.versionManager.compareBranches(main, FEATURE)).entries.filter(
          entry => entry.entity === taskName
        );
        const idsOf = (operation: string) =>
          compared
            .filter(entry => entry.operation === operation)
            .map(entry => String(entry.entityId))
            .sort();
        expect(idsOf('INSERT')).toEqual([...onFeature.keys()].filter(id => !onMain.has(id)).sort());
        expect(idsOf('DELETE')).toEqual([...onMain.keys()].filter(id => !onFeature.has(id)).sort());
        const retitled = compared.filter(entry => entry.operation === 'UPDATE' && titleOf(entry.patch) !== undefined);
        expect(retitled.map(entry => String(entry.entityId)).sort()).toEqual(
          [...onFeature]
            .filter(([id, title]) => onMain.has(id) && onMain.get(id) !== title)
            .map(([id]) => id)
            .sort()
        );
        for (const entry of retitled) {
          expect([titleOf(entry.patch), titleOf(entry.inversePatch)]).toEqual([
            onFeature.get(String(entry.entityId)),
            onMain.get(String(entry.entityId))
          ]);
        }

        // 合并的结果进工作树：先把主线的未提交改动提交掉，合并落的就只有源分支那一份
        await commitAll(database, '合并之前');
        const preview = await database.versionManager.previewMerge(FEATURE);
        const merged = await database.versionManager.mergeBranch(FEATURE);
        expect(merged.merged).toBe(preview.merged);
        const afterMerge = await titles();
        const previewed = preview.entries.filter(entry => entry.entity === taskName);
        for (const entry of previewed) {
          const id = String(entry.entityId);
          if (entry.operation === 'DELETE') expect(afterMerge.has(id)).toBe(false);
          else if (titleOf(entry.patch) !== undefined) expect(afterMerge.get(id)).toBe(titleOf(entry.patch));
          else expect(afterMerge.has(id)).toBe(true);
        }
        for (const [id, title] of onMain) {
          if (!previewed.some(entry => String(entry.entityId) === id)) expect(afterMerge.get(id)).toBe(title);
        }
      });
    });

    describe('从提交建分支（US-314 AC1）', () => {
      it('切到新分支逐行等于那次 commit() 刚完成时；HEAD 就是那个提交、工作树干净；原分支一格不动', async () => {
        const { main, shared, mainOnly, secret, sharedLabel } = await seedTwoBranches(database);
        const target = await commitAll(database, '目标提交');
        const atTarget = await tablesOf(database);

        // 目标之后：一次提交改名、新建、改密文、删关联、删行，再留一批未提交变更
        shared.title = '目标之后改名';
        shared.labels$.remove(sharedLabel);
        await shared.save();
        const later = await save(database, WorktreeConformanceTask, { title: '目标之后新建', priority: 3 });
        secret.note = '目标之后的秘密';
        await secret.save();
        await mainOnly.remove();
        await commitAll(database, '目标之后');
        later.priority = 9;
        await later.save();
        const before = await mainStateOf(database);
        const mainHistory = await historyOf(database);

        await expect(database.workingTree.checkBranchFromCommit(target)).resolves.toEqual({ ok: true });
        const created = await database.workingTree.createBranchFromCommit('from-target', target);

        expect(created).toMatchObject({ ok: true, branch: { id: 'from-target', parentId: main, activated: false } });
        expect(await mainStateOf(database)).toEqual(before);

        await database.versionManager.switchBranch('from-target');
        expect(await tablesOf(database)).toEqual(atTarget);
        expect((await database.workingTree.status()).entryCount).toBe(0);
        // 与原分支共享那个提交之前的历史，不是一个从零开始的分支基线
        expect(await historyOf(database)).toEqual(mainHistory.slice(mainHistory.indexOf(target)));

        await database.versionManager.switchBranch(main);
        expect(await tablesOf(database)).toEqual(before.tables);
        expect((await database.workingTree.status()).entryCount).toBe(before.status.entryCount);

        await database.versionManager.switchBranch('from-target');
        expect(await tablesOf(database)).toEqual(atTarget);
      });

      it('从继承段上的提交建：在特性分支上挑主线的提交，新分支挂在主线上', async () => {
        const main = await activeBranchOf(database);
        const task = await save(database, WorktreeConformanceTask, { title: '主线', priority: 1 });
        const base = await commitAll(database, 'base');
        const atBase = await tablesOf(database);
        await database.versionManager.createBranch(FEATURE);
        await database.versionManager.switchBranch(FEATURE);
        task.title = '特性改名';
        await task.save();
        await save(database, WorktreeConformanceTask, { title: '只在特性' });
        await commitAll(database, 'feature work');

        const created = await database.workingTree.createBranchFromCommit('from-base', base);

        expect(created).toMatchObject({ ok: true, branch: { parentId: main } });
        await database.versionManager.switchBranch('from-base');
        expect(await tablesOf(database)).toEqual(atBase);
      });

      it('从启用时写下的基线建：数据是启用那一刻的', async () => {
        const atEnable = await tablesOf(database);
        await save(database, WorktreeConformanceTask, { title: '启用之后' });
        await commitAll(database, '启用之后');
        const baseline = (await database.workingTree.listCommits()).entries.find(entry => entry.kind === 'baseline');
        if (!baseline) throw new Error('当前分支的历史里没有启用基线');

        await expect(
          database.workingTree.createBranchFromCommit('from-baseline', baseline.commitId)
        ).resolves.toMatchObject({ ok: true });
        await database.versionManager.switchBranch('from-baseline');
        expect(await tablesOf(database)).toEqual(atEnable);
      });

      it('提交之后撤销过它里面的变更：history_rewritten，不建分支；撤销提交之后的改动不受影响', async () => {
        const task = await save(database, WorktreeConformanceTask, { title: '第一' });
        const first = await commitAll(database, '第一');
        task.title = '提交之后';
        await task.save();

        // 撤的是提交之后那一笔，不在新分支要继承的那段里
        await database.versionManager.history().undo();
        await expect(database.workingTree.checkBranchFromCommit(first)).resolves.toEqual({ ok: true });

        // 再撤就撤到了那个提交里面
        await database.versionManager.history().undo();
        await expect(database.workingTree.checkBranchFromCommit(first)).resolves.toEqual({
          ok: false,
          reason: 'history_rewritten'
        });
        const branches = await branchIdsOf(database);
        await expect(database.workingTree.createBranchFromCommit('rewritten', first)).resolves.toEqual({
          ok: false,
          reason: 'history_rewritten'
        });
        expect(await branchIdsOf(database)).toEqual(branches);
      });

      describe('提交时所在的分支后来被删了，提交还在别的分支的历史里', () => {
        /**
         * 在特性分支上提交 c1、c2，导入主线（快进），主线再往前走一段，然后删掉特性分支。
         * 分叉点记的是提交时所在的分支，此后它指向一条不存在的分支。
         */
        const seedRemovedBranch = async () => {
          const main = await activeBranchOf(database);
          if (main === undefined) throw new Error('没有 active 分支');
          const task = await save(database, WorktreeConformanceTask, {
            title: '主线',
            priority: 1,
            dueAt: new Date('2026-01-02T03:04:05.000Z'),
            meta: { from: 'main' }
          });
          const dropped = await save(database, WorktreeConformanceTask, { title: '会被删掉', done: true });
          const secret = await save(database, WorktreeConformanceSecret, { title: '密文', note: '主线的秘密' });
          const label = await save(database, WorktreeConformanceLabel, { name: '标签' });
          const base = await commitAll(database, 'base');
          await database.versionManager.createBranch(FEATURE);
          await database.versionManager.switchBranch(FEATURE);
          task.title = 'c1 改名';
          task.done = true;
          task.labels$.add(label);
          await task.save();
          await save(database, WorktreeConformanceTask, { title: 'c1 新建', priority: 5 });
          const c1 = await commitAll(database, 'c1');
          const atC1 = await tablesOf(database);
          task.title = 'c2 改名';
          task.meta = { from: 'c2' };
          await task.save();
          await dropped.remove();
          const c2 = await commitAll(database, 'c2');
          const atC2 = await tablesOf(database);
          const { commits } = await database.workingTree.exportCommits({ afterCommitId: base });

          await database.versionManager.switchBranch(main);
          expect(await importInto(database, commits)).toMatchObject({ ok: true, headCommitId: c2 });
          return { base, commits, main, task, secret, c1, c2, atC1, atC2 };
        };

        /** 主线在导入之后又提交两次（后一次只改密文），再留一条没提交的改动 */
        const moveMainOn = async (task: WorktreeConformanceTask, secret: WorktreeConformanceSecret) => {
          task.title = '主线后来改名';
          await task.save();
          await commitAll(database, '主线后来');
          secret.note = '主线后来的秘密';
          await secret.save();
          await commitAll(database, '主线只改密文');
          task.priority = 9;
          await task.save();
        };

        const expectBranchHolds = async (branchId: string, commitId: string, tables: unknown) => {
          const before = await activeBranchOf(database);
          if (before === undefined) throw new Error('没有 active 分支');
          await expect(database.workingTree.checkBranchFromCommit(commitId)).resolves.toEqual({ ok: true });
          expect(await database.workingTree.createBranchFromCommit(branchId, commitId)).toMatchObject({ ok: true });
          await database.versionManager.switchBranch(branchId);
          expect(await tablesOf(database)).toEqual(tables);
          expect((await database.workingTree.status()).entryCount).toBe(0);
          expect((await historyOf(database))[0]).toBe(commitId);
          await database.versionManager.switchBranch(before);
        };

        it('仍能从它建分支：读到的是那次提交的数据，主线一格不动', async () => {
          const { task, secret, c1, c2, atC1, atC2 } = await seedRemovedBranch();
          await moveMainOn(task, secret);
          await database.versionManager.removeBranch(FEATURE);
          const before = await mainStateOf(database);

          await expectBranchHolds('from-c1', c1, atC1);
          await expectBranchHolds('from-c2', c2, atC2);
          expect(await tablesOf(database)).toEqual(before.tables);
          expect((await database.workingTree.status()).entryCount).toBe(before.status.entryCount);
        });

        it('同名分支重建过：不会落到新的那条同名分支上，读到的仍是那次提交的数据', async () => {
          const { main, c1, atC1 } = await seedRemovedBranch();
          await database.versionManager.removeBranch(FEATURE);
          await database.versionManager.createBranch(FEATURE);
          await database.versionManager.switchBranch(FEATURE);
          await save(database, WorktreeConformanceTask, { title: '新的同名分支上的' });
          await commitAll(database, '新的同名分支');
          await database.versionManager.switchBranch(main);

          await expectBranchHolds('from-c1', c1, atC1);
        });

        it('主线上撤销过导入进来的变更：对不上那次提交的数据，拒绝而不是建出错的分支；重做之后又能建', async () => {
          const { c1, atC1 } = await seedRemovedBranch();
          await database.versionManager.removeBranch(FEATURE);
          await database.versionManager.history().undo();
          const branches = await branchIdsOf(database);

          await expect(database.workingTree.createBranchFromCommit('undone', c1)).resolves.toEqual({
            ok: false,
            reason: 'history_rewritten'
          });
          expect(await branchIdsOf(database)).toEqual(branches);

          await database.versionManager.history().redo();
          await expectBranchHolds('redone', c1, atC1);
        });

        it('它之后导入进来的提交改过加密列：判不出密文是不是同一份，拒绝；不在它之后的照常能建', async () => {
          const { main, c2, secret } = await seedRemovedBranch();
          await database.versionManager.switchBranch(FEATURE);
          secret.note = 'c3 的秘密';
          await secret.save();
          const c3 = await commitAll(database, 'c3');
          const atC3 = await tablesOf(database);
          const { commits } = await database.workingTree.exportCommits({ afterCommitId: c2 });
          await database.versionManager.switchBranch(main);
          expect(await importInto(database, commits)).toMatchObject({ ok: true, headCommitId: c3 });
          await database.versionManager.removeBranch(FEATURE);

          await expectBranchHolds('from-c3', c3, atC3);
          await expect(database.workingTree.createBranchFromCommit('from-c2', c2)).resolves.toEqual({
            ok: false,
            reason: 'fork_point_unknown'
          });
        });

        it('又把这个提交导入到另一条分支：分叉点改指到那条分支上，不沿用指空的旧记录', async () => {
          const { base, commits, main, c1, atC1 } = await seedRemovedBranch();
          await database.versionManager.removeBranch(FEATURE);
          await database.workingTree.createBranchFromCommit('other', base);
          await database.versionManager.switchBranch('other');
          expect(await importInto(database, commits)).toMatchObject({ ok: true });

          expect(await database.workingTree.createBranchFromCommit('from-other', c1)).toMatchObject({
            ok: true,
            branch: { parentId: 'other' }
          });
          await database.versionManager.switchBranch('from-other');
          expect(await tablesOf(database)).toEqual(atC1);
          await database.versionManager.switchBranch(main);
          expect(await database.workingTree.checkBranchFromCommit(c1)).toEqual({ ok: true });
        });
      });

      it('不可达：unreachable_target；没有分叉点记录：fork_point_unknown；重名与 createBranch 同文案；都不建分支', async () => {
        const { featureCommitId } = await seedTwoBranches(database);
        const target = await commitAll(database, '目标提交');
        const branches = await branchIdsOf(database);

        await expect(database.workingTree.createBranchFromCommit('unreachable', featureCommitId)).resolves.toEqual({
          ok: false,
          reason: 'unreachable_target'
        });
        await expect(database.workingTree.createBranchFromCommit(FEATURE, target)).rejects.toThrow(
          `Branch id (${FEATURE}) already exists`
        );

        // 分叉点表出现之前的提交没有这一行
        const adapter = await localAdapterOf(database);
        await adapter.transaction(async executor => {
          const rows = await executor
            .getRepository(CommitForkPoint)
            .find({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: target }] } });
          await executor.removeMany(rows);
        });
        await expect(database.workingTree.checkBranchFromCommit(target)).resolves.toEqual({
          ok: false,
          reason: 'fork_point_unknown'
        });
        await expect(database.workingTree.createBranchFromCommit('old-commit', target)).resolves.toEqual({
          ok: false,
          reason: 'fork_point_unknown'
        });
        expect(await branchIdsOf(database)).toEqual(branches);
      });
    });

    // US-320：discard / restore 连业务表一起改。判据与上面两组同一把尺子——「那次 commit() 刚完成时读到的」
    // 与「切过去读到的」：前者说明回写对了，后者说明变更日志跟着回写走了（切分支按日志撤投影、按日志重放）。
    describe('放弃与恢复回写业务表（US-320）', () => {
      it('discard()：跨实体的插入、修改与删除逐行回到 HEAD；工作树 clean，修订号推进一格，HEAD 与历史不动', async () => {
        const seed = await seedTwoBranches(database);
        await commitAll(database, 'HEAD');
        const atHead = await tablesOf(database);
        const history = await historyOf(database);
        await writeDrafts(database, seed);
        const dirty = await database.workingTree.status();
        expect(await tablesOf(database)).not.toEqual(atHead);

        const result = await discardAll(database);

        expect(result).toEqual({
          ok: true,
          discardedCount: dirty.entryCount,
          workingTreeRevision: dirty.workingTreeRevision + 1
        });
        // 逐行等于 HEAD：普通表、多对多中间表与加密列（解锁后读到的明文）一起比
        expect(await tablesOf(database)).toEqual(atHead);
        expect(await database.workingTree.status()).toMatchObject({
          clean: true,
          entryCount: 0,
          headRevision: dirty.headRevision,
          workingTreeRevision: dirty.workingTreeRevision + 1,
          restoring: false
        });
        expect(await historyOf(database)).toEqual(history);
      });

      it('discard()：clean 时仍是 no-op——不写业务表、不写变更日志，修订号不涨', async () => {
        await seedTwoBranches(database);
        await commitAll(database, 'HEAD');
        const stored = await storedTablesOf(database);
        const changes = await changeCountOf(database);
        const before = await database.workingTree.status();

        const result = await discardAll(database);

        expect(result).toEqual({ ok: true, discardedCount: 0, workingTreeRevision: before.workingTreeRevision });
        // 原始行（含审计时间）与变更日志的行数都不变：哪怕「照样回写一遍同样的值」也会推 updatedAt、记一行日志
        expect(await storedTablesOf(database)).toEqual(stored);
        expect(await changeCountOf(database)).toBe(changes);
        expect(await database.workingTree.status()).toEqual(before);
      });

      it('restore()：业务表等于所选提交的数据，差异计为未提交改动；HEAD 不动、历史不删，提交之后 HEAD 就是那份数据', async () => {
        const { shared, mainOnly, secret, sharedLabel } = await seedTwoBranches(database);
        const target = await commitAll(database, '目标提交');
        const atTarget = await tablesOf(database);
        // 目标之后：一次提交改名、新建、改密文、删关联、删行
        shared.title = '目标之后改名';
        shared.labels$.remove(sharedLabel);
        await shared.save();
        await save(database, WorktreeConformanceTask, { title: '目标之后新建', priority: 3 });
        secret.note = '目标之后的秘密';
        await secret.save();
        await mainOnly.remove();
        await commitAll(database, '目标之后');
        const history = await historyOf(database);
        const before = await database.workingTree.status();

        const result = await restoreTo(database, target);

        expect(result).toMatchObject({ ok: true });
        expect(await tablesOf(database)).toEqual(atTarget);
        const restoring = await database.workingTree.status();
        expect(restoring).toMatchObject({
          clean: false,
          restoring: true,
          conflicted: false,
          headRevision: before.headRevision,
          workingTreeRevision: before.workingTreeRevision + 1
        });
        expect(restoring.entryCount).toBe(result.ok ? result.restoredCount : -1);
        expect(await historyOf(database)).toEqual(history);

        // 差异计为未提交改动：提交的正是那批差异，新 HEAD 的数据就是目标的数据，旧节点一个不少
        const restoredCommit = await commitAll(database, '恢复目标提交');
        expect(await tablesOf(database)).toEqual(atTarget);
        expect(await historyOf(database)).toEqual([restoredCommit, ...history]);
        expect(await database.workingTree.status()).toMatchObject({ clean: true, restoring: false });
      });

      it('restore() 之后 discard()：业务表回到 HEAD，恢复会话一并清除', async () => {
        const { shared } = await seedTwoBranches(database);
        const target = await commitAll(database, '目标提交');
        shared.title = '目标之后改名';
        await shared.save();
        await save(database, WorktreeConformanceTask, { title: '目标之后新建', priority: 3 });
        await commitAll(database, '目标之后');
        const atHead = await tablesOf(database);
        await restoreTo(database, target);

        const result = await discardAll(database);

        expect(result).toMatchObject({ ok: true });
        expect(await tablesOf(database)).toEqual(atHead);
        expect(await database.workingTree.status()).toMatchObject({ clean: true, restoring: false, conflicted: false });
        expect(await database.workingTree.restoreSession()).toBeNull();
      });

      it('切分支往返：discard / restore 之后切走再切回，读到的仍是回写之后的数据', async () => {
        const seed = await seedTwoBranches(database);
        const { main } = seed;
        const target = await commitAll(database, '目标提交');
        const atTarget = await tablesOf(database);
        seed.shared.title = '目标之后改名';
        await seed.shared.save();
        await commitAll(database, 'HEAD');
        const atHead = await tablesOf(database);
        await database.versionManager.switchBranch(FEATURE);
        const onFeature = await tablesOf(database);
        await database.versionManager.switchBranch(main);

        // discard：回写进了变更日志，切走时一并撤掉、切回时一并重放——触发器关着写的话，切回来时日志里
        // 只有那批被丢掉的编辑，它们会被原样重放回业务表，而工作树报 clean
        await writeDrafts(database, seed);
        await discardAll(database);
        await database.versionManager.switchBranch(FEATURE);
        expect(await tablesOf(database)).toEqual(onFeature);
        await database.versionManager.switchBranch(main);
        expect(await tablesOf(database)).toEqual(atHead);
        expect((await database.workingTree.status()).clean).toBe(true);

        // restore：恢复出来的数据与它的条目一起跟着分支走
        await restoreTo(database, target);
        await database.versionManager.switchBranch(FEATURE);
        expect(await tablesOf(database)).toEqual(onFeature);
        await database.versionManager.switchBranch(main);
        expect(await tablesOf(database)).toEqual(atTarget);
        expect(await database.workingTree.status()).toMatchObject({ clean: false, restoring: true });
      });

      it('撤销一次 discard()：草稿回到业务表、重新进工作树；再丢一次又回到 HEAD', async () => {
        const seed = await seedTwoBranches(database);
        await commitAll(database, 'HEAD');
        const atHead = await tablesOf(database);
        await writeDrafts(database, seed);
        const atDraft = await tablesOf(database);
        const dirty = await database.workingTree.status();
        const history = database.versionManager.history();
        const undoable = await firstValueFrom(history.undoCount$);
        await discardAll(database);
        // 撤销栈按变更事件异步刷新：等丢弃那一步进了栈再撤，否则撤掉的是最后一笔草稿
        await expect.poll(() => firstValueFrom(history.undoCount$)).toBeGreaterThan(undoable);

        await history.undo();

        // 回写开着触发器进了变更日志，整次丢弃是撤销栈上的一步；撤销它落回的改动经撤销入口重新捕获成条目
        expect(await tablesOf(database)).toEqual(atDraft);
        expect(await database.workingTree.status()).toMatchObject({ clean: false, entryCount: dirty.entryCount });
        await discardAll(database);
        expect(await tablesOf(database)).toEqual(atHead);
        expect((await database.workingTree.status()).clean).toBe(true);
      });

      it('discard() 回写之后、事务提交之前出错：业务表、工作树条目与修订号都回到操作前（AC4）', async () => {
        const seed = await seedTwoBranches(database);
        await commitAll(database, 'HEAD');
        await writeDrafts(database, seed);
        const stored = await storedTablesOf(database);
        const status = await database.workingTree.status();
        const diff = await database.workingTree.diff();
        const restore = await injectRewriteFailure(database);

        const failed = await discardAll(database).catch((error: unknown) => error);
        restore();

        expect(failed).toBeInstanceOf(InjectedRewriteFailure);
        // 读原始行而不是经实体缓存：失败之前那次回写已经把缓存里的实体改成了 HEAD 的值
        expect(await storedTablesOf(database)).toEqual(stored);
        expect(await database.workingTree.status()).toEqual(status);
        expect(await database.workingTree.diff()).toEqual(diff);
      });

      it('restore() 回写之后、事务提交之前出错：业务表、工作树与修订号都回到操作前，不留会话（AC4）', async () => {
        const { shared } = await seedTwoBranches(database);
        const target = await commitAll(database, '目标提交');
        shared.title = '目标之后改名';
        await shared.save();
        await commitAll(database, '目标之后');
        const stored = await storedTablesOf(database);
        const status = await database.workingTree.status();
        const restore = await injectRewriteFailure(database);

        const failed = await restoreTo(database, target).catch((error: unknown) => error);
        restore();

        expect(failed).toBeInstanceOf(InjectedRewriteFailure);
        expect(await storedTablesOf(database)).toEqual(stored);
        expect(await database.workingTree.status()).toEqual(status);
        expect(await database.workingTree.restoreSession()).toBeNull();
      });

      it('restore()：目标健康、更早的祖先损坏时拒绝——不建会话、不改数据，分支落成 corrupted_read_only', async () => {
        const { main, shared } = await seedTwoBranches(database);
        const ancestor = await commitAll(database, '会被改坏的祖先');
        shared.title = '目标的标题';
        await shared.save();
        const target = await commitAll(database, '健康的目标');
        shared.title = 'HEAD 的标题';
        await shared.save();
        const head = await commitAll(database, 'HEAD');
        await tamperCommit(database, ancestor);
        const stored = await storedTablesOf(database);
        const status = await database.workingTree.status();
        const history = await historyOf(database);
        const health = await branchHealthOf(database, main);
        expect(health).toEqual({ headCommitId: head, headRevision: status.headRevision, status: 'ok' });

        const rejected = await restoreTo(database, target).catch((error: unknown) => error);

        // 从 HEAD 逆着重放到目标用不到那个祖先：只校验重放路径的实现会照常恢复成功
        expect(rejected).toBeInstanceOf(CommitGraphCorruptedError);
        expect(rejected).toMatchObject({
          code: CommitErrorCode.commit_graph_corrupted,
          reason: 'fingerprint_mismatch',
          commitId: ancestor
        });
        expect(await storedTablesOf(database)).toEqual(stored);
        expect(await database.workingTree.status()).toEqual(status);
        expect(await database.workingTree.restoreSession()).toBeNull();
        expect(await historyOf(database)).toEqual(history);
        // 标记写在另一笔事务里：跟着被拒的恢复一起回滚的话，这里读到的仍是 ok
        expect(await branchHealthOf(database, main)).toEqual({ ...health, status: 'corrupted_read_only' });

        const again = await restoreTo(database, target).catch((error: unknown) => error);

        expect(again).toMatchObject({
          code: CommitErrorCode.commit_graph_corrupted,
          reason: 'branch_marked_corrupted'
        });
        expect(await storedTablesOf(database)).toEqual(stored);
      });
    });

    // US-319：两台设备，一台提交、导出，另一台经服务端（一次 JSON 往返）导入。判据是两台设备的提交历史与业务表逐行一致
    describe('导入远端提交（US-319）', () => {
      it('空分支导入整条链：提交身份与指纹逐字相同，业务表等于链末，工作树 clean（AC#1）', async () => {
        const { c2 } = await seedSharedHistory(database);
        const exported = await database.workingTree.exportCommits();
        const device = await prepare(context.createDatabase);

        const result = await importInto(device, viaServer(exported.commits));

        // 链从另一台设备的根开始：本机启用时写下的那个基线被换掉，它下面压着的业务表本来就是空的
        expect(result).toMatchObject({
          ok: true,
          headCommitId: c2,
          importedCount: exported.commits.length,
          appliedCount: exported.commits.length
        });
        // id、父链、种类、作者、消息、时间逐字相同；指纹与单元由导出侧再交一遍来比
        expect(await commitLogOf(device)).toEqual(await commitLogOf(database));
        expect((await device.workingTree.exportCommits()).commits).toEqual(exported.commits);
        expect(await tablesOf(device)).toEqual(await tablesOf(database));
        expect(await device.workingTree.status()).toMatchObject({ clean: true, entryCount: 0, restoring: false });
      });

      it('从当前头延续：分支头快进，listCommits 的顺序与父链一致；之后本地 commit() 以导入的头为父（AC#2 / AC#7）', async () => {
        const { first, c2 } = await seedSharedHistory(database);
        const device = await prepare(context.createDatabase);
        await importInto(device, viaServer((await database.workingTree.exportCommits()).commits));
        first.priority = 5;
        await first.save();
        const c3 = await commitAll(database, 'c3');
        const next = await database.workingTree.exportCommits({ afterCommitId: c2 });
        expect(next.commits.map(record => record.commitId)).toEqual([c3]);
        const before = await device.workingTree.status();

        const result = await importInto(device, viaServer(next.commits));

        expect(result).toEqual({
          ok: true,
          headCommitId: c3,
          headRevision: before.headRevision + 1,
          importedCount: 1,
          appliedCount: 1
        });
        const history = await commitLogOf(device);
        expect(history).toEqual(await commitLogOf(database));
        for (const [index, entry] of history.slice(0, -1).entries()) {
          expect(entry.firstParentId).toBe(history[index + 1].commitId);
        }
        expect(await tablesOf(device)).toEqual(await tablesOf(database));
        expect((await device.workingTree.status()).clean).toBe(true);

        // AC#7：本地继续编辑、提交——父是导入的头，明细只有本地这一处，作者是本次提交者
        const local = await save(device, WorktreeConformanceTask, {
          title: '设备上新建',
          priority: 2,
          dueAt: null,
          meta: null
        });
        const localCommit = await commitAll(device, '设备上的本地提交');
        expect((await commitLogOf(device))[0]).toMatchObject({
          commitId: localCommit,
          parentIds: [c3],
          kind: 'normal',
          authorId: 'worktree-conformance'
        });
        const changes = await device.workingTree.commitChanges(localCommit);
        expect(changes.entries.map(entry => [entry.entity, entry.entityId, entry.operation])).toEqual([
          [getEntityMetadata(WorktreeConformanceTask).name, local.id, 'insert']
        ]);
      });

      it('工作树脏、链首的父不是当前头：拒绝，提交与业务数据一个字节都不写（AC#3）', async () => {
        const { first, c2 } = await seedSharedHistory(database);
        const device = await prepare(context.createDatabase);
        await importInto(device, viaServer((await database.workingTree.exportCommits()).commits));
        first.priority = 7;
        await first.save();
        await commitAll(database, 'c3');
        const batch = viaServer((await database.workingTree.exportCommits({ afterCommitId: c2 })).commits);

        await save(device, WorktreeConformanceTask, {
          title: '设备上没提交的草稿',
          priority: 1,
          dueAt: null,
          meta: null
        });
        const dirty = await importSnapshotOf(device);
        expect(await importInto(device, batch)).toEqual({ ok: false, reason: 'dirty_working_tree' });
        expect(await importSnapshotOf(device)).toEqual(dirty);

        // 草稿提交掉：本机多了一个服务端不知道的提交，批次链首的父（c2）不再是本机的头
        const localHead = await commitAll(device, '设备上的本地提交');
        const diverged = await importSnapshotOf(device);
        expect(await importInto(device, batch)).toEqual({
          ok: false,
          reason: 'not_fast_forward',
          headCommitId: localHead
        });
        expect(await importSnapshotOf(device)).toEqual(diverged);
      });

      it('某个提交的指纹与内容不符：整批拒绝，不写入（AC#4）', async () => {
        await seedSharedHistory(database);
        const exported = viaServer((await database.workingTree.exportCommits()).commits);
        const device = await prepare(context.createDatabase);
        // 改最后那个提交里第一条带正向补丁的单元，指纹照旧——服务端或链路上被篡改的形状
        const victim = exported[exported.length - 1];
        const index = victim.units.findIndex(unit => unit.patch !== null);
        const tampered = exported.map(record =>
          record === victim ?
            {
              ...record,
              units: record.units.map((unit, position) =>
                position === index ? { ...unit, patch: { ...unit.patch, title: '中途被改' } } : unit
              )
            }
          : record
        );
        const before = await importSnapshotOf(device);

        const result = await importInto(device, tampered);

        expect(result).toEqual({ ok: false, reason: 'fingerprint_mismatch', commitId: victim.commitId });
        expect(await importSnapshotOf(device)).toEqual(before);
      });

      // 服务端按一份与本机不同的数据算了增量（或增量本身写错了）：叠上去的那一刻 UPDATE / DELETE 打空、INSERT 撞上已有的行，
      // 或者把本机的值换成了一个谁都没见过的组合——两台设备从此分叉。导入在叠业务表之前逐个单元核对前像，对不上就整批拒绝
      it('服务端拼错了增量（前像与本机业务行对不上）：整批 precondition_mismatch、零写入；前像对的那一批照常导入', async () => {
        const { first, c2 } = await seedSharedHistory(database);
        const exported = viaServer((await database.workingTree.exportCommits()).commits);
        const device = await prepare(context.createDatabase);
        await importInto(device, exported);
        first.priority = 3;
        await first.save();
        const c3 = await commitAll(database, 'c3');
        const [record] = viaServer((await database.workingTree.exportCommits({ afterCommitId: c2 })).commits);
        const taskName = getEntityMetadata(WorktreeConformanceTask).name;
        const taskUnits = [...exported, record]
          .flatMap(commit => commit.units)
          .filter(unit => unit.entity === taskName);
        const update = record.units.find(unit => unit.entity === taskName && unit.operation === 'update');
        const inserted = taskUnits.find(unit => unit.operation === 'insert' && unit.entityId === String(first.id));
        const deleted = taskUnits.find(unit => unit.operation === 'delete');
        if (!update || !inserted || !deleted) throw new Error('共享历史里缺任务的插入、修改或删除单元');
        const rejectedAt = (commit: CommitExchangeRecord, unit: CommitExchangeRecord['units'][number]) => ({
          ok: false,
          reason: 'precondition_mismatch',
          commitId: commit.commitId,
          unitId: unit.unitId,
          namespace: unit.namespace,
          entity: unit.entity,
          entityId: unit.entityId,
          operation: unit.operation
        });
        const before = await importSnapshotOf(device);

        // update：服务端以为改之前的优先级是 8，本机这一行是 1
        const staleUpdate = { ...update, inversePatch: { ...update.inversePatch, priority: 8 } };
        const wrongBase = serverCommitOf(c2, [staleUpdate]);
        expect(await importInto(device, [wrongBase])).toEqual(rejectedAt(wrongBase, staleUpdate));
        // insert：本机已经有这一行
        const duplicate = serverCommitOf(c2, [inserted]);
        expect(await importInto(device, [duplicate])).toEqual(rejectedAt(duplicate, inserted));
        // delete：这一行在 c2 就已经删掉了
        const vanished = serverCommitOf(c2, [deleted]);
        expect(await importInto(device, [vanished])).toEqual(rejectedAt(vanished, deleted));
        expect(await importSnapshotOf(device)).toEqual(before);

        // 前像对的那一批照常快进，两台设备收敛
        expect(await importInto(device, [record])).toMatchObject({ ok: true, headCommitId: c3 });
        expect(await tablesOf(device)).toEqual(await tablesOf(database));
      });

      it('同一批再导入一次是 no-op；同 id 不同内容被拒（AC#5）', async () => {
        const { c2 } = await seedSharedHistory(database);
        const batch = viaServer((await database.workingTree.exportCommits()).commits);
        const device = await prepare(context.createDatabase);
        await importInto(device, batch);
        const imported = await importSnapshotOf(device);

        expect(await importInto(device, batch)).toEqual({
          ok: true,
          headCommitId: c2,
          headRevision: imported.status.headRevision,
          importedCount: 0,
          appliedCount: 0
        });
        expect(await importSnapshotOf(device)).toEqual(imported);

        const original = batch[batch.length - 1];
        const message = '同 id、另一份内容';
        const impostor: CommitExchangeRecord = {
          ...original,
          message,
          contentFingerprint: computeCommitContentFingerprint({
            kind: original.kind,
            parentIds: original.parentIds,
            message,
            author: original.authorId,
            units: original.units
          })
        };
        expect(await importInto(device, [impostor])).toEqual({ ok: false, reason: 'commit_id_conflict', commitId: c2 });
        expect(await importSnapshotOf(device)).toEqual(imported);
      });

      it('合并提交：以 merge 入库、第一父为当前头；listCommits、restore、提交视图、从提交建分支、分支对比与切分支都走对（AC#6）', async () => {
        const main = await activeBranchOf(database);
        if (main === undefined) throw new Error('没有 active 分支');
        const { first, c2 } = await seedSharedHistory(database);
        const device = await prepare(context.createDatabase);
        await importInto(device, viaServer((await database.workingTree.exportCommits()).commits));
        // 设备上留一条停在 c2 的分支：导入之后切过去再切回来，验导入的数据跟着分支走（触发器开着写）
        await device.versionManager.createBranch(SIDE);
        const atC2 = await tablesOf(device);

        // 任务分支：从 c2 分出，新建一条任务并提交 t1
        await database.versionManager.createBranch(FEATURE);
        await database.versionManager.switchBranch(FEATURE);
        const task = await save(database, WorktreeConformanceTask, {
          title: '任务分支上的草稿',
          priority: 9,
          dueAt: null,
          meta: { from: 'task' }
        });
        const t1 = await commitAll(database, '任务分支提交');
        const taskSide = viaServer((await database.workingTree.exportCommits({ afterCommitId: c2 })).commits);
        expect(taskSide.map(record => record.commitId)).toEqual([t1]);
        await database.versionManager.switchBranch(main);
        // 主线另改一处：c3
        first.priority = 3;
        await first.save();
        const c3 = await commitAll(database, '主线 c3');
        const atC3 = await tablesOf(database);
        const mainline = viaServer((await database.workingTree.exportCommits({ afterCommitId: c2 })).commits);

        // 服务端的合并：第一父是主线 c3，ChangeSet 相对 c3 就是任务分支带进来的那一行
        const merge = mergeRecordOf([c3, t1], taskSide[0].units);
        const result = await importInto(device, [...mainline, ...taskSide, merge]);
        // c3 与合并提交在第一父链上，叠业务表；t1 是侧枝，只作为节点入库
        expect(result).toMatchObject({ ok: true, headCommitId: merge.commitId, importedCount: 3, appliedCount: 2 });
        // 发起合并的那台设备也导入：c3 是它的当前头，t1 它本来就有（在任务分支上提交的）
        expect(await importInto(database, [merge])).toMatchObject({
          ok: true,
          headCommitId: merge.commitId,
          importedCount: 1,
          appliedCount: 1
        });

        // 两台设备收敛到同一段历史与同一份数据；历史子先于父，合并提交在最前
        const history = await commitLogOf(device);
        expect(history).toEqual(await commitLogOf(database));
        expect(history[0]).toMatchObject({
          commitId: merge.commitId,
          kind: 'merge',
          parentIds: [c3, t1],
          firstParentId: c3
        });
        const position = new Map(history.map((entry, index) => [entry.commitId, index]));
        for (const entry of history) {
          for (const parentId of entry.parentIds)
            expect(position.get(entry.commitId)).toBeLessThan(position.get(parentId)!);
        }
        expect(await tablesOf(device)).toEqual(await tablesOf(database));
        expect((await rowsOf(device, WorktreeConformanceTask)).map(row => row['id'])).toContain(task.id);

        // 分支对比：停在 c2 的分支与主线差的是 c3 那一处与合并带进来的那一行（读的是变更日志）
        const taskName = getEntityMetadata(WorktreeConformanceTask).name;
        const compared = (await device.versionManager.compareBranches(SIDE, main)).entries.filter(
          entry => entry.entity === taskName
        );
        expect(compared.map(entry => [String(entry.entityId), entry.operation]).sort()).toEqual(
          [
            [first.id, 'UPDATE'],
            [task.id, 'INSERT']
          ].sort()
        );
        // 切分支往返：切到停在 c2 的分支读到 c2 的数据，切回来读到合并之后的数据
        const merged = await tablesOf(device);
        await device.versionManager.switchBranch(SIDE);
        expect(await tablesOf(device)).toEqual(atC2);
        await device.versionManager.switchBranch(main);
        expect(await tablesOf(device)).toEqual(merged);

        // restore：侧枝上的 t1 单独拒绝；第一父链上的 c3 退得到，业务表等于 c3 的数据，discard 又回到合并之后
        expect(await restoreTo(device, t1)).toEqual({ ok: false, reason: 'side_branch_target' });
        expect(await restoreTo(device, c3)).toMatchObject({ ok: true });
        expect(await tablesOf(device)).toEqual(atC3);
        await discardAll(device);
        expect(await tablesOf(device)).toEqual(merged);

        // 从提交建分支（US-314）：可达性走全部父链，数据由导入时记下的分叉点给出——第一父链上叠过的 c3 建得出、
        // 读到 c3 的数据；只作为节点入库的侧枝 t1 在这台设备上没有分叉点，是 fork_point_unknown 而不是不可达
        await expect(device.workingTree.checkBranchFromCommit(t1)).resolves.toEqual({
          ok: false,
          reason: 'fork_point_unknown'
        });
        await expect(device.workingTree.createBranchFromCommit('from-c3', c3)).resolves.toMatchObject({ ok: true });
        await device.versionManager.switchBranch('from-c3');
        expect(await tablesOf(device)).toEqual(atC3);
        await device.versionManager.switchBranch(main);
        expect(await tablesOf(device)).toEqual(merged);

        // 提交视图与 restore 同口径（US-313）：t1 同样单独拒绝；c3 沿第一父链推得回去，主库一格不动
        const sideView = await device.workingTree.checkouts.open({ commitId: t1 }).catch((error: unknown) => error);
        expect(sideView).toBeInstanceOf(WorktreeUnavailableError);
        expect((sideView as WorktreeUnavailableError).reason).toBe('side_branch_target');
        const view = await device.workingTree.checkouts.open({ commitId: c3 });
        views.push(view);
        expect(await tablesOf(view.rx, view)).toEqual(atC3);
        expect(await tablesOf(device)).toEqual(merged);
      });

      // 快进只沿第一父链判定：服务端把两台设备的并发提交合成一个合并提交时，头落在非第一父那一侧的设备导不进来。
      // 平台不改写历史，这台设备的出路是在两条线的分叉点上另起一条分支再导入——这条用例把它钉成可用的恢复路径
      it('头是合并提交非第一父的那台设备：直接导入是 not_fast_forward、零写入；从分叉点建分支、切过去再导入就收敛', async () => {
        const { first, c2 } = await seedSharedHistory(database);
        const device = await prepare(context.createDatabase);
        await importInto(device, viaServer((await database.workingTree.exportCommits()).commits));

        // 两台设备都停在 c2，各自本地提交一次：这台改第一条的优先级（a1），另一台新建一条任务（b1）
        first.priority = 7;
        await first.save();
        const a1 = await commitAll(database, 'a1');
        const aSide = viaServer((await database.workingTree.exportCommits({ afterCommitId: c2 })).commits);
        await save(device, WorktreeConformanceTask, { title: '另一台设备新建', priority: 2 });
        const b1 = await commitAll(device, 'b1');
        const bLine = viaServer((await device.workingTree.exportCommits({ afterCommitId: c2 })).commits);
        expect([aSide.map(record => record.commitId), bLine.map(record => record.commitId)]).toEqual([[a1], [b1]]);

        // 服务端先收了 b1（快进），再把 a1 并进来：第一父是服务端主线 b1，ChangeSet 相对 b1 就是 a1 那一处
        const merge = mergeRecordOf([b1, a1], aSide[0].units);
        expect(await importInto(device, [...aSide, merge])).toMatchObject({
          ok: true,
          headCommitId: merge.commitId,
          importedCount: 2,
          appliedCount: 1
        });

        // 头是 a1 的这台设备：a1 只是合并的第二父，不在第一父链上
        const before = await importSnapshotOf(database);
        expect(await importInto(database, [...bLine, merge])).toEqual({
          ok: false,
          reason: 'not_fast_forward',
          headCommitId: a1
        });
        expect(await importSnapshotOf(database)).toEqual(before);

        // 恢复：从两条线的分叉点 c2 建分支（US-314）、切过去，再导入同一批——c2 就在合并提交的第一父链上
        const synced = 'worktree-synced';
        await expect(database.workingTree.createBranchFromCommit(synced, c2)).resolves.toMatchObject({ ok: true });
        await database.versionManager.switchBranch(synced);
        expect(await importInto(database, [...bLine, merge])).toMatchObject({
          ok: true,
          headCommitId: merge.commitId,
          importedCount: 2,
          appliedCount: 2
        });
        expect(await tablesOf(database)).toEqual(await tablesOf(device));
        expect(await commitLogOf(database)).toEqual(await commitLogOf(device));
        expect(await database.workingTree.status()).toMatchObject({ clean: true, entryCount: 0 });
      });

      it('加密列的信封来自另一台设备的密钥环：叠业务表时抛错、整笔回滚，一个字节都没写', async () => {
        // 同一份密钥在两个库里是两个密钥环身份（kid）：信封里记着写下它的那一个，另一台设备解不开。
        // 平台不在导入时重新加密，也不放过它——跨设备交换加密列要先有共享的密钥环
        await save(database, WorktreeConformanceSecret, { title: '密文', note: '只有这台设备解得开' });
        await commitAll(database, '带密文的提交');
        const batch = viaServer((await database.workingTree.exportCommits()).commits);
        const device = await prepare(context.createDatabase);
        const before = await importSnapshotOf(device);

        const failure = await importInto(device, batch).then(
          () => undefined,
          (error: unknown) => error
        );

        expect(failure).toMatchObject({ name: 'EncryptedDecryptError' });
        expect(await importSnapshotOf(device)).toEqual(before);
      });

      it('撤销一次导入：业务表退回导入之前，退回的改动落成相对新 HEAD 的条目；再丢一次回到导入之后', async () => {
        const { first, c2 } = await seedSharedHistory(database);
        const device = await prepare(context.createDatabase);
        await importInto(device, viaServer((await database.workingTree.exportCommits()).commits));
        const atC2 = await tablesOf(device);
        first.title = '远端又改了名';
        await first.save();
        await commitAll(database, 'c3');
        const history = device.versionManager.history();
        const undoable = await firstValueFrom(history.undoCount$);
        await importInto(device, viaServer((await database.workingTree.exportCommits({ afterCommitId: c2 })).commits));
        const atC3 = await tablesOf(device);
        await expect.poll(() => firstValueFrom(history.undoCount$)).toBeGreaterThan(undoable);

        await history.undo();

        // 导入开着触发器进了变更日志，整次导入是撤销栈上的一步；HEAD 不动，所以退回去的那一处是一条未提交改动
        expect(await tablesOf(device)).toEqual(atC2);
        expect(await device.workingTree.status()).toMatchObject({ clean: false, entryCount: 1 });
        await discardAll(device);
        expect(await tablesOf(device)).toEqual(atC3);
        expect((await device.workingTree.status()).clean).toBe(true);
      });
    });

    describe('生命周期与回收（AC8～AC10）', () => {
      it('close()：断开之后删快照库、撤销登记', async () => {
        await seedTwoBranches(database);
        const view = await open(FEATURE);
        const adapter = await localAdapterOf(view.rx);
        const drop = vi.spyOn(adapter, 'dropStorage');

        await view.close();
        views.splice(views.indexOf(view), 1);

        expect(drop).toHaveBeenCalledTimes(1);
        expect(await database.workingTree.checkouts.list()).toEqual([]);
        const error = await database.workingTree.checkouts.attach(view.id).catch(e => e);
        expect((error as WorktreeUnavailableError).reason).toBe('not_found');
      });

      it('会话归属的检出位所在处已不在：prune() 回收它，还开着的不受影响', async () => {
        await seedTwoBranches(database);
        const held = await open(FEATURE);
        const viewed = await tablesOf(held.rx, held);
        const gone = await open(FEATURE);
        // 放开 = 本处的只读实例与锁都没了，与标签页关掉或崩掉同一个形状
        await gone.release();
        views.splice(views.indexOf(gone), 1);

        expect(await database.workingTree.checkouts.prune()).toEqual([gone.id]);
        expect((await database.workingTree.checkouts.list()).map(record => record.id)).toEqual([held.id]);
        expect(await tablesOf(held.rx, held)).toEqual(viewed);
      });

      it('持久归属的检出位：放开之后还在登记里，attach() 原样打开；prune() 不碰它', async () => {
        const persistent =
          context.createDatabaseWithPersistentSnapshots ?
            await prepare(context.createDatabaseWithPersistentSnapshots)
          : database;
        await seedTwoBranches(persistent);
        const view = await persistent.workingTree.checkouts.open({ branchId: FEATURE }, { owner: 'persistent' });
        const viewed = await tablesOf(view.rx, view);
        await view.release();
        expect(await persistent.workingTree.checkouts.prune()).toEqual([]);

        const attached = await persistent.workingTree.checkouts.attach(view.id);
        views.push(attached);

        expect(attached).toMatchObject({ id: view.id, owner: 'persistent', target: { branchId: FEATURE } });
        expect(await tablesOf(attached.rx, attached)).toEqual(viewed);
        const again = await persistent.workingTree.checkouts.attach(view.id).catch(e => e);
        expect((again as WorktreeUnavailableError).reason).toBe('in_use');

        // 登记行还在、快照库却被删了：再 attach 连上的是一个新建的空库，要报 not_found，不能交回一张张空表
        const snapshotAdapter = await localAdapterOf(attached.rx);
        await attached.release();
        views.splice(views.indexOf(attached), 1);
        await snapshotAdapter.dropStorage!();
        const lost = await persistent.workingTree.checkouts.attach(view.id).catch(e => e);
        expect((lost as WorktreeUnavailableError).reason).toBe('not_found');
        expect(await persistent.workingTree.checkouts.list()).toEqual([]);
      });
    });

    // 持有分支在主检出位写任何东西之前建好：B1.5 的播种还没有，空的影子表正好就是它的内容
    describe('可写检出位（US-314 AC3、AC4）', () => {
      const checkoutsOf = () => database.workingTree.checkouts;

      // 用例中途失败也要还锁、挂回主检出位：认领着的检出位握着锁，库换了也不会自己放
      afterEach(async () => {
        for (const row of await checkoutsOf().list()) {
          if (row.mode === 'writable') await checkoutsOf().release(row.id);
        }
      });

      it('AC3：检出位里写并提交，提交进那条分支的历史；主检出位的分支、工作树与业务表一处不动', async () => {
        const { featureCommitId } = await seedTwoBranches(database);
        const before = await mainStateOf(database);
        const worktree = await checkoutsOf().add(FEATURE);
        expect(worktree).toMatchObject({ mode: 'writable', kind: 'branch', branchId: FEATURE, owner: 'persistent' });

        await checkoutsOf().mount(worktree.id);
        expect(await activeBranchOf(database)).toBe(FEATURE);
        // 特性分支自己的未提交改动（seedTwoBranches 最后那次改优先级）跟着分支走
        expect(await database.workingTree.status()).toMatchObject({ branchId: FEATURE, clean: false });
        await save(database, WorktreeConformanceTask, { title: '检出位里写的', priority: 3, dueAt: null, meta: null });
        const commitId = await commitAll(database, 'in worktree');
        expect((await historyOf(database)).slice(0, 2)).toEqual([commitId, featureCommitId]);
        expect((await database.workingTree.status()).clean).toBe(true);

        await checkoutsOf().mountMain();
        expect(await mainStateOf(database)).toEqual(before);
        await checkoutsOf().remove(worktree.id);
        expect(await mainStateOf(database)).toEqual(before);
        expect(await checkoutsOf().list()).toEqual([]);

        await database.versionManager.switchBranch(FEATURE);
        expect((await historyOf(database))[0]).toBe(commitId);
      });

      it('AC4：再开被占用的分支、开主检出位的当前分支、主检出位切过去，都被拒；删掉之后都放行', async () => {
        const { main } = await seedTwoBranches(database);
        const worktree = await checkoutsOf().add(FEATURE);

        await expect(checkoutsOf().add(FEATURE)).rejects.toBeInstanceOf(WorktreeBranchHeldError);
        await expect(checkoutsOf().add(main)).rejects.toBeInstanceOf(WorktreeBranchHeldError);
        await expect(database.versionManager.switchBranch(FEATURE)).rejects.toThrow(/already used by a worktree/);
        expect((await checkoutsOf().list()).map(row => row.id)).toEqual([worktree.id]);

        await checkoutsOf().remove(worktree.id);
        const again = await checkoutsOf().add(FEATURE);
        await checkoutsOf().remove(again.id);
        await database.versionManager.switchBranch(FEATURE);
        expect(await activeBranchOf(database)).toBe(FEATURE);
      });

      // 检出位里 discard / restore（US-320）：与主检出位同一条路径——执行器落在这套影子表上，回写与它的变更日志
      // 都记在持有分支名下。判据是「删掉检出位、主检出位切过去读到的」与检出位里最后读到的逐行一致
      it('检出位里 discard / restore 回写的是那套影子表：主检出位一处不动，删掉检出位再切过去读到的一致', async () => {
        const { featureOnly, featureCommitId } = await seedTwoBranches(database);
        const before = await mainStateOf(database);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        // 特性分支自己那条未提交改动（优先级 5 → 7）先提交掉，检出位里才有一个干净的 HEAD
        await commitAll(database, '检出位里的 HEAD');
        const atHead = await tablesOf(database);
        const [task] = await firstValueFrom(
          database.entityManager
            .getRepository(WorktreeConformanceTask)
            .findAll({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: featureOnly.id }] } })
        );
        task.title = '检出位里的草稿';
        await task.save();
        await save(database, WorktreeConformanceTask, {
          title: '检出位里新建的草稿',
          priority: 1,
          dueAt: null,
          meta: null
        });

        await discardAll(database);
        expect(await tablesOf(database)).toEqual(atHead);
        expect(await database.workingTree.status()).toMatchObject({ branchId: FEATURE, clean: true });

        // 恢复到特性分支上那次「feature work」：优先级回到 5
        await restoreTo(database, featureCommitId);
        const restored = await tablesOf(database);
        expect(restored['WorktreeConformanceTask']).toContainEqual(
          expect.objectContaining({ id: featureOnly.id, priority: 5 })
        );

        await checkoutsOf().mountMain();
        expect(await mainStateOf(database)).toEqual(before);
        await checkoutsOf().remove(worktree.id);
        await database.versionManager.switchBranch(FEATURE);
        expect(await tablesOf(database)).toEqual(restored);
        expect(await database.workingTree.status()).toMatchObject({ branchId: FEATURE, clean: false, restoring: true });
      });

      // 只有主检出位同步（epic-006）：导入沿用这一条——检出位里那条分支的数据不该被服务端那条线快进
      it('挂在可写检出位上导入：not_main_checkout，检出位与主检出位一处都不动（US-319）', async () => {
        await seedTwoBranches(database);
        const batch = viaServer((await database.workingTree.exportCommits()).commits);
        const before = await mainStateOf(database);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        const inWorktree = await storedTablesOf(database);

        expect(await importInto(database, batch)).toEqual({ ok: false, reason: 'not_main_checkout' });
        expect(await storedTablesOf(database)).toEqual(inWorktree);

        await checkoutsOf().mountMain();
        expect(await mainStateOf(database)).toEqual(before);
        await checkoutsOf().remove(worktree.id);
      });

      // git：`Cannot delete branch … checked out at …`（US-314 B2.1）。被持有的分支 `activated` 为假，从前照删不误，
      // 检出位里没提交的改动（都是这条分支的变更行）跟着一起没了
      it('被可写检出位持有的分支删不掉，挂在它上面的实例也删不掉自己的当前分支；删掉检出位之后删得掉', async () => {
        await seedTwoBranches(database);
        const worktree = await checkoutsOf().add(FEATURE);

        await expect(database.versionManager.removeBranch(FEATURE)).rejects.toBeInstanceOf(WorktreeBranchHeldError);
        await checkoutsOf().mount(worktree.id);
        await expect(database.versionManager.removeBranch(FEATURE)).rejects.toBeInstanceOf(WorktreeBranchHeldError);
        await checkoutsOf().mountMain();
        expect(await branchIdsOf(database)).toContain(FEATURE);

        await checkoutsOf().remove(worktree.id);
        await database.versionManager.removeBranch(FEATURE);
        expect(await branchIdsOf(database)).not.toContain(FEATURE);
      });

      // 检出位里合并（US-314 B2.1）：目标是持有分支，落进这套影子表、捕获进它的工作树
      it('检出位里合并：主线合进持有分支、落在影子表里，主检出位不动；源分支被检出位持有时 deleteSource 合并照常、删不掉', async () => {
        const { main, shared } = await seedTwoBranches(database);
        const before = await mainStateOf(database);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);

        const merged = await database.versionManager.mergeBranch(main);

        expect(merged.merged).toBeGreaterThan(0);
        expect((await rowsOf(database, WorktreeConformanceTask)).find(row => row.id === shared.id)).toMatchObject({
          priority: 2
        });
        expect(await database.workingTree.status()).toMatchObject({ branchId: FEATURE, clean: false });
        await checkoutsOf().mountMain();
        expect(await mainStateOf(database)).toEqual(before);

        const result = await database.versionManager.mergeBranch(FEATURE, { deleteSource: true });
        expect(result).toMatchObject({ sourceDeleted: false });
        expect(result.sourceDeleteError).toBeInstanceOf(WorktreeBranchHeldError);
        expect(await branchIdsOf(database)).toContain(FEATURE);
      });

      // 检出位里切分支（US-314 B2.2）：改动留在原分支（设计指点 4），读到的与主检出位切过去逐行一致，登记行的分支跟着走
      it('检出位里切分支：改动留在原分支，读到的与主检出位切过去一致；登记行的分支跟着走', async () => {
        await seedTwoBranches(database);
        await database.versionManager.createBranch(SIDE);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        const written = await save(database, WorktreeConformanceTask, {
          title: '检出位里没提交的',
          priority: 4,
          dueAt: null,
          meta: null
        });

        await database.versionManager.switchBranch(SIDE);

        expect(await activeBranchOf(database)).toBe(SIDE);
        expect((await checkoutsOf().list()).find(row => row.id === worktree.id)).toMatchObject({ branchId: SIDE });
        const inCheckout = await tablesOf(database);
        await checkoutsOf().remove(worktree.id);
        await database.versionManager.switchBranch(SIDE);
        expect(await tablesOf(database)).toEqual(inCheckout);
        await database.versionManager.switchBranch(FEATURE);
        expect((await rowsOf(database, WorktreeConformanceTask)).map(row => row.id)).toContain(written.id);
      });

      // 换挂之后旧的实体对象写不进另一套表（US-314 B2.4）：照存的话主检出位上新建的实体会落进检出位的影子表
      it('主检出位上新建、还没存的实体，挂到检出位之后存被拒、一行不落；挂回主检出位照常存', async () => {
        await seedTwoBranches(database);
        const pending = database.entityManager.instantiate(WorktreeConformanceTask);
        Object.assign(pending, { title: '主检出位上没存的', priority: 1, dueAt: null, meta: null });
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        const before = await tablesOf(database);

        await expect(pending.save()).rejects.toBeInstanceOf(WorktreeTableSetMismatchError);
        expect(await tablesOf(database)).toEqual(before);

        await checkoutsOf().mountMain();
        await pending.save();
        expect((await rowsOf(database, WorktreeConformanceTask)).map(row => row.id)).toContain(pending.id);
      });

      it('检出位里切到被占的分支：主检出位的当前分支、另一个检出位持有的，都被拒，一处不动', async () => {
        const { main } = await seedTwoBranches(database);
        await database.versionManager.createBranch(SIDE);
        await checkoutsOf().add(SIDE);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        const before = await tablesOf(database);

        await expect(database.versionManager.switchBranch(main)).rejects.toBeInstanceOf(WorktreeBranchHeldError);
        await expect(database.versionManager.switchBranch(SIDE)).rejects.toBeInstanceOf(WorktreeBranchHeldError);

        expect(await activeBranchOf(database)).toBe(FEATURE);
        expect(await tablesOf(database)).toEqual(before);
      });

      // 激活版本号按表集（US-314 B2.2）：检出位里切分支只推进它自己那一行，主检出位手上的提交凭据照旧有效
      it('检出位里切分支只推进它自己的激活版本号：主检出位之前签出的凭据照样提交得进去', async () => {
        await seedTwoBranches(database);
        await database.versionManager.createBranch(SIDE);
        const onMain = await credentialsOf(database);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        const inCheckout = (await database.workingTree.status()).activationRevision;

        await database.versionManager.switchBranch(SIDE);
        expect((await database.workingTree.status()).activationRevision).toBe(inCheckout + 1);
        await checkoutsOf().mountMain();

        const result = await database.workingTree.commit('主检出位在检出位切过分支之后提交', {
          ...onMain,
          authorId: 'worktree-conformance',
          operationId: uuid()
        });
        expect(result.ok).toBe(true);
      });

      it('开检出位建这套表的激活态行，删检出位一起删', async () => {
        await seedTwoBranches(database);
        const before = await activationRowIdsOf(database);
        const worktree = await checkoutsOf().add(FEATURE);
        expect(await activationRowIdsOf(database)).toHaveLength(before.length + 1);

        await checkoutsOf().remove(worktree.id);
        expect(await activationRowIdsOf(database)).toEqual(before);
      });

      it('rename()：改名去首尾空白；空名字、与另一个可写检出位重名、不是可写检出位都被拒；缺省名被占时加序号', async () => {
        const { main } = await seedTwoBranches(database);
        await database.versionManager.createBranch(SIDE);
        const first = await checkoutsOf().add(FEATURE);
        const second = await checkoutsOf().add(SIDE, { name: '第二个' });
        const view = await open(main);
        const reasonOf = (attempt: Promise<unknown>) =>
          attempt.then(
            () => null,
            (error: unknown) => (error as WorktreeUnavailableError).reason
          );
        expect(first.name).toBe(FEATURE);

        await expect(checkoutsOf().rename(first.id, '  改过的名字  ')).resolves.toMatchObject({ name: '改过的名字' });
        expect((await checkoutsOf().list()).find(row => row.id === first.id)?.name).toBe('改过的名字');
        await expect(checkoutsOf().rename(second.id, '第二个')).resolves.toMatchObject({ name: '第二个' });
        expect(await reasonOf(checkoutsOf().rename(first.id, '   '))).toBe('invalid_name');
        expect(await reasonOf(checkoutsOf().rename(first.id, '第二个'))).toBe('name_taken');
        expect(await reasonOf(checkoutsOf().rename(view.id, '只读的'))).toBe('not_found');
        expect(await reasonOf(checkoutsOf().rename('missing', '不存在的'))).toBe('not_found');
        expect(await reasonOf(checkoutsOf().add(main, { name: '第二个' }))).toBe('name_taken');

        // 缺省名取分支 id：被另一个检出位的名字占着就加序号
        await checkoutsOf().rename(second.id, FEATURE);
        await checkoutsOf().remove(first.id);
        await expect(checkoutsOf().add(FEATURE)).resolves.toMatchObject({ name: `${FEATURE}-2` });
      });

      it('播种出来的与切过去读到的逐行一致；检出位里写过之后，删掉检出位再切过去读到的也一致', async () => {
        const { main, featureOnly, sharedLabel } = await seedTwoBranches(database);
        const seededCheckout = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(seededCheckout.id);
        const seeded = await tablesOf(database);
        await checkoutsOf().remove(seededCheckout.id);
        await database.versionManager.switchBranch(FEATURE);
        expect(await tablesOf(database)).toEqual(seeded);

        await database.versionManager.switchBranch(main);
        const writtenCheckout = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(writtenCheckout.id);
        const [task] = await firstValueFrom(
          database.entityManager
            .getRepository(WorktreeConformanceTask)
            .findAll({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: featureOnly.id }] } })
        );
        task.title = '检出位里改名';
        task.labels$.remove(sharedLabel);
        await task.save();
        await save(database, WorktreeConformanceLabel, { name: '检出位里加的标签' });
        const written = await tablesOf(database);
        await checkoutsOf().remove(writtenCheckout.id);
        await database.versionManager.switchBranch(FEATURE);
        expect(await tablesOf(database)).toEqual(written);
      });

      // 检出位的指纹（US-314 B2.6）：成员实体的结构，并上插件建表集钩子的指纹。挂上时不符，就在一笔事务里整套重建
      it('指纹变了：mount() 一笔事务里重建、重跑插件的建表集钩子；未提交改动还在、与切过去逐行一致，登记行记下新指纹', async () => {
        const probe = useTableSetProbe(database);
        await seedTwoBranches(database);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        await save(database, WorktreeConformanceLabel, { name: '重建之前写的' });
        const written = await tablesOf(database);
        await checkoutsOf().release(worktree.id);
        probe.fingerprint = 'v2';

        await checkoutsOf().mount(worktree.id);

        expect(probe.created).toEqual([worktree.tableSetSuffix, worktree.tableSetSuffix]);
        expect(await tablesOf(database)).toEqual(written);
        const [record] = (await checkoutsOf().list()).filter(row => row.id === worktree.id);
        expect(record.schemaFingerprint).toBe(database.worktreeTableSetFingerprint(database.worktreeTableSet));
        expect(record.schemaFingerprint).not.toBe(worktree.schemaFingerprint);
        await checkoutsOf().remove(worktree.id);
        await database.versionManager.switchBranch(FEATURE);
        expect(await tablesOf(database)).toEqual(written);
      });

      it('重建失败（插件的建表集钩子抛错）：整笔回滚报 schema_rebuild_failed，检出位与登记行原样；钩子好了再挂就重建', async () => {
        const probe = useTableSetProbe(database);
        await seedTwoBranches(database);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().mount(worktree.id);
        await save(database, WorktreeConformanceLabel, { name: '重建之前写的' });
        const written = await tablesOf(database);
        await checkoutsOf().release(worktree.id);
        probe.fingerprint = 'v2';
        probe.failure = new Error('探针的附属对象建不出来');

        const failed = await checkoutsOf()
          .mount(worktree.id)
          .catch((error: unknown) => error);

        expect(failed).toBeInstanceOf(WorktreeUnavailableError);
        expect((failed as WorktreeUnavailableError).reason).toBe('schema_rebuild_failed');
        expect((failed as WorktreeUnavailableError).cause).toBe(probe.failure);
        expect(database.worktreeTableSet.isMain).toBe(true);
        const [record] = (await checkoutsOf().list()).filter(row => row.id === worktree.id);
        expect(record.schemaFingerprint).toBe(worktree.schemaFingerprint);
        // 指纹改回原样再挂：不重建，读到的就是失败那一次留下的表，与失败之前一致
        probe.fingerprint = 'v1';
        probe.failure = undefined;
        await checkoutsOf().mount(worktree.id);
        expect(await tablesOf(database)).toEqual(written);

        await checkoutsOf().release(worktree.id);
        probe.fingerprint = 'v2';
        await checkoutsOf().mount(worktree.id);
        expect(await tablesOf(database)).toEqual(written);
      });

      // 孤儿（US-314 B2.6）：登记行没了，这套表、分支上的持有键与激活态行还在，分支因此一直删不掉
      it('没有登记行的孤儿：prune() 一笔事务删表集、放持有键、删激活态行，交回它的后缀；分支随后删得掉', async () => {
        await database.versionManager.createBranch(FEATURE);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().release(worktree.id);
        const tableSet = WorktreeTableSet.of(String(worktree.tableSetSuffix), []);
        await dropRegistryRow(database, worktree.id);
        expect(await checkoutsOf().list()).toEqual([]);
        expect(await tableSetSuffixesOf(database)).toEqual([worktree.tableSetSuffix]);
        await expect(database.versionManager.removeBranch(FEATURE)).rejects.toBeInstanceOf(WorktreeBranchHeldError);

        expect(await checkoutsOf().prune()).toEqual([worktree.tableSetSuffix]);

        expect(await tableSetSuffixesOf(database)).toEqual([]);
        expect(await activationRowIdsOf(database)).not.toContain(tableSet.holderKey);
        await database.versionManager.removeBranch(FEATURE);
        expect(await branchIdsOf(database)).not.toContain(FEATURE);
        expect(await checkoutsOf().prune()).toEqual([]);
      });

      // 隔离探针：开、删都只动这套影子表、分支表上的持有键与登记行。SQLite 删表时先隐式删行再删表，
      // 中间表的级联删除若被还挂着的触发器记下来，变更日志就会凭空多出一批持有分支上的删除
      it('开、删检出位不改主表的原值、不写变更日志；删表引起的中间表级联也不记', async () => {
        await seedTwoBranches(database);
        const stored = await storedTablesOf(database);
        const changes = await changeCountOf(database);

        const worktree = await checkoutsOf().add(FEATURE);
        expect(await storedTablesOf(database)).toEqual(stored);
        expect(await changeCountOf(database)).toBe(changes);

        await checkoutsOf().remove(worktree.id);
        expect(await storedTablesOf(database)).toEqual(stored);
        expect(await changeCountOf(database)).toBe(changes);
      });

      it('密钥环上锁时也开得了；挂上之后读到的密文是主库已有信封的逐字节拷贝', async () => {
        const { secret } = await seedTwoBranches(database);
        const envelopes = await mainEnvelopesOf(database, 'note');
        const encryption = await encryptionOf(database);

        encryption.lock();
        const worktree = await checkoutsOf().add(FEATURE);
        await encryption.unlock({ keyBytes: WORKTREE_CONFORMANCE_KEY, idleTimeoutMs: 0 });
        await checkoutsOf().mount(worktree.id);

        const copied = await storedColumnOf(database, WorktreeConformanceSecret, 'note');
        expect(copied.length).toBeGreaterThan(0);
        for (const value of copied) expect(envelopes.has(value), `密文 ${String(value)} 不是主库已有的信封`).toBe(true);
        const [worktreeSecret] = await rowsOf(database, WorktreeConformanceSecret);
        expect(worktreeSecret).toMatchObject({ id: secret.id, note: '特性的秘密' });
      });

      it('会话归属：release() 之后 prune() 收走它，分支放开；持久归属的留着，任何一处都能再 mount()', async () => {
        await database.versionManager.createBranch(FEATURE);
        const session = await checkoutsOf().add(FEATURE, { owner: 'session' });
        await checkoutsOf().release(session.id);
        expect(await checkoutsOf().prune()).toEqual([session.id]);
        expect(await checkoutsOf().list()).toEqual([]);

        const persistent = await checkoutsOf().add(FEATURE);
        await checkoutsOf().release(persistent.id);
        expect(await checkoutsOf().prune()).toEqual([]);
        await checkoutsOf().mount(persistent.id);
        expect(await activeBranchOf(database)).toBe(FEATURE);
        await checkoutsOf().remove(persistent.id);
        expect(database.worktreeTableSet.isMain).toBe(true);
        await database.versionManager.switchBranch(FEATURE);
        expect(await activeBranchOf(database)).toBe(FEATURE);
      });

      it('锁在别处时 mount() / remove() 报 in_use；挂在它上面时 remove() 先挂回主检出位', async () => {
        const main = await activeBranchOf(database);
        await database.versionManager.createBranch(FEATURE);
        const worktree = await checkoutsOf().add(FEATURE);
        await checkoutsOf().release(worktree.id);

        const elsewhere = (await holdWorktreeLock(worktreeLockName(database.config.dbName, worktree.id)))!;
        const mounted = await checkoutsOf()
          .mount(worktree.id)
          .catch((error: unknown) => error);
        expect((mounted as WorktreeUnavailableError).reason).toBe('in_use');
        const removed = await checkoutsOf()
          .remove(worktree.id)
          .catch((error: unknown) => error);
        expect((removed as WorktreeUnavailableError).reason).toBe('in_use');
        await elsewhere();

        await checkoutsOf().mount(worktree.id);
        await checkoutsOf().remove(worktree.id);
        expect(database.worktreeTableSet.isMain).toBe(true);
        expect(await activeBranchOf(database)).toBe(main);
      });

      // 漏登记的那张表还是主检出位的表，触发器把变更记在主检出位的分支名下：捕获进持有分支的工作树就是一笔错账。
      // `add()` 的成员总是整个版本化域，造不出这种表集，这里经适配器的槽位手工建
      it('表集漏登记了版本化实体：写落到主检出位的表上，整笔被拒、一行都不落', async () => {
        await database.versionManager.createBranch(FEATURE);
        const before = await storedTablesOf(database);
        const members = [...WORKTREE_CONFORMANCE_ENTITIES, labelsJunction()].filter(
          EntityClass => EntityClass !== WorktreeConformanceSecret
        );
        const tableSet = WorktreeTableSet.of('wt_conform', members);
        const adapter = await localAdapterOf(database);
        await adapter.transaction(async executor => {
          const branches = executor.getRepository(AiaoRxBranch);
          const [branch] = await branches.find({
            where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: FEATURE }] },
            limit: 1
          });
          if (!branch) throw new Error(`分支 ${FEATURE} 不存在`);
          await branches.update(branch, { activeKey: tableSet.holderKey });
          await adapter.createWorktreeTableSet!(executor, tableSet, {
            branchId: FEATURE,
            actions: { inserts: new Map(), updates: new Map(), deletes: new Map() }
          });
          // 绕过 add() 手建的表集也要有自己的激活态行（US-314 B2.2），捕获读令牌时要它
          await openActivationRow(executor, database.entityManager, tableSet);
        }, false);
        await database.mountWorktreeTableSet(tableSet);

        await expect(save(database, WorktreeConformanceSecret, { title: '漏登记', note: '不该落库' })).rejects.toThrow(
          /不是本实例的当前分支/
        );
        expect((await database.workingTree.status()).clean).toBe(true);

        await database.mountWorktreeTableSet(WorktreeTableSet.MAIN);
        expect(await storedTablesOf(database)).toEqual(before);
        expect((await database.workingTree.status()).clean).toBe(true);
      });
    });

    describe('建立时刻的数据与 refresh()（AC5）', () => {
      it('目标分支随后又写入：视图仍是建立时刻的数据；refresh() 后与新状态一致', async () => {
        const { main, featureOnly } = await seedTwoBranches(database);
        const view = await open(FEATURE);
        const viewed = await tablesOf(view.rx, view);

        await database.versionManager.switchBranch(FEATURE);
        featureOnly.title = '建立之后又改';
        await featureOnly.save();
        await database.versionManager.switchBranch(main);

        expect(await tablesOf(view.rx, view)).toEqual(viewed);

        const refreshed = await view.refresh();
        views.splice(views.indexOf(view), 1, refreshed);
        const latest = await tablesOf(refreshed.rx, refreshed);
        await database.versionManager.switchBranch(FEATURE);
        expect(latest).toEqual(await tablesOf(database));
        expect(await database.workingTree.checkouts.list()).toHaveLength(1);
      });
    });
  });
};
