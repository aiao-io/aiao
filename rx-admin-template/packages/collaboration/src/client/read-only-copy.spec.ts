/**
 * ADMIN-US-246 步骤二的开工验证（技术笔记「客户端判定与呈现」）：应用的数据模式比工作台新时，平台交付外部只读入参之前，
 * 工作台副本以 `AiaoRxOptions.readOnly: true` 打开（三端 EntityList 按 `rx.readOnly` 关掉新增、编辑与删除）。这里核对只读实例上
 * 导入、切分支与挂可写检出位能不能执行，以及本机工作台库（可写，下线之前与工作台副本同时开着）不被这些操作碰到——
 * `AiaoRxOptions.readOnly` 写明同一个类同时登记在只读与可写实例上时，静态调用落到可写的那个。
 *
 * 库按 `teamDatabaseOptions()` 建、经 `openTeamDatabase()` 打开（只多一个 `readOnly`），本地适配器是 Node 里能跑的 PGlite，
 * 库落在临时目录。
 */
import { AiaoRx, AiaoRxBranch, SyncType, type AiaoRxIdentity, type EntityType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom } from 'rxjs';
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
import { assetEntities } from './team-entities.testing.js';
import { grantsSession, teamIdentity } from './team-fixture.testing.js';
import { insertRecords } from './team.testing.js';

vi.setConfig({ testTimeout: 120_000 });

const order = ['AssetCategory', 'Asset', 'AssetEvent'];
let directory = '';
const opened: { close(): Promise<void> }[] = [];
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'admin-246-readonly-'));
});
afterEach(async () => {
  for (const database of opened.splice(0).reverse()) await database.close();
  await rm(directory, { recursive: true, force: true });
});

/** 工作台副本工厂：前缀固定、落盘；`readOnly` 为真时以只读实例打开（应用较新时的做法）。 */
function factory(prefix: string, readOnly: boolean): TeamDatabaseFactory {
  return (scope, identity) => {
    const database = new AiaoRx({ ...teamDatabaseOptions(prefix, scope, identity, assetEntities, 'pglite'), readOnly });
    const dataDir = join(directory, database.config.dbName);
    return database.use(aiaoRxPluginHistory).adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { dataDir }));
  };
}

async function open(scope: TeamScope, prefix: string, readOnly: boolean): Promise<TeamDatabase> {
  const database = await openTeamDatabase(
    factory(prefix, readOnly),
    scope,
    teamIdentity(scope),
    grantsSession(scope).session
  );
  opened.push(database);
  return database;
}

async function close(database: TeamDatabase): Promise<void> {
  opened.splice(opened.indexOf(database), 1);
  await database.close();
}

/** 本机工作台库（可写）：同一组业务实体的原类，同一个身份，装 history 与 working-tree（与副本同类的系统实体都登记在它上面）。 */
async function localDatabase(identity: AiaoRxIdentity, entities: readonly EntityType[]): Promise<AiaoRx> {
  const rx = new AiaoRx({
    dbName: `local-${crypto.randomUUID().slice(0, 8)}`,
    identity,
    context: { userId: 'userId' },
    entities: [...entities],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.use(aiaoRxPluginHistory).use(aiaoRxPluginWorkingTree);
  rx.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { dataDir: join(directory, 'local') }));
  await rx.connect('pglite');
  await rx.workingTree.enable();
  opened.push({ close: () => rx.destroy() });
  return rx;
}

const credentials = (status: TreeStatus) => ({
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

async function commitAll(database: TeamDatabase, message: string): Promise<string> {
  const result = await database.tree.commit(message, {
    ...credentials(await database.tree.status()),
    authorId: database.scope.userId,
    operationId: crypto.randomUUID()
  });
  if (!result.ok) throw new Error(`版本「${message}」没有存下`);
  return result.commitId;
}

const row = (entity: string, fields: Records[string]['fields']): Records => ({
  [crypto.randomUUID()]: { entity, fields }
});

/** 本机库此刻的分支（静态调用若落到本机库，这里会多出分支或换了当前分支）。 */
async function localBranches(rx: AiaoRx): Promise<string[]> {
  const all = { where: { combinator: 'and' as const, rules: [] } };
  const branches = await firstValueFrom(rx.entityManager.getRepository(AiaoRxBranch).findAll(all));
  return branches.map(branch => `${String(branch.id)}${branch.activated ? '*' : ''}`).sort();
}

describe('ADMIN-US-246 开工验证：只读打开的工作台副本（本机库同时开着）', () => {
  it('导入、切分支与挂上已有的可写检出位都能执行，写入口一律拒绝；本机库的分支与当前分支不变', async () => {
    const scope: TeamScope = { userId: crypto.randomUUID(), teamId: 'team', appId: 'assets' };
    // 可写时：主干一个版本，一条带未推送修改的分支，一个检出位
    const writable = await open(scope, 'ro', false);
    const category = row('AssetCategory', { name: '电脑', description: null });
    await insertRecords(writable, category, order);
    const base = await commitAll(writable, '主干种子');
    expect(await writable.tree.createBranchFromCommit('feature', base)).toMatchObject({ ok: true });
    expect(await writable.tree.createBranchFromCommit('wt', base)).toMatchObject({ ok: true });
    const worktree = await writable.rx.workingTree.checkouts.add('wt');
    const history = (await writable.tree.exportCommits({})).commits;
    await close(writable);

    // 另一台设备在主干上又存了一个版本（导入的来源）
    const other = await open({ ...scope, userId: crypto.randomUUID() }, 'ro-other', false);
    expect(await other.tree.importCommits(history, credentials(await other.tree.status()))).toMatchObject({ ok: true });
    await insertRecords(other, row('AssetCategory', { name: '打印机', description: null }), order);
    const next = await commitAll(other, '另一台设备的版本');
    const incoming = (await other.tree.exportCommits({ afterCommitId: base })).commits;
    await close(other);

    const local = await localDatabase(teamIdentity(scope), assetEntities);
    const localBefore = await localBranches(local);
    const readOnly = await open(scope, 'ro', true);
    expect(readOnly.rx.readOnly).toBe(true);

    // 写入口：实体的增改删（三端 EntityList 据此关掉入口）
    await expect(
      insertRecords(readOnly, row('AssetCategory', { name: '写不进', description: null }), order)
    ).rejects.toThrow(expect.objectContaining({ name: 'AiaoRxReadOnlyError' }));
    // 导入：快进到另一台设备的版本
    const imported = await readOnly.tree.importCommits(incoming, credentials(await readOnly.tree.status()));
    expect(imported).toMatchObject({ ok: true, headCommitId: next });
    // 切分支：切过去再切回来
    await readOnly.switchBranch('feature');
    expect(await readOnly.currentBranch()).toBe('feature');
    await readOnly.switchBranch('main');
    expect(await readOnly.currentBranch()).toBe('main');
    // 挂上已有的可写检出位，再挂回主检出位
    await readOnly.rx.workingTree.checkouts.mount(worktree.id);
    expect(await readOnly.tree.status()).toMatchObject({ branchId: 'wt' });
    await readOnly.rx.workingTree.checkouts.release(worktree.id);
    expect(await readOnly.tree.status()).toMatchObject({ branchId: 'main' });

    // 本机库没被碰到
    expect(await localBranches(local)).toEqual(localBefore);
    expect((await local.workingTree.listCommits()).entries.map(entry => entry.commitId)).not.toContain(next);
  });
});
