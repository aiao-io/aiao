import {
  AiaoRx,
  AiaoRxChange,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  SyncType,
  uuid,
  type EntityType,
  type MigrationType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { cloneEntityClasses } from '@aiao/rx/testing';
import sqliteWasmAsyncUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';

@Entity({ name: 'UpgradeOld', tableName: 'upgrade_old', properties: [{ name: 'title', type: PropertyType.string }] })
class UpgradeOld extends EntityBase {
  title!: string;
}

@Entity({ name: 'UpgradeNew', tableName: 'upgrade_new', properties: [{ name: 'title', type: PropertyType.string }] })
class UpgradeNew extends EntityBase {
  title!: string;
}

/** `UpgradeOld` 的下一版：多一个可空字段、一个带默认值的字段 */
@Entity({
  name: 'UpgradeOld',
  tableName: 'upgrade_old',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'note', type: PropertyType.string, nullable: true },
    { name: 'pinned', type: PropertyType.boolean, default: false }
  ]
})
class UpgradeOldWithFields extends EntityBase {
  title!: string;
  note!: string | null;
  pinned!: boolean;
}

interface OpenOptions {
  readonly entities: EntityType[];
  readonly migrations?: MigrationType[];
  readonly workingTree?: boolean;
}

/**
 * 门禁补缺：**既有库 + 新版本多了一张记日志的实体表 + 引导期要开迁移事务**。
 *
 * @remarks
 * sqlite 侧每个带日志的事务开头都会按 `config.entities` 的**全部**实体重建变更触发器
 * （`#run_transaction` → `generate_table_set_trigger_sql`）。既有库上新实体的表要等到
 * `AiaoRx.#ensureEntityTables`（在系统迁移与接入方迁移**之后**）才补建，所以迁移那次事务
 * 若写日志，就会对一张还不存在的表 `CREATE TRIGGER`，整条 `connect()` 以
 * `no such table` 失败。工作树插件贡献了系统迁移，装了它的库每次 `connect()` 都会开这次事务
 * ——US-031 在 demo 既有库上加四张可排序树表时，打开即挂。
 *
 * 必须用持久 vfs：首装（`AiaoRxMigration` 表不存在）走的是一次性建全表，碰不到补建路径。
 */
const open = async ({ entities, migrations, workingTree }: OpenOptions, dbName: string) => {
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities,
    migrations,
    sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
  });
  rx.use(aiaoRxPluginHistory);
  if (workingTree) rx.use(aiaoRxPluginWorkingTree);
  rx.adapter(
    'sqlite-wasm',
    async db => new AiaoRxAdapterSqlite(db, { vfs: 'idb', batchTimeout: 1, wasmUrl: sqliteWasmAsyncUrl })
  );
  databases.push(rx);
  await rx.connect('sqlite-wasm');
  return rx;
};

const databases: AiaoRx[] = [];

/** 工作树插件后加的三张系统表：只读检出位的登记表（US-313）、提交的分叉点（US-314）与浅边界（US-329） */
const laterWorkingTreeTables = (rx: AiaoRx) =>
  rx.systemEntities.filter(EntityClass =>
    ['Worktree', 'CommitForkPoint', 'CommitShallow'].includes(getEntityMetadata(EntityClass).name)
  );

/** 提交工作树里的全部改动，交回提交 id。 */
const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const status = await rx.workingTree.status();
  const result = await rx.workingTree.commit(message, {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'working-tree-reopen',
    operationId: uuid()
  });
  if (!result.ok) throw new Error(`提交「${message}」没落库：${JSON.stringify(result.conflict)}`);
  return result.commitId;
};

