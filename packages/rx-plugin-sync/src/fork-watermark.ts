/**
 * @fileoverview 分支分出来时，拉取进度怎么接着父分支走。
 *
 * @remarks
 * 新分支的业务数据就是父分支此刻的业务数据，父分支拉到哪里，它就已经有了到哪里的远端变更。
 * 进度留空等于从头重拉整条血缘，三样数据会坏：已有的行又以 INSERT 到来，工作树把它们记成新增；
 * 先加后删的压缩后抵消，远端的删除到不了本地；自己推上去的变更在拉取时跳过，别人更早的值却照样重放，盖回本机的新值。
 *
 * 接过来的进度有一个可辨认的形状：有水位、没有 `lastPulledAt`（{@link isInherited}）——这条分支自己还没拉过。
 */

import {
  type AiaoRx,
  type AiaoRxAdapterRemoteBase,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  getEntityMetadata,
  getSyncCapability,
  getSyncType,
  type IRepository,
  isSystemEntity,
  MAIN_BRANCH_ID,
  repositoryKey,
  type TransactionExecutor
} from '@aiao/rx';
import { inheritHeld } from './pending-held.js';
import { pullThrough } from './pull-ancestor-changes.js';
import { selectForeignChanges } from './pull-round.js';
import type { SyncManager } from './SyncManager.js';

/** 一条分支在这个应用里要拉的仓库：批量与逐仓拉取认的是同一份口径 */
const pullableRepositories = (rx: AiaoRx) =>
  rx.config.entities
    .filter(EntityClass => !isSystemEntity(EntityClass))
    .map(EntityClass => getEntityMetadata(EntityClass))
    .map(metadata => ({
      namespace: metadata.namespace,
      entity: metadata.name,
      syncType: getSyncType(metadata, rx.entitySync)
    }))
    .filter(({ syncType }) => getSyncCapability(syncType).pull);

const recordsOf = (repository: IRepository<typeof AiaoRxSync>, branchId: string): Promise<AiaoRxSync[]> =>
  repository.find({ where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branchId }] } });

const hasWatermark = (record: AiaoRxSync): boolean => (record.lastPullRemoteChangeId ?? null) !== null;

/** 接过来的、还没在这条分支上拉过的进度；水位是 0 的没有什么要核对 */
const isInherited = (record: AiaoRxSync): boolean => !record.lastPulledAt && (record.lastPullRemoteChangeId ?? 0) > 0;

/**
 * 把 `source` 的拉取进度抄给 `branchId`，每个可拉的仓库一条。
 *
 * @remarks
 * 父分支没拉过的仓库也写一条，水位记 0：留空的话，父分支之后拉过再来看，就分不清这条分支分出来时有没有那些数据。
 *
 * 推送进度、启用开关与上次拉取时间都不抄，它们说的是父分支自己。
 */
async function copyWatermarks(
  rx: AiaoRx,
  executor: TransactionExecutor,
  source: readonly AiaoRxSync[],
  branchId: string
): Promise<void> {
  const repository = executor.getRepository(AiaoRxSync);
  const existing = new Map((await recordsOf(repository, branchId)).map(record => [record.id, record]));
  const parents = new Map(source.map(record => [repositoryKey(record), record]));
  const created: AiaoRxSync[] = [];
  for (const { namespace, entity, syncType } of pullableRepositories(rx)) {
    const id = `${namespace}:${entity}:${branchId}`;
    const parent = parents.get(repositoryKey({ namespace, entity }));
    const watermark = {
      lastPullRemoteChangeId: parent?.lastPullRemoteChangeId ?? 0,
      remoteBackendId: parent?.remoteBackendId ?? null,
      lastPulledAt: null,
      updatedAt: new Date()
    };
    const current = existing.get(id);
    if (current) {
      await repository.update(current, watermark);
      continue;
    }
    created.push(
      Object.assign(rx.entityManager.instantiate(AiaoRxSync), {
        id,
        namespace,
        entity,
        branchId,
        syncType,
        lastPushedChangeId: null,
        lastPushedAt: null,
        enabled: true,
        createdAt: new Date(),
        ...watermark
      })
    );
  }
  if (created.length > 0) await executor.saveMany(created);
  // 水位以内的不会再交来：父分支还没写进去的一起接过来
  const [parent] = source;
  if (parent) await inheritHeld(rx, executor, parent.branchId!, branchId);
}

/**
 * 建分支的事务里，把父分支此刻的拉取进度交给新分支。
 *
 * @param rx - 宿主实例
 * @param executor - 建分支那笔事务的执行器
 * @param branchId - 刚写下的分支 id
 *
 * @internal
 */
export async function inheritWatermarks(rx: AiaoRx, executor: TransactionExecutor, branchId: string): Promise<void> {
  const [branch] = await executor.getRepository(AiaoRxBranch).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: branchId }] },
    limit: 1
  });
  if (!branch?.parentId) return;
  const source = await recordsOf(executor.getRepository(AiaoRxSync), branch.parentId);
  await copyWatermarks(rx, executor, source, branchId);
}

/** 沿父链往上，第一条拉过数据的祖先的同步记录 */
const nearestWatermarks = (
  branchId: string,
  parentOf: ReadonlyMap<string, string>,
  records: ReadonlyMap<string, AiaoRxSync[]>
): AiaoRxSync[] | undefined => {
  const visited = new Set<string>([branchId]);
  let ancestorId = parentOf.get(branchId);
  while (ancestorId !== undefined && !visited.has(ancestorId)) {
    const found = records.get(ancestorId);
    if (found?.some(hasWatermark)) return found;
    visited.add(ancestorId);
    ancestorId = parentOf.get(ancestorId);
  }
  return undefined;
};

