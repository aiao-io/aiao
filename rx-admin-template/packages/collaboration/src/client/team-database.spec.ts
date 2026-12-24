import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxIdentityMismatchError,
  cloneEntityClasses,
  getEntityMetadata,
  PermissionDeniedError,
  RelationKind,
  SyncType,
  type AiaoRxGrant,
  type AiaoRxIdentity,
  type EntityMetadataOptions
} from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { SupabaseConfigError } from '@aiao/rx-adapter-supabase';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { teamAccessScope } from '../model.js';
import {
  openTeamDatabase,
  retryBusy,
  TEAM_GRANTS_ADAPTER,
  teamDatabaseName,
  teamDatabaseOptions,
  teamStorageGeneration,
  type TeamDatabase,
  type TeamDatabaseFactory,
  type TeamScope
} from './team-database.js';
import { assetEntities, assetEntitiesWith } from './team-entities.testing.js';
import { grantsSession, pgliteTeamFactory, teamIdentity } from './team-fixture.testing.js';
import { allRecords, insertRecords, MemoryTeamDatabase } from './team.testing.js';
import { testPointsKey } from './test-points.js';

const scope: TeamScope = { userId: crypto.randomUUID(), teamId: 'team', appId: 'assets' };
const identity = teamIdentity(scope);
const opened: TeamDatabase[] = [];
afterEach(async () => {
  for (const database of opened.splice(0)) await database.close();
});
/** 打开团队库：默认在线、调用者有 edit（授权来源的桩会话见 `grantsSession()`） */
async function open(
  create: TeamDatabaseFactory = pgliteTeamFactory(assetEntities),
  given: TeamScope = scope,
  grants = grantsSession(given)
): Promise<TeamDatabase> {
  return openTeamDatabase(create, given, teamIdentity(given), grants.session);
}
/** 团队实体的写权限（与 teamDatabaseOptions() 给克隆体的一样） */
const editRules = {
  create: { requires: 'edit' },
  update: { requires: 'edit' },
  delete: { requires: 'edit' }
} as const;
/** 不合约定的工厂：在合约定的基础上改一处。 */
function factory(change: {
  init?: boolean;
  userId?: string;
  synced?: boolean;
  history?: boolean;
  identity?: false;
  access?: false | string;
  remote?: false;
  inheritSync?: true;
  rules?: false;
  entityAccess?: false;
}) {
  return (given: TeamScope, bound: AiaoRxIdentity) => {
    const entities = cloneEntityClasses(
      [...assetEntities],
      change.entityAccess === false ? {}
      : change.rules === false ? { access: { scope: 'database' } }
      : { access: { scope: 'database' }, permissions: editRules }
    );
    const local = { adapter: 'pglite' };
    const access = change.access === undefined ? teamAccessScope(given) : change.access;
    const database = new AiaoRx({
      dbName: teamDatabaseName(`bad${Math.random().toString(36).slice(2, 8)}`, given),
      ...(change.identity === false ? {} : { identity: bound }),
      ...(access === false ? {} : { access: { scope: access } }),
      context: { userId: change.userId ?? given.userId },
      entities,
      sync:
        change.synced ? { local, remote: { adapter: TEAM_GRANTS_ADAPTER }, type: SyncType.Full }
        : change.remote === false ? { local, type: SyncType.None }
        : { local, remote: { adapter: TEAM_GRANTS_ADAPTER }, type: SyncType.None },
      ...(change.inheritSync ?
        {}
      : { syncOverrides: entities.map(entity => ({ entity, sync: { type: SyncType.None, local } })) })
    });
    if (change.history !== false) database.use(aiaoRxPluginHistory);
    database.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    if (change.init) database.init();
    return database;
  };
}

// 每个用例都要起 PGlite（WASM）：全量并行跑时冷启动会超过默认的 5 秒
vi.setConfig({ testTimeout: 30000 });
describe('工作台副本的打开选项（ADMIN-US-246）', () => {
  it('只读开关原样交给 AiaoRxOptions；接入方迁移之后总带着补列的那一条（ADMIN-US-292），不给时是可写、只有这一条', () => {
    const migrations = [{ name: 'noop', up: async () => undefined, down: async () => undefined }];
    const plain = teamDatabaseOptions('admin-workbench', scope, identity, assetEntities, 'pglite');
    expect(plain.readOnly).toBeUndefined();
    const addedColumns = expect.objectContaining({ name: expect.stringMatching(/^admin-added-columns-[0-9a-f]{20}$/) });
    expect(plain.migrations).toEqual([addedColumns]);
    const readOnly = teamDatabaseOptions('admin-workbench', scope, identity, assetEntities, 'pglite', {
      readOnly: true,
      migrations
    });
    expect(readOnly.readOnly).toBe(true);
    expect(readOnly.migrations).toEqual([migrations[0], addedColumns]);
    expect(readOnly.migrations?.[1].name).toBe(plain.migrations?.[0].name);
    expect({ ...readOnly, readOnly: undefined, migrations: undefined, entities: [], syncOverrides: [] }).toEqual({
      ...plain,
      readOnly: undefined,
      migrations: undefined,
      entities: [],
      syncOverrides: []
    });
  });

  it('打开工作台副本时把内核给的只读开关原样交给工厂；不给时交出空选项', async () => {
    const create = vi.fn(pgliteTeamFactory(assetEntities));
    const grants = grantsSession(scope);
    const readOnly = await openTeamDatabase(create, scope, identity, grants.session, { readOnly: true });
    opened.push(readOnly);
    expect(create).toHaveBeenLastCalledWith(scope, identity, { readOnly: true });
    await readOnly.close();
    opened.pop();
    opened.push(await openTeamDatabase(create, scope, identity, grants.session));
    expect(create).toHaveBeenLastCalledWith(scope, identity, {});
  });

  it('只读打开的副本：实体的写入口以 AiaoRxReadOnlyError 拒绝（应用的数据模式比工作台新时以只读打开）', async () => {
    const readOnlyFactory: TeamDatabaseFactory = (given, bound) =>
      new AiaoRx(
        teamDatabaseOptions(`ro${Math.random().toString(36).slice(2, 8)}`, given, bound, assetEntities, 'pglite', {
          readOnly: true
        })
      )
        .use(aiaoRxPluginHistory)
        .adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    const database = await open(readOnlyFactory);
    opened.push(database);
    expect(database.rx.readOnly).toBe(true);
    await expect(
      insertRecords(database, { [crypto.randomUUID()]: { entity: 'AssetCategory', fields: { name: '电脑' } } }, [
        'AssetCategory'
      ])
    ).rejects.toThrow(expect.objectContaining({ name: 'AiaoRxReadOnlyError' }));
  });
});

