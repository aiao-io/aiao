/**
 * ADMIN-US-246 步骤一的开工验证（技术笔记「本机库的结构升级」「工作树」）：启用了版本能力的已有工作台副本，应用新注册一个实体
 * （加表）之后重开，切分支、导入、放弃修改与挂上已有工作树是否照常。
 *
 * 副本按 `teamDatabaseOptions()` 建、经 `openTeamDatabase()` 打开，与三端应用的工作台副本同一份配置，只是本地适配器换成 Node 里
 * 能跑的 PGlite、库落在临时目录（关闭之后同一作用域重开读到同一份数据，模拟升级前后的同一台设备）。升级前只注册资产三个实体，
 * 升级后多注册 planning 两个实体（项目、里程碑）：连接时平台补建缺的实体表（`AiaoRx.#ensureEntityTables`）。
 * sqlite-wasm 只在浏览器里跑，平台在那边的补建与写入由 `rx-adapter-sqlite-wasm` 的 `existing-db-new-entity.spec.ts` 覆盖。
 */
import { AiaoRx, type EntityType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Records } from '../model.js';
import {
  openTeamDatabase,
  teamDatabaseOptions,
  type TeamDatabase,
  type TeamDatabaseFactory,
  type TeamScope,
  type TreeStatus
} from './team-database.js';
import { assetEntities, planningEntities } from './team-entities.testing.js';
import { grantsSession, teamIdentity } from './team-fixture.testing.js';
import { insertRecords } from './team.testing.js';

// 每个用例要起好几次 PGlite（落盘），全量并行时排队超过默认时限
vi.setConfig({ testTimeout: 120_000 });

/** 升级前的注册清单（资产）与升级后的（多了 planning 两个实体）。 */
const before = assetEntities;
const after: readonly EntityType[] = [...assetEntities, ...planningEntities];
/** 升级前后各自的写入顺序：被引用的实体在前（写入要求顺序里的实体都已注册）。 */
const beforeOrder = ['AssetCategory', 'Asset', 'AssetEvent'];
const order = [...beforeOrder, 'Project', 'Milestone'];

let directory = '';
const opened: TeamDatabase[] = [];
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'admin-246-upgrade-'));
});
afterEach(async () => {
  for (const database of opened.splice(0)) await database.close();
  await rm(directory, { recursive: true, force: true });
});

/** 工作台副本工厂：前缀固定、库落在 `directory` 下，同一作用域在升级前后打开的是同一个库。 */
function factory(entities: readonly EntityType[], prefix: string): TeamDatabaseFactory {
  return (scope, identity) => {
    const database = new AiaoRx(teamDatabaseOptions(prefix, scope, identity, entities, 'pglite'));
    const dataDir = join(directory, database.config.dbName);
    return database.use(aiaoRxPluginHistory).adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { dataDir }));
  };
}

/** 一台设备：同一个作用域与前缀，按给定的注册清单打开工作台副本。 */
function device(name: string) {
  const scope: TeamScope = { userId: crypto.randomUUID(), teamId: 'team', appId: 'assets' };
  return {
    scope,
    async open(entities: readonly EntityType[]): Promise<TeamDatabase> {
      const database = await openTeamDatabase(
        factory(entities, name),
        scope,
        teamIdentity(scope),
        grantsSession(scope).session
      );
      opened.push(database);
      return database;
    },
    async close(database: TeamDatabase): Promise<void> {
      opened.splice(opened.indexOf(database), 1);
      await database.close();
    }
  };
}

const credentials = (status: TreeStatus) => ({
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

/** 把工作树的全部修改存成一个版本，交回版本 ID。 */
async function commitAll(database: TeamDatabase, message: string): Promise<string> {
  const status = await database.tree.status();
  const result = await database.tree.commit(message, {
    ...credentials(status),
    authorId: database.scope.userId,
    operationId: crypto.randomUUID()
  });
  if (!result.ok) throw new Error(`版本「${message}」没有存下：${JSON.stringify(result.conflict)}`);
  return result.commitId;
}

/** 一条记录。 */
const row = (entity: string, fields: Records[string]['fields']): Records => ({
  [crypto.randomUUID()]: { entity, fields }
});
const idOf = (records: Records): string => Object.keys(records)[0];

/** 当前分支上一个实体的全部记录的指定字段（按 ID 排序）。 */
async function rowsOf(database: TeamDatabase, entity: string, ids: readonly string[], field: string) {
  const found = await database.readRecords(entity, ids, [field]);
  return Object.entries(found)
    .map(([id, value]) => ({ id, [field]: value.fields[field] }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** 升级前的副本：主干上存过一个版本（一个分类），交回副本与那个版本。 */
async function seeded(at: ReturnType<typeof device>) {
  const database = await at.open(before);
  const category = row('AssetCategory', { name: '电脑', description: null });
  await insertRecords(database, category, beforeOrder);
  const base = await commitAll(database, '主干种子');
  return { database, category: idOf(category), base };
}

describe('ADMIN-US-246 开工验证：已有工作台副本加表之后', () => {
  it('重开时补建新实体的表：旧记录与版本历史都在，新实体可写、修改进工作树并能存成版本', async () => {
    const at = device('upg1');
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
    const at = device('upg2');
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
    const at = device('upg3');
    const { database, base } = await seeded(at);
    const history = (await database.tree.exportCommits({})).commits;
    await at.close(database);

    // 另一台设备（新应用）：首次载入服务端那段历史，再存一个含新实体与资产修改的版本
    const other = device('upg3b');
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
    const at = device('upg4');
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
    const at = device('upg5');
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
