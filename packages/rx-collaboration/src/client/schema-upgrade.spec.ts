/**
 * ADMIN-US-246 步骤一的开工验证（技术笔记「本机库的结构升级」「工作树」）：启用了版本能力的已有工作台副本，应用新注册一个实体
 * （加表）之后重开，切分支、导入、放弃修改与挂上已有工作树是否照常。
 *
 * 升级前只注册资产三个实体，升级后多注册 planning 两个实体（项目、里程碑）：连接时平台补建缺的实体表
 * （`AiaoRx.#ensureEntityTables`）。副本怎么建见 `copy-device.testing.ts`；sqlite-wasm 那边的补建与写入由
 * `rx-adapter-sqlite-wasm` 的 `existing-db-new-entity.spec.ts` 覆盖。给已有实体加字段见 `added-columns.spec.ts`。
 */
import type { EntityType } from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commitAll, credentials, idOf, row, rowsOf, type CopyBench, type CopyDevice } from './copy-device.testing.js';
import { nodeCopyBench } from './copy-host-node.testing.js';
import { assetEntities, planningEntities } from './team-entities.testing.js';
import { insertRecords } from './team.testing.js';

/** 升级前的注册清单（资产）与升级后的（多了 planning 两个实体）。 */
const before = assetEntities;
const after: readonly EntityType[] = [...assetEntities, ...planningEntities];
/** 升级前后各自的写入顺序：被引用的实体在前（写入要求顺序里的实体都已注册）。 */
const beforeOrder = ['AssetCategory', 'Asset', 'AssetEvent'];
const order = [...beforeOrder, 'Project', 'Milestone'];

let bench: CopyBench;
beforeEach(async () => {
  bench = await nodeCopyBench();
});
afterEach(() => bench.dispose());

/** 升级前的副本：主干上存过一个版本（一个分类），交回副本与那个版本。 */
async function seeded(at: CopyDevice) {
  const database = await at.open(before);
  const category = row('AssetCategory', { name: '电脑', description: null });
  await insertRecords(database, category, beforeOrder);
  const base = await commitAll(database, '主干种子');
  return { database, category: idOf(category), base };
}