describe('团队库的库名：用户 × 团队 × 应用', () => {
  const uuid = () => crypto.randomUUID();
  it('前缀加作用域的 80 位散列：同一作用域永远同名，不同用户、团队或应用不共库，组合的切分方式不同也不撞名', () => {
    const scope = { userId: uuid(), teamId: uuid(), appId: 'assets' };
    const name = teamDatabaseName('admin-workbench', scope);
    expect(name).toMatch(/^admin-workbench-[0-9a-f]{20}$/);
    expect(teamDatabaseName('admin-workbench', { ...scope })).toBe(name);
    const names = new Set(
      [
        { userId: 'u1', teamId: 't1', appId: 'a1' },
        { userId: 'u2', teamId: 't1', appId: 'a1' },
        { userId: 'u1', teamId: 't2', appId: 'a1' },
        { userId: 'u1', teamId: 't1', appId: 'a2' },
        { userId: 'u1', teamId: 't1a', appId: '1' },
        { userId: 'u1t', teamId: '1', appId: 'a1' }
      ].map(item => teamDatabaseName('admin-workbench', item))
    );
    expect(names.size).toBe(6);
  });
  it('阶段 C 换代（ADMIN-US-290，D-42 第 4 项）：同一作用域的工作台副本换了新库名，阶段 C 之前的库名不再打开；订单库名不变', () => {
    const scope = { userId: 'u1', teamId: 't1', appId: 'a1' };
    expect(teamStorageGeneration).toBe(2);
    // 阶段 C 之前同一作用域的工作台副本库名（散列只含用户、团队与应用），换代之后不再是它
    expect(teamDatabaseName('admin-workbench', scope)).not.toBe('admin-workbench-2b8508e1222b3f0ba66b');
    expect(teamDatabaseName('admin-workbench', scope)).toMatch(/^admin-workbench-[0-9a-f]{20}$/);
    expect(teamDatabaseName('admin-workbench', scope, 'orders')).toBe('admin-workbench-1961b88f686e213c0e07');
  });
  it('库名短到 sqlite-wasm 的 IndexedDB 文件系统放得下（回滚日志「<库名>@0_1.sqlite.db-journal」不超过 63 字节），也不含被当作 URL 协议的冒号', () => {
    const name = teamDatabaseName('admin-workbench-vue', { userId: uuid(), teamId: uuid(), appId: 'a'.repeat(128) });
    expect(`${name}@0_1.sqlite.db-journal`.length).toBeLessThanOrEqual(63);
    expect(name).not.toContain(':');
    expect(() => teamDatabaseName('x'.repeat(21), { userId: uuid(), teamId: uuid(), appId: 'assets' })).toThrow(
      '工作台副本配置不正确'
    );
    expect(() => teamDatabaseName('admin:workbench', { userId: uuid(), teamId: uuid(), appId: 'assets' })).toThrow(
      '工作台副本配置不正确'
    );
  });
  it('长度按路径的 UTF-8 字节数算：非 ASCII 前缀字符数不多、字节数超了同样拒绝', () => {
    const given = { userId: uuid(), teamId: uuid(), appId: 'assets' };
    // 20 个字节恰好放得下；7 个汉字只有 7 个码元，却是 21 个字节
    expect(teamDatabaseName('x'.repeat(20), given)).toHaveLength(41);
    expect(() => teamDatabaseName('团'.repeat(7), given)).toThrow('工作台副本配置不正确');
    const journal = `${teamDatabaseName('团'.repeat(6), given)}@0_1.sqlite.db-journal`;
    expect(new TextEncoder().encode(journal).length).toBeLessThanOrEqual(63);
  });
});