const newDbName = () => `upg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

describe('既有库补建新实体表', () => {
  afterEach(async () => {
    const pending = databases.splice(0, databases.length);
    await Promise.all(pending.map(database => database.disconnectAll().catch(() => undefined)));
  });

  it('装了贡献系统迁移的插件时，connect() 补建出新表且新表可写', async () => {
    const dbName = newDbName();
    const first = await open({ entities: cloneEntityClasses([UpgradeOld]), workingTree: true }, dbName);
    await first.disconnectAll();

    const [Old, New] = cloneEntityClasses([UpgradeOld, UpgradeNew]);
    const second = await open({ entities: [Old, New], workingTree: true }, dbName);

    const created = await second.entityManager.getRepository(New).create(Object.assign(new New(), { title: 'n' }));
    expect(created.id).toBeTruthy();
  });

  // 工作树插件后加的两张系统表：只读检出位的登记表（US-313）与提交的分叉点（US-314）。在它们出现之前建的库上重开，
  // 连接期要把它们补建出来、旧数据与旧提交都还在；旧提交没有分叉点，从它建分支报 fork_point_unknown（RV-083 P2-3）
  it('工作树插件后加的系统表：既有库重开时补建，旧提交照常可读，旧提交建不了分支、新提交建得了', async () => {
    const dbName = newDbName();
    const [OldFirst] = cloneEntityClasses([UpgradeOld]);
    const first = await open({ entities: [OldFirst], workingTree: true }, dbName);
    await first.workingTree.enable();
    await first.entityManager.getRepository(OldFirst).create(Object.assign(new OldFirst(), { title: 'old' }));
    const oldCommit = await commitAll(first, 'old');
    // 退回两张表出现之前的形状。两张都是系统表、不在版本化域里，裸 DDL 不被写入门禁拦
    const firstAdapter = await firstValueFrom(first.localAdapter$);
    await firstAdapter.transaction(async executor => {
      for (const EntityClass of laterWorkingTreeTables(first)) {
        await executor.query(`DROP TABLE ${executor.tableRef(EntityClass)}`);
      }
    }, false);
    await first.disconnectAll();

    const [Old] = cloneEntityClasses([UpgradeOld]);
    const second = await open({ entities: [Old], workingTree: true }, dbName);
    const adapter = await firstValueFrom(second.localAdapter$);
    for (const EntityClass of laterWorkingTreeTables(second)) {
      expect(await adapter.isTableExisted(EntityClass)).toBe(true);
    }
    expect(
      await firstValueFrom(second.entityManager.getRepository(Old).find({ where: { combinator: 'and', rules: [] } }))
    ).toHaveLength(1);
    expect((await second.workingTree.listCommits()).entries.map(entry => entry.commitId)).toContain(oldCommit);
    await expect(second.workingTree.checkBranchFromCommit(oldCommit)).resolves.toEqual({
      ok: false,
      reason: 'fork_point_unknown'
    });

    await second.entityManager.getRepository(Old).create(Object.assign(new Old(), { title: 'new' }));
    const newCommit = await commitAll(second, 'new');
    await expect(second.workingTree.createBranchFromCommit('from-new', newCommit)).resolves.toMatchObject({ ok: true });
  });

  it('接入方配了迁移时，待执行迁移的写入照样进变更日志，随后补建新表', async () => {
    const dbName = newDbName();
    const first = await open({ entities: cloneEntityClasses([UpgradeOld]), migrations: [] }, dbName);
    await first.disconnectAll();

    const [Old, New] = cloneEntityClasses([UpgradeOld, UpgradeNew]);
    const migration: MigrationType = {
      name: 'seed-old',
      up: async executor => {
        await executor.getRepository(Old).create(Object.assign(new Old(), { title: 'seeded' }));
      },
      down: async () => undefined
    };
    const second = await open({ entities: [Old, New], migrations: [migration] }, dbName);

    const changes = await firstValueFrom(
      second.entityManager.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [{ field: 'entity', operator: '=', value: getEntityMetadata(Old).name }] }
      })
    );
    expect(changes.map(change => change.type)).toEqual(['INSERT']);
    const created = await second.entityManager.getRepository(New).create(Object.assign(new New(), { title: 'n' }));
    expect(created.id).toBeTruthy();
  });
});

describe('既有库的实体多了字段（US-045）', () => {
  afterEach(async () => {
    const pending = databases.splice(0, databases.length);
    await Promise.all(pending.map(database => database.disconnectAll().catch(() => undefined)));
  });

  it('不写迁移，connect() 就补上新列：旧行读得到默认值，新字段写得进去、也进变更日志', async () => {
    const dbName = newDbName();
    const [Old] = cloneEntityClasses([UpgradeOld]);
    const first = await open({ entities: [Old] }, dbName);
    await first.entityManager.getRepository(Old).create(Object.assign(new Old(), { title: 'old' }));
    await first.disconnectAll();

    const [Current] = cloneEntityClasses([UpgradeOldWithFields]);
    const second = await open({ entities: [Current] }, dbName);
    const repository = second.entityManager.getRepository(Current);
    const [row] = await firstValueFrom(repository.findAll({ where: { combinator: 'and', rules: [] } }));
    expect(row).toMatchObject({ title: 'old', note: null, pinned: false });

    await repository.update(row, { note: 'added', pinned: true });

    const changes = await firstValueFrom(
      second.entityManager.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [{ field: 'type', operator: '=', value: 'UPDATE' }] }
      })
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      patch: { note: 'added', pinned: true },
      inversePatch: { note: null, pinned: false }
    });
  });
});

/** 当前分支（或挂着的检出位）上一个实体的全部 `title`，排好序。 */
const titlesOf = async (rx: AiaoRx, EntityClass: EntityType): Promise<string[]> => {
  const rows = await firstValueFrom(
    rx.entityManager.getRepository(EntityClass).findAll({ where: { combinator: 'and', rules: [] } })
  );
  return rows.map(item => String((item as { title?: unknown }).title)).sort();
};

/** 三个捕获位：导入与放弃修改的凭据。 */
const credentialsOf = async (rx: AiaoRx) => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  };
};

/** 升级前的库：只注册旧实体、启用版本能力、主干上存过一个版本（一行旧实体）。 */
const seededBeforeUpgrade = async (dbName: string) => {
  const [Old] = cloneEntityClasses([UpgradeOld]);
  const rx = await open({ entities: [Old], workingTree: true }, dbName);
  await rx.workingTree.enable();
  await rx.entityManager.getRepository(Old).create(Object.assign(new Old(), { title: 'base' }));
  return { rx, Old, base: await commitAll(rx, 'base') };
};

/**
 * 升级后重开同一个库：多注册一个新实体，连接时补建它的表。
 *
 * @remarks
 * 前一个实例切过分支时，`disconnectAll()` 返回之后 idb VFS 还要稍等才放开库文件的写锁，紧接着在同一页面重开，连接开头的
 * `BEGIN EXCLUSIVE` 会撞锁：核心按写事务那一组退避重来，用尽才抛 `AiaoRxSystemMigrationLockError`。与工作台副本的打开例程一样稍后整体重来
 * （协作包 `openTeamDatabase()` 的 `retryBusy`），每次换一份新克隆的实体类：失败的那个实例还登记着上一份。
 */
const reopenUpgraded = async (dbName: string) => {
  for (let attempt = 0; ; attempt++) {
    const [Old, New] = cloneEntityClasses([UpgradeOld, UpgradeNew]);
    try {
      return { rx: await open({ entities: [Old, New], workingTree: true }, dbName), Old, New };
    } catch (error) {
      if (attempt >= 20 || !(error instanceof Error) || error.name !== 'AiaoRxSystemMigrationLockError') throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
};

/**
 * ADMIN-US-246 步骤一的开工验证：**启用了版本能力**的既有库补建新实体表之后，切分支、导入、放弃修改与挂上已有的可写检出位
 * 是否照常（产品工作台副本的本地后端就是 sqlite-wasm 主线程 + IndexedDB）。协作包里同一组验证跑在 PGlite 上
 * （`packages/rx-collaboration/src/client/schema-upgrade.spec.ts`）。
 */
describe('启用了版本能力的既有库补建新实体表之后', () => {
  afterEach(async () => {
    const pending = databases.splice(0, databases.length);
    await Promise.all(pending.map(database => database.disconnectAll().catch(() => undefined)));
  });

  it('切分支：升级前带未提交修改的分支切过去修改原样，在上面写新实体后切回主干再切回，两条分支互不影响', async () => {
    const dbName = newDbName();
    const first = await seededBeforeUpgrade(dbName);
    await expect(first.rx.workingTree.createBranchFromCommit('feature', first.base)).resolves.toMatchObject({
      ok: true
    });
    await first.rx.versionManager.switchBranch('feature');
    await first.rx.entityManager.getRepository(first.Old).create(Object.assign(new first.Old(), { title: 'feature' }));
    await first.rx.versionManager.switchBranch('main');
    await first.rx.disconnectAll();

    const { rx, Old, New } = await reopenUpgraded(dbName);
    await rx.versionManager.switchBranch('feature');
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'feature', entryCount: 1 });
    expect(await titlesOf(rx, Old)).toEqual(['base', 'feature']);
    await rx.entityManager.getRepository(New).create(Object.assign(new New(), { title: 'feature-new' }));
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'feature', entryCount: 2 });

    await rx.versionManager.switchBranch('main');
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
    expect(await titlesOf(rx, Old)).toEqual(['base']);
    expect(await titlesOf(rx, New)).toEqual([]);

    await rx.versionManager.switchBranch('feature');
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'feature', entryCount: 2 });
    expect(await titlesOf(rx, New)).toEqual(['feature-new']);
  });

  it('导入：另一个库含新实体的版本快进导入，新实体的行落进补建的表，工作树干净', async () => {
    const dbName = newDbName();
    const first = await seededBeforeUpgrade(dbName);
    const history = (await first.rx.workingTree.exportCommits({})).commits;
    await first.rx.disconnectAll();

    // 另一台设备（新版本）：首次载入同一段历史，再存一个含新实体与旧实体修改的版本
    const other = await reopenUpgraded(newDbName());
    await other.rx.workingTree.enable();
    await expect(other.rx.workingTree.importCommits(history, await credentialsOf(other.rx))).resolves.toMatchObject({
      ok: true,
      headCommitId: first.base
    });
    await other.rx.entityManager.getRepository(other.New).create(Object.assign(new other.New(), { title: 'n' }));
    await other.rx.entityManager.getRepository(other.Old).create(Object.assign(new other.Old(), { title: 'o' }));
    const next = await commitAll(other.rx, 'with-new');
    const incoming = (await other.rx.workingTree.exportCommits({ afterCommitId: first.base })).commits;
    expect(incoming.map(commit => commit.commitId)).toEqual([next]);

    const { rx, Old, New } = await reopenUpgraded(dbName);
    await expect(rx.workingTree.importCommits(incoming, await credentialsOf(rx))).resolves.toMatchObject({
      ok: true,
      headCommitId: next
    });
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
    expect(await titlesOf(rx, New)).toEqual(['n']);
    expect(await titlesOf(rx, Old)).toEqual(['base', 'o']);
  });

  it('放弃修改：主干上新旧实体的未提交修改一起退回版本头，补建的表回到空', async () => {
    const dbName = newDbName();
    const first = await seededBeforeUpgrade(dbName);
    await first.rx.disconnectAll();

    const { rx, Old, New } = await reopenUpgraded(dbName);
    await rx.entityManager.getRepository(New).create(Object.assign(new New(), { title: 'discard-me' }));
    const [base] = await firstValueFrom(
      rx.entityManager.getRepository(Old).findAll({ where: { combinator: 'and', rules: [] } })
    );
    await rx.entityManager.getRepository(Old).update(base, { title: 'renamed' });
    expect(await rx.workingTree.status()).toMatchObject({ entryCount: 2 });

    await expect(rx.workingTree.discard(await credentialsOf(rx))).resolves.toMatchObject({
      ok: true,
      discardedCount: 2
    });
    expect(await rx.workingTree.status()).toMatchObject({ entryCount: 0 });
    expect(await titlesOf(rx, Old)).toEqual(['base']);
    expect(await titlesOf(rx, New)).toEqual([]);
  });

  it('挂上已有可写检出位：升级前带未提交修改的检出位按新结构重建，修改原样，新实体在检出位里可写', async () => {
    const dbName = newDbName();
    const first = await seededBeforeUpgrade(dbName);
    await expect(first.rx.workingTree.createBranchFromCommit('wt', first.base)).resolves.toMatchObject({ ok: true });
    const worktree = await first.rx.workingTree.checkouts.add('wt');
    await first.rx.workingTree.checkouts.mount(worktree.id);
    await first.rx.entityManager.getRepository(first.Old).create(Object.assign(new first.Old(), { title: 'wt' }));
    expect(await first.rx.workingTree.status()).toMatchObject({ branchId: 'wt', entryCount: 1 });
    await first.rx.workingTree.checkouts.release(worktree.id);
    await first.rx.disconnectAll();

    const { rx, Old, New } = await reopenUpgraded(dbName);
    const checkouts = rx.workingTree.checkouts;
    expect((await checkouts.list()).find(item => item.id === worktree.id)?.schemaFingerprint).toBe(
      worktree.schemaFingerprint
    );
    await checkouts.mount(worktree.id);
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'wt', entryCount: 1 });
    expect(await titlesOf(rx, Old)).toEqual(['base', 'wt']);
    expect((await checkouts.list()).find(item => item.id === worktree.id)?.schemaFingerprint).not.toBe(
      worktree.schemaFingerprint
    );
    await rx.entityManager.getRepository(New).create(Object.assign(new New(), { title: 'wt-new' }));
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'wt', entryCount: 2 });
    await checkouts.release(worktree.id);
    expect(await rx.workingTree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
    expect(await titlesOf(rx, New)).toEqual([]);
  });
});
