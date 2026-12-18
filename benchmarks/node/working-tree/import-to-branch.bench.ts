/**
 * @fileoverview US-332 AC#4：1 万条记录、落后 100 个版本时，导入到非激活分支与「切换 → 导入 → 切回」的耗时对比。
 *
 * @remarks
 * 场景照 Admin 的拉取：远端主干先有 1 万条记录（100 个提交，各 100 条），之后再提交 100 个版本（各改 10 条）。
 * 两个本机库各自导入那 1 万条的历史，建工作分支、切过去、留 100 条未提交改动，然后：
 *
 * - 旧做法：切到主干 → `importCommits()` → 切回工作分支，三段分别计时；
 * - 新做法：`importCommitsToBranch()` 一步，导入进行中在工作分支上经普通写入口保存一条。
 *
 * 断言两件事：新做法比旧做法省掉两次切换（新做法耗时小于旧做法的两次切换加导入）；拉取窗口里主干镜像的工作树一直为空、
 * 那条保存留在工作分支上。PGlite memory 库，单进程顺序跑，数字只在同一次运行里比。
 *
 * 运行：node --experimental-strip-types benchmarks/node/working-tree/import-to-branch.bench.ts
 */

import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree';
import { ConformanceNote, WORKING_TREE_CONFORMANCE_USER_ID } from '@aiao/rx-plugin-working-tree/testing';
import { firstValueFrom } from 'rxjs';

import {
  applyUncommittedUnits,
  buildWorkingTreeFixturePlan,
  fixtureCommitOptions,
  type WorkingTreeFixturePlan
} from './working-tree-fixture.ts';

const BEHIND_VERSIONS = 100;
const UPDATES_PER_VERSION = 10;
const WORK = 'bench-work';

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message);
};

/** 取出一定存在的值；不在就是夹具坏了，当场报出是哪一个 */
const required = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`${what} 不存在`);
  return value;
};

/** 远端主干在 1 万条之上再提交 `BEHIND_VERSIONS` 个版本，返回这些版本的交换记录。 */
const remoteVersions = async (remote: AiaoRx, plan: WorkingTreeFixturePlan): Promise<CommitExchangeRecord[]> => {
  const base = required((await remote.workingTree.listCommits({ limit: 1 })).headCommitId, '远端主干的头提交');
  const notes = plan.commitPlans.flatMap(commit => commit.notes);
  const repository = remote.entityManager.getRepository(ConformanceNote);
  for (let version = 0; version < BEHIND_VERSIONS; version++) {
    for (let unit = 0; unit < UPDATES_PER_VERSION; unit++) {
      const row = await firstValueFrom(repository.get(notes[(version * UPDATES_PER_VERSION + unit) * 7].id));
      row.title = `v${version}-${unit}`;
      await remote.entityManager.save(row);
    }
    const result = await remote.workingTree.commit(
      `远端第 ${version} 版`,
      await fixtureCommitOptions(remote, `v${version}`)
    );
    assert(result.ok, `远端第 ${version} 版没有落库`);
  }
  return [...(await remote.workingTree.exportCommits({ afterCommitId: base })).commits];
};

/** 一个本机库：导入远端那 1 万条的历史，切到工作分支、留 100 条未提交改动。 */
const localDevice = async (history: readonly CommitExchangeRecord[], plan: WorkingTreeFixturePlan) => {
  const local = await createDatabase();
  const imported = await local.workingTree.importCommits(history, await fixtureCommitOptions(local, 'history'));
  assert(imported.ok, `本机导入历史被拒：${JSON.stringify(imported)}`);
  const trunk = (await local.workingTree.status()).branchId;
  await local.versionManager.createBranch(WORK);
  await local.versionManager.switchBranch(WORK);
  await applyUncommittedUnits(local, plan, 1);
  assert((await local.workingTree.status()).entryCount === plan.uncommittedUnits, '工作分支的未提交改动数不对');
  return { local, trunk };
};

/**
 * 一个只装历史与工作树插件的 PGlite memory 库。
 *
 * @remarks
 * 不用 `createWorkingTreeFixtureDatabase()`：那份库装了同步插件，笔记实体在那里走通用同步推送，导入按 `synced` 拒绝——
 * 导入与通用实体同步同时用在同一批实体上不受支持（US-319），而 Admin 的团队库也不装通用同步。
 */