describe('打开团队库：连接前装上 working-tree，空库上启用提交能力', () => {
  it('工厂交回未初始化的库：打开之后提交能力已启用、当前分支是镜像共享分支的 main，工作树干净', async () => {
    const database = await open();
    opened.push(database);
    expect(database.scope).toEqual(scope);
    expect(await database.rx.workingTree.isEnabled()).toBe(true);
    expect(await database.currentBranch()).toBe('main');
    expect(await database.tree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
    expect(database.rx.config.context?.userId).toBe(scope.userId);
    expect(database.rx.config.identity).toEqual(identity);
  });
  it('交出本机库实际建的唯一约束：声明唯一的字段、一对一关联、几个字段合起来唯一的索引；多对一与普通索引不在其中（ADMIN-US-229 AC#7）', async () => {
    const twin = { name: 'twin', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'Asset', nullable: true };
    const entities = assetEntitiesWith([], [twin] as EntityMetadataOptions['relations'], [
      { name: 'category_status', properties: ['categoryId', 'status'], unique: true },
      { name: 'status_folded', properties: ['status', 'name'], unique: true, normalized: true },
      { name: 'price', properties: ['purchasePrice'] }
    ]);
    const database = await open(pgliteTeamFactory(entities));
    opened.push(database);
    expect(database.uniqueRules('Asset')).toEqual([
      { fields: ['name'], normalized: false },
      { fields: ['twinId'], normalized: false },
      { fields: ['categoryId', 'status'], normalized: false },
      { fields: ['status', 'name'], normalized: true }
    ]);
    expect(database.uniqueRules('AssetEvent')).toEqual([]);
  });
  it('全局会话还没有 Supabase 客户端（认证未配置）时不打开，工厂都不调用', async () => {
    const create = vi.fn(pgliteTeamFactory(assetEntities));
    await expect(openTeamDatabase(create, scope, identity, { auth: undefined, online: true })).rejects.toMatchObject({
      code: 'configuration',
      message: '认证未配置'
    });
    expect(create).not.toHaveBeenCalled();
  });
  it('身份的主体不是作用域里的用户时不打开，工厂都不调用（ADMIN-US-222）', async () => {
    const create = vi.fn(pgliteTeamFactory(assetEntities));
    await expect(
      openTeamDatabase(create, scope, { ...identity, subject: crypto.randomUUID() }, grantsSession(scope).session)
    ).rejects.toMatchObject({
      code: 'configuration',
      message: '工作台副本配置不正确'
    });
    expect(create).not.toHaveBeenCalled();
  });
  it('每个账号一个团队库：A 写下的草稿，B 打开同一团队读不到；A 重新打开时草稿还在（ADMIN-US-222）', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'team-identity-'));
    try {
      const create = pgliteTeamFactory(assetEntities, directory);
      const other: TeamScope = { ...scope, userId: crypto.randomUUID() };
      const alice = await open(create);
      await insertRecords(alice, { [crypto.randomUUID()]: { entity: 'AssetCategory', fields: { name: '电脑' } } }, [
        'AssetCategory'
      ]);
      expect(await alice.tree.status()).toMatchObject({ entryCount: 1 });
      await alice.close();

      const bob = await open(create, other);
      expect(bob.rx.config.dbName).not.toBe(alice.rx.config.dbName);
      expect(await bob.tree.status()).toMatchObject({ entryCount: 0 });
      await bob.close();

      const again = await open(create);
      opened.push(again);
      expect(await again.tree.status()).toMatchObject({ entryCount: 1 });
    } finally {
      for (const database of opened.splice(0)) await database.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('以别的身份打开已绑定的团队库：连接报身份不匹配，库里的草稿原样保留（ADMIN-US-222，平台 US-035）', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'team-identity-'));
    try {
      const create = pgliteTeamFactory(assetEntities, directory);
      const alice = await open(create);
      await insertRecords(alice, { [crypto.randomUUID()]: { entity: 'AssetCategory', fields: { name: '电脑' } } }, [
        'AssetCategory'
      ]);
      await alice.close();

      // 篡改：库名与落盘位置仍是 A 的，身份换成另一个账号（绕过 openTeamDatabase 的约定检查，照它的做法装上 working-tree 再连）
      const forged = create(scope, { ...identity, subject: crypto.randomUUID() });
      forged.use(aiaoRxPluginWorkingTree);
      await expect(forged.connect('pglite')).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
      await forged.destroy();

      const again = await open(create);
      opened.push(again);
      expect(await again.tree.status()).toMatchObject({ entryCount: 1 });
    } finally {
      for (const database of opened.splice(0)) await database.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it.each([
    ['已经初始化过（working-tree 来不及在 init() 之前登记）', { init: true }],
    ['context.userId 不是当前用户', { userId: 'someone-else' }],
    ['库级同步不是 SyncType.None（导入拒绝写走通用同步的实体）', { synced: true }],
    ['没装 history 插件（切分支与从提交建分支要用它）', { history: false }],
    ['没按交给它的身份绑定库（ADMIN-US-222）', { identity: false as const }],
    ['没给库级作用域（ADMIN-US-224）', { access: false as const }],
    ['库级作用域不是这个团队应用的', { access: 'team:other:app:assets' }],
    ['没配授权来源的远端', { remote: false as const }],
    ['实体没有显式只存本地（继承「None + 两端」会被判成全量同步）', { inheritSync: true as const }],
    ['实体的增删改不要求 edit', { rules: false as const }],
    ['实体没取库级作用域', { entityAccess: false as const }]
  ])('不合约定的工厂一律拒绝：%s', async (_label, change) => {
    await expect(open(factory(change))).rejects.toMatchObject({
      code: 'configuration',
      message: '工作台副本配置不正确'
    });
  });
  it('刷新授权改写的是平台的簿记行，不当作本页保存的记录通知订阅者', async () => {
    const database = await open();
    opened.push(database);
    const written = vi.fn();
    database.onWrite(written);

    await database.refreshGrants();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(written.mock.calls.map(([write]) => write)).toEqual(written.mock.calls.map(() => undefined));
  });
  it('拒绝时关闭已经建立的连接', async () => {
    const destroy = vi.spyOn(AiaoRx.prototype, 'destroy');
    await expect(open(factory({ history: false }))).rejects.toMatchObject({
      code: 'configuration'
    });
    expect(destroy).toHaveBeenCalledTimes(1);
    destroy.mockRestore();
  });
  it('新增记录写入当前分支：保留记录标识、按给定的实体顺序写，写入经捕获进入工作树并通知订阅者；退订之后不再通知', async () => {
    const database = await open();
    opened.push(database);
    const written = vi.fn();
    const unsubscribe = database.onWrite(written);
    const [category, asset] = [crypto.randomUUID(), crypto.randomUUID()];
    await insertRecords(
      database,
      {
        [asset]: { entity: 'Asset', fields: { name: '笔记本', categoryId: category } },
        [category]: { entity: 'AssetCategory', fields: { name: '电脑' } }
      },
      ['AssetCategory', 'Asset', 'AssetEvent']
    );
    // 本地写入事件由适配器的变更管线在写入之后派发
    await vi.waitFor(() => expect(written).toHaveBeenCalled());
    expect(await database.tree.status()).toMatchObject({ entryCount: 2 });
    unsubscribe();
    written.mockClear();
    await insertRecords(database, { [crypto.randomUUID()]: { entity: 'AssetCategory', fields: { name: '桌椅' } } }, [
      'AssetCategory'
    ]);
    expect(await database.tree.status()).toMatchObject({ entryCount: 3 });
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(written).not.toHaveBeenCalled();
    await expect(insertRecords(database, { x: { entity: 'Unknown', fields: {} } }, ['Unknown'])).rejects.toMatchObject({
      code: 'invalid',
      message: '实体不受支持'
    });
  });
  it('记录的实体不在写入顺序里时整批拒绝，不静默丢掉那几条', async () => {
    const database = await open();
    opened.push(database);
    const records = {
      [crypto.randomUUID()]: { entity: 'AssetCategory', fields: { name: '电脑' } },
      [crypto.randomUUID()]: { entity: 'Asset', fields: { name: '笔记本' } }
    };
    await expect(insertRecords(database, records, ['AssetCategory'])).rejects.toMatchObject({
      code: 'invalid',
      message: '实体不受支持'
    });
    expect(await database.tree.status()).toMatchObject({ entryCount: 0 });
  });
  it('删除一条不再使用的分支：连同它导入的提交一起删掉；当前分支不能删', async () => {
    const database = await open();
    opened.push(database);
    const { headCommitId } = await database.tree.listCommits({ limit: 1 });
    expect(await database.tree.createBranchFromCommit('task/t/orphan', headCommitId!)).toMatchObject({ ok: true });
    const branches = async () =>
      (
        await firstValueFrom(
          database.rx.entityManager.getRepository(AiaoRxBranch).findAll({ where: { combinator: 'and', rules: [] } })
        )
      ).map(branch => branch.id);
    expect(await branches()).toContain('task/t/orphan');
    await database.removeBranch('task/t/orphan');
    expect(await branches()).not.toContain('task/t/orphan');
    await expect(database.removeBranch(await database.currentBranch())).rejects.toThrow();
  });
});

describe('版本图损坏的测试注入点 commit-graph（ADMIN-US-236 AC#3、AC#7）', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, testPointsKey);
  });

  it('挂了注入点时：切入、存版本、放弃与导出之前都带着操作与目标分支调用它，它抛出的错误原样交回、操作不执行；读状态与差异不经过它；没挂时照常', async () => {
    const database = await open();
    opened.push(database);
    const { headCommitId } = await database.tree.listCommits({ limit: 1 });
    expect(await database.tree.createBranchFromCommit('task/t/broken', headCommitId!)).toMatchObject({ ok: true });
    const main = await database.currentBranch();
    const calls: unknown[] = [];
    const corrupted = Object.assign(new Error('commit graph corrupted'), {
      code: 'commit_graph_corrupted',
      branchId: 'task/t/broken'
    });
    Reflect.set(globalThis, testPointsKey, {
      'commit-graph': (detail: { operation: string; branchId: string }) => {
        calls.push(detail);
        if (detail.branchId === 'task/t/broken') throw corrupted;
      }
    });
    await expect(database.switchBranch('task/t/broken')).rejects.toBe(corrupted);
    expect(await database.currentBranch()).toBe(main);
    await database.tree.exportCommits({ afterCommitId: headCommitId! });
    await database.tree.status();
    await database.tree.diff();
    expect(calls).toEqual([
      { operation: 'switch', branchId: 'task/t/broken' },
      { operation: 'export', branchId: main }
    ]);
    // 当前分支损坏：存版本与放弃同样被拒
    Reflect.set(globalThis, testPointsKey, {
      'commit-graph': (detail: { operation: string; branchId: string }) => {
        calls.push(detail);
        throw corrupted;
      }
    });
    await expect(database.tree.commit('m', { allowEmpty: true } as never)).rejects.toBe(corrupted);
    await expect(database.tree.discard({} as never)).rejects.toBe(corrupted);
    expect(calls.slice(-2)).toEqual([
      { operation: 'commit', branchId: main },
      { operation: 'discard', branchId: main }
    ]);
    Reflect.deleteProperty(globalThis, testPointsKey);
    await database.switchBranch('task/t/broken');
    expect(await database.currentBranch()).toBe('task/t/broken');
  });
});