describe('ADMIN-US-246 开工验证：已有工作台副本加表之后', () => {
  it('重开时补建新实体的表：旧记录与版本历史都在，新实体可写、修改进工作树并能存成版本', async () => {
    const at = bench.device('upg1');
    const { database, category, base } = await seeded(at);
    await at.close(database);

    const upgraded = await at.open(after);
    expect(await rowsOf(upgraded, 'AssetCategory', [category], 'name')).toEqual([{ id: category, name: '电脑' }]);
    expect((await upgraded.tree.listCommits()).entries.map(entry => entry.commitId)).toContain(base);
    const project = row('Project', { title: '迁移', active: true });
    await insertRecords(upgraded, project, order);
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'main', entryCount: 1 });
    const { entries } = await upgraded.tree.diff();
    expect(entries.map(entry => [entry.entity, entry.operation])).toEqual([['Project', 'insert']]);
    const head = await commitAll(upgraded, '新实体的第一个版本');
    expect((await upgraded.tree.listCommits({ limit: 1 })).headCommitId).toBe(head);
  });

  it('切分支：升级前带未提交修改的分支切过去修改原样，在上面写新实体后切回主干再切回，两条分支互不影响', async () => {
    const at = bench.device('upg2');
    const { database, category, base } = await seeded(at);
    expect(await database.tree.createBranchFromCommit('feature', base)).toMatchObject({ ok: true });
    await database.switchBranch('feature');
    const asset = row('Asset', { name: '笔记本', status: '在用', categoryId: category });
    await insertRecords(database, asset, beforeOrder);
    await database.switchBranch('main');
    await at.close(database);

    const upgraded = await at.open(after);
    await upgraded.switchBranch('feature');
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'feature', entryCount: 1 });
    expect(await rowsOf(upgraded, 'Asset', [idOf(asset)], 'name')).toEqual([{ id: idOf(asset), name: '笔记本' }]);
    const project = row('Project', { title: '分支上的项目', active: null });
    await insertRecords(upgraded, project, order);
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'feature', entryCount: 2 });

    await upgraded.switchBranch('main');
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
    expect(await rowsOf(upgraded, 'Asset', [idOf(asset)], 'name')).toEqual([]);
    expect(await rowsOf(upgraded, 'Project', [idOf(project)], 'title')).toEqual([]);

    await upgraded.switchBranch('feature');
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'feature', entryCount: 2 });
    expect(await rowsOf(upgraded, 'Project', [idOf(project)], 'title')).toEqual([
      { id: idOf(project), title: '分支上的项目' }
    ]);
  });

  it('导入：另一台设备含新实体的版本快进导入，新实体的记录落进补建的表，工作树干净', async () => {
    const at = bench.device('upg3');
    const { database, base } = await seeded(at);
    const history = (await database.tree.exportCommits({})).commits;
    await at.close(database);

    // 另一台设备（新应用）：首次载入服务端那段历史，再存一个含新实体与资产修改的版本
    const other = bench.device('upg3b');
    const remote = await other.open(after);
    const loaded = await remote.tree.importCommits(history, credentials(await remote.tree.status()));
    expect(loaded).toMatchObject({ ok: true, headCommitId: base });
    const project = row('Project', { title: '导入的项目', active: true });
    const milestone = row('Milestone', { label: '一期', points: 3, due: null, projectId: idOf(project) });
    await insertRecords(remote, { ...project, ...milestone }, order);
    const next = await commitAll(remote, '带新实体的版本');
    const incoming = (await remote.tree.exportCommits({ afterCommitId: base })).commits;
    expect(incoming.map(commit => commit.commitId)).toEqual([next]);

    const upgraded = await at.open(after);
    const imported = await upgraded.tree.importCommits(incoming, credentials(await upgraded.tree.status()));
    expect(imported).toMatchObject({ ok: true, headCommitId: next });
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
    expect(await rowsOf(upgraded, 'Project', [idOf(project)], 'title')).toEqual([
      { id: idOf(project), title: '导入的项目' }
    ]);
    expect(await rowsOf(upgraded, 'Milestone', [idOf(milestone)], 'projectId')).toEqual([
      { id: idOf(milestone), projectId: idOf(project) }
    ]);
  });

  it('放弃修改：主干上新旧实体的未提交修改一起退回版本头，补建的表回到空', async () => {
    const at = bench.device('upg4');
    const { database, category } = await seeded(at);
    await at.close(database);

    const upgraded = await at.open(after);
    const project = row('Project', { title: '要放弃的项目', active: true });
    await insertRecords(upgraded, project, order);
    await upgraded.writeChanges(
      [{ operation: 'update', entity: 'AssetCategory', id: category, fields: { name: '改名' } }],
      order
    );
    expect(await upgraded.tree.status()).toMatchObject({ entryCount: 2 });

    const discarded = await upgraded.tree.discard(credentials(await upgraded.tree.status()));
    expect(discarded).toMatchObject({ ok: true, discardedCount: 2 });
    expect(await upgraded.tree.status()).toMatchObject({ entryCount: 0 });
    expect(await rowsOf(upgraded, 'AssetCategory', [category], 'name')).toEqual([{ id: category, name: '电脑' }]);
    expect(await rowsOf(upgraded, 'Project', [idOf(project)], 'title')).toEqual([]);
  });

  it('挂上已有工作树：升级前带未提交修改的工作树按新结构重建，修改逐条不变，新实体在工作树里可写', async () => {
    const at = bench.device('upg5');
    const { database, category, base } = await seeded(at);
    expect(await database.tree.createBranchFromCommit('wt', base)).toMatchObject({ ok: true });
    const checkouts = database.rx.workingTree.checkouts;
    const worktree = await checkouts.add('wt');
    await checkouts.mount(worktree.id);
    const asset = row('Asset', { name: '工作树里的资产', status: null, categoryId: category });
    await insertRecords(database, asset, beforeOrder);
    const pending = (await database.tree.diff()).entries.map(entry => [entry.entity, entry.entityId, entry.operation]);
    expect(pending).toEqual([['Asset', idOf(asset), 'insert']]);
    await checkouts.release(worktree.id);
    await at.close(database);

    const upgraded = await at.open(after);
    const again = upgraded.rx.workingTree.checkouts;
    const [listed] = (await again.list()).filter(item => item.id === worktree.id);
    expect(listed.schemaFingerprint).toBe(worktree.schemaFingerprint);
    await again.mount(worktree.id);
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'wt', entryCount: 1 });
    expect((await upgraded.tree.diff()).entries.map(entry => [entry.entity, entry.entityId, entry.operation])).toEqual(
      pending
    );
    expect(await rowsOf(upgraded, 'Asset', [idOf(asset)], 'name')).toEqual([
      { id: idOf(asset), name: '工作树里的资产' }
    ]);
    const [rebuilt] = (await again.list()).filter(item => item.id === worktree.id);
    expect(rebuilt.schemaFingerprint).not.toBe(worktree.schemaFingerprint);
    const project = row('Project', { title: '工作树里的项目', active: true });
    await insertRecords(upgraded, project, order);
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'wt', entryCount: 2 });
    await again.release(worktree.id);
    expect(await upgraded.tree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
  });
});