const createDatabase = async (): Promise<AiaoRx> => {
  const database = new AiaoRx({
    dbName: `import-to-branch-bench-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    context: { userId: WORKING_TREE_CONFORMANCE_USER_ID },
    entities: [ConformanceNote],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  database.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  database.use(aiaoRxPluginWorkingTree);
  database.use(aiaoRxPluginHistory);
  await database.connect('pglite');
  await database.workingTree.enable();
  return database;
};

/** 远端主干的 1 万条记录：fixture 的 100 个提交，各新建 100 条。 */
const seedRemote = async (remote: AiaoRx, plan: WorkingTreeFixturePlan): Promise<void> => {
  for (const commit of plan.commitPlans) {
    for (const note of commit.notes) {
      await remote.entityManager.save(new ConformanceNote({ id: note.id, title: note.title, body: note.body }));
    }
    const result = await remote.workingTree.commit(
      commit.message,
      await fixtureCommitOptions(remote, `seed-${commit.index}`)
    );
    assert(result.ok, `远端第 ${commit.index} 个种子提交没有落库`);
  }
};

const time = async <T>(run: () => Promise<T>): Promise<{ value: T; ms: number }> => {
  const started = performance.now();
  const value = await run();
  return { value, ms: performance.now() - started };
};

const main = async (): Promise<void> => {
  const plan = buildWorkingTreeFixturePlan();
  const remote = await createDatabase();
  await seedRemote(remote, plan);
  const history = [...(await remote.workingTree.exportCommits()).commits];
  const versions = await remoteVersions(remote, plan);
  assert(versions.length === BEHIND_VERSIONS, `远端版本数是 ${versions.length}`);

  const legacy = await localDevice(history, plan);
  const toTrunk = await time(() => legacy.local.versionManager.switchBranch(legacy.trunk));
  const legacyImport = await time(async () =>
    legacy.local.workingTree.importCommits(versions, await fixtureCommitOptions(legacy.local, 'pull'))
  );
  assert(legacyImport.value.ok, `旧做法的导入被拒：${JSON.stringify(legacyImport.value)}`);
  const back = await time(() => legacy.local.versionManager.switchBranch(WORK));
  const legacyTotal = toTrunk.ms + legacyImport.ms + back.ms;

  const current = await localDevice(history, plan);
  const trunkBefore = required(
    (await current.local.workingTree.branchSummary(current.trunk)).branches.find(
      branch => branch.branchId === current.trunk
    ),
    '导入前的主干镜像'
  );
  const note = current.local.entityManager.instantiate(ConformanceNote, { title: '拉取期间保存', body: null });
  const [inactiveImport] = await Promise.all([
    time(() =>
      current.local.workingTree.importCommitsToBranch(current.trunk, versions, {
        expectedHeadRevision: trunkBefore.headRevision
      })
    ),
    note.save()
  ]);
  assert(inactiveImport.value.ok, `新做法的导入被拒：${JSON.stringify(inactiveImport.value)}`);
  const after = await current.local.workingTree.branchSummary(current.trunk);
  const trunkAfter = required(
    after.branches.find(branch => branch.branchId === current.trunk),
    '导入后的主干镜像'
  );
  const work = required(
    after.branches.find(branch => branch.branchId === WORK),
    '工作分支'
  );
  assert(trunkAfter.entryCount === 0, `拉取窗口里有 ${trunkAfter.entryCount} 条写入落到了主干镜像`);
  assert(work.entryCount === plan.uncommittedUnits + 1, `工作分支的未提交改动是 ${work.entryCount}`);
  assert((await current.local.versionManager.getCurrentBranch())?.id === WORK, '激活分支变了');

  const report = {
    records: plan.entities,
    behindVersions: BEHIND_VERSIONS,
    legacy: {
      switchToTrunkMs: Math.round(toTrunk.ms),
      importMs: Math.round(legacyImport.ms),
      switchBackMs: Math.round(back.ms),
      totalMs: Math.round(legacyTotal)
    },
    inactiveBranchImportMs: Math.round(inactiveImport.ms),
    savedMs: Math.round(legacyTotal - inactiveImport.ms),
    trunkEntryCountAfterPull: trunkAfter.entryCount
  };
  console.log(JSON.stringify(report, null, 2));
  assert(inactiveImport.ms < legacyTotal, '导入到非激活分支没有比「切换 → 导入 → 切回」快');
  await Promise.all([remote, legacy.local, current.local].map(database => database.disconnectAll()));
};

await main();