/** 团队库里按实体名找注册的克隆 */
const cloneOf = (database: TeamDatabase, name: string) => {
  const found = database.rx.config.entities.find(type => getEntityMetadata(type).name === name);
  if (!found) throw new Error(`团队库里没有 ${name}`);
  return found;
};
/** 一条新分类（落库形态） */
const category = (name = `分类-${crypto.randomUUID().slice(0, 8)}`) => ({
  [crypto.randomUUID()]: { entity: 'AssetCategory', fields: { name } }
});
/** 写入被拒的原因：每条规则违规的 reason */
async function deniedReasons(write: Promise<unknown>): Promise<string[]> {
  const error = await write.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(PermissionDeniedError);
  return (error as PermissionDeniedError).violations.map(violation =>
    'reason' in violation ? String(violation.reason) : 'system'
  );
}

describe('团队库的授权快照：标准 Supabase 适配器只接身份与授权（ADMIN-US-224）', () => {
  it('AC#6 在线打开：只调用 rx_caller_grants()，没有表访问、日志表自检与频道订阅；快照来自远端，按这个团队应用判定', async () => {
    const grants = grantsSession(scope);
    const database = await open(undefined, scope, grants);
    opened.push(database);

    expect(grants.requests).toEqual(['rpc:rx_caller_grants']);
    expect(database.rx.grants.databaseScope).toBe(teamAccessScope(scope));
    // 授权函数另交出邮箱已验证的调用者自己的个人分区（ADMIN-US-285，用户端的购物车）；快照照收，判定只看这个团队应用
    expect(database.rx.grants.snapshot).toMatchObject({
      status: 'known',
      source: 'remote',
      grants: [
        { scope: teamAccessScope(scope), permissions: ['edit', 'read'] },
        { scope: `user:${scope.userId}`, permissions: ['edit', 'read'] }
      ]
    });
    expect(database.permits('edit')).toBe(true);
    expect(database.permits('manage')).toBe(false);
  });
  // 两条 AC 的标题是 requirements/ac-continuity.md 里的证据入口，改名须同时改那几行。
  // 标题里的「按记录写入」指 insertRecords()：把一批记录记成新增，经 writeChanges() 写（D-28 之后团队库唯一的写入口）。
  it('AC#1 有 edit：门面写入与按记录写入都照常进入任务工作树', async () => {
    const database = await open();
    opened.push(database);
    const type = cloneOf(database, 'AssetCategory');
    const entity = database.rx.entityManager.instantiate(type, { name: '电脑' });

    await database.rx.entityManager.getRepository(type).create(entity);
    await insertRecords(database, category(), ['AssetCategory']);

    expect(await database.tree.status()).toMatchObject({ entryCount: 2 });
  });
  it('AC#5 没有 edit 的成员绕过界面写：门面写入与按记录写入都在本地抛 PermissionDeniedError，不进工作树', async () => {
    const grants = grantsSession(scope, ['read', 'comment', 'review']);
    const database = await open(undefined, scope, grants);
    opened.push(database);
    const type = cloneOf(database, 'AssetCategory');
    const entity = database.rx.entityManager.instantiate(type, { name: '电脑' });

    expect(database.permits('edit')).toBe(false);
    expect(await deniedReasons(database.rx.entityManager.getRepository(type).create(entity))).toEqual([
      'missing-permission'
    ]);
    expect(await deniedReasons(insertRecords(database, category(), ['AssetCategory']))).toEqual(['missing-permission']);
    expect(await database.tree.status()).toMatchObject({ entryCount: 0 });
    // 只问过一次授权：被拒的写不发请求，服务端规则不变
    expect(grants.requests).toEqual(['rpc:rx_caller_grants']);
  });
  it('AC#3 从未在线取到快照（首次就离线冷启动）：一个请求都不发，授权未知，写入口全关', async () => {
    const grants = grantsSession(scope);
    grants.goOffline();
    const database = await open(undefined, scope, grants);
    opened.push(database);

    expect(grants.requests).toEqual([]);
    expect(database.rx.grants.snapshot.status).toBe('unknown');
    expect(database.permits('read')).toBe(false);
    expect(database.permits('edit')).toBe(false);
    expect(await deniedReasons(insertRecords(database, category(), ['AssetCategory']))).toEqual(['grants-unknown']);
    expect(await database.tree.status()).toMatchObject({ entryCount: 0 });
  });
  it('AC#4 在线取到过快照之后断网重开：不发请求，沿用上次的快照、照样能写；联网后第一次刷新先连上授权来源，降权随之生效', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'team-grants-'));
    try {
      const create = pgliteTeamFactory(assetEntities, directory);
      const grants = grantsSession(scope);
      const online = await open(create, scope, grants);
      await online.close();
      grants.goOffline();
      grants.requests.length = 0;

      const offline = await open(create, scope, grants);
      opened.push(offline);
      expect(grants.requests).toEqual([]);
      expect(offline.rx.grants.snapshot).toMatchObject({ status: 'known', source: 'remote' });
      expect(offline.permits('edit')).toBe(true);
      await insertRecords(offline, category(), ['AssetCategory']);
      expect(await offline.tree.status()).toMatchObject({ entryCount: 1 });

      // 离线时刷新什么都不做
      await offline.refreshGrants();
      expect(grants.requests).toEqual([]);

      grants.set(['read']);
      grants.goOnline();
      await offline.refreshGrants();
      expect(grants.requests).toEqual(['rpc:rx_caller_grants']);
      expect(offline.permits('edit')).toBe(false);
      expect(offline.permits('read')).toBe(true);
    } finally {
      for (const database of opened.splice(0)) await database.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('在线重开本机副本先读本机记录和缓存权限，随后刷新授权', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'team-local-first-'));
    try {
      const create = pgliteTeamFactory(assetEntities, directory);
      const grants = grantsSession(scope);
      const online = await open(create, scope, grants);
      opened.push(online);
      await insertRecords(online, category(), ['AssetCategory']);
      await online.close();
      opened.pop();
      grants.requests.length = 0;
      grants.set(['read']);

      const cached = await openTeamDatabase(create, scope, identity, grants.session, { localFirst: true });
      opened.push(cached);
      expect(grants.requests).toEqual([]);
      expect(cached.permits('edit')).toBe(true);
      expect(await cached.tree.status()).toMatchObject({ entryCount: 1 });
      await cached.refreshGrants();
      expect(grants.requests).toEqual(['rpc:rx_caller_grants']);
      expect(cached.permits('edit')).toBe(false);
      expect(cached.permits('read')).toBe(true);
    } finally {
      for (const database of opened.splice(0)) await database.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('AC#2 任务打开期间被降为只读：刷新授权之后不重开库，permits 与快照流都换成只读，写入被拒', async () => {
    const grants = grantsSession(scope);
    const database = await open(undefined, scope, grants);
    opened.push(database);
    const seen: boolean[] = [];
    const subscription = database.rx.grants.snapshot$.subscribe(snapshot =>
      seen.push(snapshot.has(teamAccessScope(scope), 'edit'))
    );

    grants.set(['read']);
    await database.refreshGrants();
    subscription.unsubscribe();

    expect(seen).toEqual([true, false]);
    expect(database.permits('edit')).toBe(false);
    expect(await deniedReasons(insertRecords(database, category(), ['AssetCategory']))).toEqual(['missing-permission']);
    expect(grants.requests).toEqual(['rpc:rx_caller_grants', 'rpc:rx_caller_grants']);
  });
  it('成员通知与主动检查交错：上一轮读到的管理权不能盖过下一轮的合并权', async () => {
    const database = await open();
    opened.push(database);
    const remote = await firstValueFrom(database.rx.remoteAdapter$);
    const previous = Promise.withResolvers<readonly AiaoRxGrant[]>();
    const latest = Promise.withResolvers<readonly AiaoRxGrant[]>();
    const read = vi
      .spyOn(remote, 'callerGrants')
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(latest.promise);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const notification = database.refreshGrants();
      const check = database.refreshGrants();
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      vi.setSystemTime(Date.now() + 1000);
      previous.resolve([{ scope: teamAccessScope(scope), permissions: ['read', 'manage'] }]);
      await notification;
      latest.resolve([{ scope: teamAccessScope(scope), permissions: ['read', 'merge'] }]);
      await check;
      expect(read).toHaveBeenCalledTimes(2);
      expect(database.permits('manage')).toBe(false);
      expect(database.permits('merge')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('前一次授权刷新报错时把错误交给调用方，后续检查仍读取最新权限', async () => {
    const grants = grantsSession(scope);
    const database = await open(undefined, scope, grants);
    opened.push(database);
    const failure = new Error('授权读取出错');
    vi.spyOn(database.rx.grants, 'refresh').mockRejectedValueOnce(failure);
    grants.set(['read']);
    const notification = database.refreshGrants();
    const check = database.refreshGrants();
    await expect(notification).rejects.toBe(failure);
    await check;
    expect(database.permits('edit')).toBe(false);
  });
  it('身份刚在线确认、网络随即断开：打开照常完成，刷新也不报错，都沿用库里的快照', async () => {
    const grants = grantsSession(scope);
    const database = await open(undefined, scope, grants);
    opened.push(database);
    grants.set(['read']);
    grants.dropNetwork();

    await database.refreshGrants();
    expect(database.permits('edit')).toBe(true);

    // 新库第一次打开就连不上：照常打开，授权未知
    const other: TeamScope = { ...scope, userId: crypto.randomUUID() };
    const unreachable = grantsSession(other);
    unreachable.dropNetwork();
    const first = await open(undefined, other, unreachable);
    opened.push(first);
    expect(unreachable.requests).toEqual(['rpc:rx_caller_grants']);
    expect(first.rx.grants.snapshot.status).toBe('unknown');
  });
  it('授权读取失败（服务端回 503）：照常打开，授权未知、写入被拒；服务端恢复后刷新即取到快照、可以写，不重开库（ADMIN-US-238 AC#9）', async () => {
    const other: TeamScope = { ...scope, userId: crypto.randomUUID() };
    const grants = grantsSession(other);
    grants.grantsUnavailable();
    const database = await open(undefined, other, grants);
    opened.push(database);
    expect(database.grantsStatus()).toBe('unknown');
    expect(database.permits('edit')).toBe(false);
    expect(await deniedReasons(insertRecords(database, category(), ['AssetCategory']))).toEqual(['grants-unknown']);
    // 仍答不上来：刷新不报错，仍未知
    await database.refreshGrants();
    expect(database.grantsStatus()).toBe('unknown');
    grants.grantsUnavailable(false);
    await database.refreshGrants();
    expect(database.grantsStatus()).toBe('known');
    expect(database.permits('edit')).toBe(true);
    await insertRecords(database, category(), ['AssetCategory']);
  });
  it.each([
    ['网关回 502，没有 PostgREST 错误码', { error: { message: 'An invalid response was received' }, status: 502 }],
    ['PostgREST 连不上数据库', { error: { code: 'PGRST003', message: 'Timed out acquiring connection' }, status: 504 }]
  ])(
    '连上之后授权读取这次没有答上来（%s）：以 unavailable 交给调用方，快照不动；恢复之后照常读到新的',
    async (_, failure) => {
      const grants = grantsSession(scope);
      const database = await open(undefined, scope, grants);
      opened.push(database);
      grants.set(['read']);
      grants.failGrants(failure);
      await expect(database.refreshGrants()).rejects.toMatchObject({
        name: 'CollaborationError',
        code: 'unavailable',
        message: '读取工作台数据失败，请稍后重试'
      });
      expect(database.permits('edit')).toBe(true);
      grants.failGrants(null);
      await database.refreshGrants();
      expect(database.permits('edit')).toBe(false);
    }
  );
  it.each([
    ['令牌过期', { error: { code: 'PGRST303', message: 'JWT expired' }, status: 401 }],
    [
      '没有执行权',
      { error: { code: '42501', message: 'permission denied for function rx_caller_grants' }, status: 403 }
    ]
  ])('连上之后授权读取被明确拒绝（%s）：原样抛出，不当成暂时不可用', async (_, failure) => {
    const grants = grantsSession(scope);
    const database = await open(undefined, scope, grants);
    opened.push(database);
    grants.failGrants(failure);
    await expect(database.refreshGrants()).rejects.toMatchObject({
      name: 'SupabaseDataError',
      code: failure.error.code
    });
  });
  it('团队项目没部署授权函数：打开失败（配置错误）并关闭已建立的连接', async () => {
    const destroy = vi.spyOn(AiaoRx.prototype, 'destroy');
    await expect(
      open(undefined, scope, grantsSession(scope, ['read', 'edit'], { deployed: false }))
    ).rejects.toBeInstanceOf(SupabaseConfigError);
    expect(destroy).toHaveBeenCalledTimes(1);
    destroy.mockRestore();
  });
  it('会话已换成别的账号（令牌的主体不是库绑定的身份）：连上授权来源时报身份不匹配，不读授权，打开失败', async () => {
    const grants = grantsSession(scope, ['read', 'edit'], { subject: crypto.randomUUID() });
    await expect(open(undefined, scope, grants)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(grants.requests).toEqual([]);
  });
});

describe('另一条连接持有写锁时重试（ADMIN-US-250）', () => {
  it('「database is locked」时等一会儿重试，直到成功；别的错误原样抛出；一直被占用就放弃', async () => {
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);
    let calls = 0;
    const flaky = async () => {
      calls++;
      if (calls < 3) throw new Error('sqlite-wasm execute() failed for SQL "DROP TRIGGER": database is locked');
      return 'switched';
    };
    await expect(retryBusy(flaky, wait)).resolves.toBe('switched');
    expect(waits).toEqual([50, 100]);
    await expect(retryBusy(() => Promise.reject(new Error('no such table')), wait)).rejects.toThrow('no such table');
    const locked = vi.fn(() => Promise.reject(new Error('SQLITE_BUSY')));
    await expect(retryBusy(locked, wait)).rejects.toThrow('SQLITE_BUSY');
    expect(locked).toHaveBeenCalledTimes(8);
  });
  it('平台自己退避过一轮（约 5 秒）仍撞锁：不再整体重来，直接报错；没到时长上限的照旧重来', async () => {
    let clock = 0;
    const wait = async (ms: number) => void (clock += ms);
    /** 每次都撞锁、各花 `cost` 毫秒的写。 */
    const lockedFor = (cost: number) =>
      vi.fn(async () => {
        clock += cost;
        throw new Error('database is locked');
      });
    const exhausted = lockedFor(4_775);
    await expect(retryBusy(exhausted, wait, () => clock)).rejects.toThrow('database is locked');
    expect(exhausted).toHaveBeenCalledTimes(1);
    const immediate = lockedFor(250);
    await expect(retryBusy(immediate, wait, () => clock)).rejects.toThrow('database is locked');
    expect(immediate).toHaveBeenCalledTimes(8);
  });
  it('第二个标签页打开时撞上另一条连接的写锁（连接时建触发器、或系统表迁移拿不到独占锁）：稍后整体重来，每次由工厂新建实例，撞锁的那次已关闭', async () => {
    const create = vi.fn(pgliteTeamFactory(assetEntities));
    const connect = AiaoRx.prototype.connect;
    const refusals = [
      new Error('sqlite-wasm execute() failed for SQL "DROP TRIGGER IF EXISTS": database is locked'),
      Object.assign(new Error('Cannot acquire the exclusive AiaoRx system migration lock'), {
        name: 'AiaoRxSystemMigrationLockError'
      })
    ];
    const refused = vi.spyOn(AiaoRx.prototype, 'connect').mockImplementation(function (this: AiaoRx, adapter: string) {
      const refusal = refusals.shift();
      return refusal ? Promise.reject(refusal) : connect.call(this, adapter);
    } as typeof connect);
    const destroy = vi.spyOn(AiaoRx.prototype, 'destroy');
    try {
      const database = await openTeamDatabase(create, scope, identity, grantsSession(scope).session);
      opened.push(database);
      expect(create).toHaveBeenCalledTimes(3);
      expect(destroy).toHaveBeenCalledTimes(2);
      expect(await database.currentBranch()).toBe('main');
    } finally {
      refused.mockRestore();
      destroy.mockRestore();
    }
  });
  it('打开时别的错误不重来：工厂只调用一次', async () => {
    const create = vi.fn(pgliteTeamFactory(assetEntities));
    const refused = vi.spyOn(AiaoRx.prototype, 'connect').mockRejectedValueOnce(new Error('no such table'));
    try {
      await expect(openTeamDatabase(create, scope, identity, grantsSession(scope).session)).rejects.toThrow(
        'no such table'
      );
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      refused.mockRestore();
    }
  });
});

describe('按标识读记录与按变更写入（ADMIN-US-273；ADMIN-US-229 技术笔记的重放写入口）', () => {
  /** 打开团队库，写入两个分类与一项资产并存成版本：之后的写入相对这一版。 */
  async function seeded() {
    const database = await open();
    opened.push(database);
    const [office, spare, laptop] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await insertRecords(
      database,
      {
        [office]: { entity: 'AssetCategory', fields: { name: '办公' } },
        [spare]: { entity: 'AssetCategory', fields: { name: '备用' } },
        [laptop]: {
          entity: 'Asset',
          fields: { name: '笔记本', purchasePrice: 99, purchaseDate: '2026-11-30T00:00:00.000Z', categoryId: office }
        }
      },
      ['AssetCategory', 'Asset', 'AssetEvent']
    );
    const status = await database.tree.status();
    const committed = await database.tree.commit('起点', {
      expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision,
      authorId: scope.userId,
      operationId: crypto.randomUUID()
    });
    expect(committed.ok).toBe(true);
    return { database, office, spare, laptop };
  }

  it('按标识读：只取给定字段，日期写成 ISO 时刻文本、没有取值记为 null，不在当前分支上的不出现', async () => {
    const { database, office, laptop } = await seeded();
    expect(
      await database.readRecords(
        'Asset',
        [laptop, crypto.randomUUID()],
        ['name', 'status', 'purchaseDate', 'categoryId']
      )
    ).toEqual({
      [laptop]: {
        entity: 'Asset',
        fields: { name: '笔记本', status: '在用', purchaseDate: '2026-11-30T00:00:00.000Z', categoryId: office }
      }
    });
    expect(await database.readRecords('AssetCategory', [office], ['name', 'description'])).toEqual({
      [office]: { entity: 'AssetCategory', fields: { name: '办公', description: null } }
    });
  });

  it('写入只经按变更写入、读取只按标识读：撤下从本机数据导入之后（D-28），真实团队库与内存桩都不再交出按记录批量写入与整表读取', async () => {
    const database = await open();
    opened.push(database);
    const retired = ['writeRecords', 'readAllRecords'];
    expect(retired.filter(member => member in database)).toEqual([]);
    expect(retired.filter(member => member in new MemoryTeamDatabase(scope))).toEqual([]);
  });

  it('用例读一个实体在当前分支上的全部记录（先查标识再按标识读）：只取给定字段，取值形态同按标识读', async () => {
    const { database, office, spare } = await seeded();
    expect(await allRecords(database, 'AssetCategory', ['name', 'description'])).toEqual({
      [office]: { entity: 'AssetCategory', fields: { name: '办公', description: null } },
      [spare]: expect.objectContaining({ entity: 'AssetCategory' })
    });
    expect(await allRecords(database, 'AssetEvent', ['note'])).toEqual({});
  });

  it('按变更写入：新增、按字段修改与删除在同一个事务里写完，经捕获进入工作树并通知订阅者；修改只动给定的字段', async () => {
    const { database, office, spare, laptop } = await seeded();
    const written = vi.fn();
    database.onWrite(written);
    const fresh = crypto.randomUUID();
    await database.writeChanges(
      [
        {
          operation: 'update',
          entity: 'Asset',
          id: laptop,
          fields: { name: '新笔记本', purchaseDate: '2026-12-01T00:00:00.000Z' }
        },
        { operation: 'delete', entity: 'AssetCategory', id: spare },
        { operation: 'insert', entity: 'AssetCategory', id: fresh, fields: { name: '新增的', description: '说明' } }
      ],
      ['AssetCategory', 'Asset', 'AssetEvent']
    );
    await vi.waitFor(() => expect(written).toHaveBeenCalled());
    expect(await database.tree.status()).toMatchObject({ entryCount: 3 });
    const entries = (await database.tree.diff()).entries.map(entry => [entry.entityId, entry.operation]);
    expect(entries.sort()).toEqual(
      [
        [laptop, 'update'],
        [spare, 'delete'],
        [fresh, 'insert']
      ].sort()
    );
    expect(
      await database.readRecords('Asset', [laptop], ['name', 'purchasePrice', 'purchaseDate', 'categoryId'])
    ).toEqual({
      [laptop]: {
        entity: 'Asset',
        fields: { name: '新笔记本', purchasePrice: 99, purchaseDate: '2026-12-01T00:00:00.000Z', categoryId: office }
      }
    });
    expect(Object.keys(await database.readRecords('AssetCategory', [office, spare, fresh], ['name'])).sort()).toEqual(
      [office, fresh].sort()
    );
  });

  it('要改或要删的记录不在当前分支上、有变更的实体不在写入顺序里时整批拒绝，一条都不写', async () => {
    const { database, office } = await seeded();
    await expect(
      database.writeChanges(
        [
          { operation: 'update', entity: 'AssetCategory', id: office, fields: { name: '改了' } },
          { operation: 'delete', entity: 'AssetCategory', id: crypto.randomUUID() }
        ],
        ['AssetCategory']
      )
    ).rejects.toMatchObject({ code: 'missing', message: '记录不存在' });
    await expect(
      database.writeChanges([{ operation: 'delete', entity: 'Asset', id: office }], ['AssetCategory'])
    ).rejects.toMatchObject({ code: 'invalid', message: '实体不受支持' });
    expect(await database.tree.status()).toMatchObject({ entryCount: 0 });
    expect(await database.readRecords('AssetCategory', [office], ['name'])).toEqual({
      [office]: { entity: 'AssetCategory', fields: { name: '办公' } }
    });
  });
});