/** 本机建的、一条水位都没有的分支，与它们该接的那一份进度 */
async function oldForksOf(reader: Pick<TransactionExecutor, 'getRepository'>) {
  const branches = await reader.getRepository(AiaoRxBranch).find({ where: { combinator: 'and', rules: [] } });
  const forks = branches.filter(branch => branch.local && branch.parentId);
  if (forks.length === 0) return [];
  const records = Map.groupBy(
    await reader.getRepository(AiaoRxSync).find({ where: { combinator: 'and', rules: [] } }),
    record => record.branchId!
  );
  const parentOf = new Map(branches.flatMap(({ id, parentId }) => (parentId ? [[id, parentId] as const] : [])));
  return forks
    .filter(({ id }) => !records.get(id)?.some(hasWatermark))
    .flatMap(({ id }) => {
      const source = nearestWatermarks(id, parentOf, records);
      return source ? [{ branchId: id, source }] : [];
    });
}

/**
 * 旧版本建的分支没有接过进度：在任何一条分支的进度往前走之前补上。
 *
 * @remarks
 * 分出来时父分支拉到哪里没有记下来，补的是父分支现在的进度。拉来的行不随分支切换撤掉，所以业务表里确实已经有了这些数据。
 *
 * 只认本机建的分支：从远端来的那些由物化写自己的水位，它们自己的变更不在父分支的进度里。
 *
 * @internal
 */
export async function adoptOldForks(sm: SyncManager): Promise<void> {
  const { adapter } = await sm.getLocalRepositories();
  if ((await oldForksOf(adapter)).length === 0) return;
  await adapter.transaction(async executor => {
    for (const { branchId, source } of await oldForksOf(executor)) {
      await copyWatermarks(sm.rx, executor, source, branchId);
    }
  });
}

/** 逐页核对时一页取多少条 */
const SCAN_PAGE_SIZE = 1000;

/** 远端这条分支上、水位以内、不是本机推的变更：每个仓库最早的一条 */
async function earliestForeignIds(
  sm: SyncManager,
  remote: AiaoRxAdapterRemoteBase,
  branchId: string,
  inherited: readonly AiaoRxSync[]
): Promise<ReadonlyMap<string, number>> {
  const repositories = inherited.map(repositoryKey);
  const readPage = (sinceId: number, limit: number) =>
    remote.pullChanges(sinceId, limit, repositories, undefined, branchId);
  const throughId = Math.max(...inherited.map(record => record.lastPullRemoteChangeId ?? 0));
  // 新版本建的分支几乎都停在这里：一条都没有，或者只有分出来之后推的
  const [first] = await readPage(0, 1);
  if (!first || first.id > throughId) return new Map();
  const changes = await pullThrough(sinceId => readPage(sinceId, SCAN_PAGE_SIZE), {
    sinceId: first.id - 1,
    throughId,
    limit: SCAN_PAGE_SIZE
  });
  const { adapter } = await sm.getLocalRepositories();
  const foreign = await selectForeignChanges(adapter.getRepository(AiaoRxChange), changes, sm.rx.context.clientId);
  // id 递增，从后往前写，留下的是每个仓库最早的一条
  return new Map(foreign.reverse().map(change => [repositoryKey(change), change.id]));
}

/**
 * 第一次在一条分支上拉取之前，核对远端同名分支在水位以内有没有别人的变更；有就把水位退到最早那条之前。
 *
 * @param sm - 同步管理器
 * @param remote - 远端适配器
 * @param branchId - 当前分支
 * @param records - 这一次要拉的仓库的同步记录
 * @returns 顺序与入参相同；水位退过的是更新之后的那一条
 *
 * @remarks
 * 水位以内会有别人变更的两种情形：离线建分支时查不了远端重名，别的设备早就往同名分支推过；
 * 旧版本建的分支补的是父分支现在的进度（{@link adoptOldForks}），别的设备在那之前也往这条分支推过。照着水位拉就永远拿不到。
 *
 * 自己推的不算。新版本建的分支上，自己推的一定比水位大；旧版本建的分支不一定：推完之后父分支又往前拉过，补上的水位就盖过了它。
 *
 * 只退到那条变更之前，不清空：更早的变更本机都有，从头重放会拿别人更早的值盖回自己推过的值。
 *
 * @internal
 */
export async function settleInheritedWatermarks(
  sm: SyncManager,
  remote: AiaoRxAdapterRemoteBase,
  branchId: string,
  records: readonly AiaoRxSync[]
): Promise<AiaoRxSync[]> {
  const inherited = branchId === MAIN_BRANCH_ID ? [] : records.filter(isInherited);
  if (inherited.length === 0) return [...records];
  const foreignIds = await earliestForeignIds(sm, remote, branchId, inherited);
  if (foreignIds.size === 0) return [...records];
  const { adapter } = await sm.getLocalRepositories();
  const repository = adapter.getRepository(AiaoRxSync);
  return Promise.all(
    records.map(record => {
      const foreignId = foreignIds.get(repositoryKey(record));
      const missed =
        foreignId !== undefined && isInherited(record) && foreignId <= (record.lastPullRemoteChangeId ?? 0);
      return missed ?
          repository.update(record, { lastPullRemoteChangeId: foreignId - 1, updatedAt: new Date() })
        : record;
    })
  );
}
