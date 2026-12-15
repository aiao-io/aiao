/**
 * @fileoverview 切分支与在途保存随机交错（浏览器层，主线程 + IndexedDB）。
 *
 * @remarks
 * `workingTreeSwitchWindowConformanceSuite` 把切分支窗口钉成确定的时序，六个后端一起跑；这里在真实的浏览器存储上让保存在
 * 随机时刻与 `switchBranch()` 交错，问同一件事：每一次报成功的保存，要么落在切换后的分支上（工作树里有它的条目），要么留在
 * 发起时所在的分支上（切过去的分支读不到它）；既不能哪儿都没有，也不能串到切过去的分支的投影上却没有条目。
 *
 * 场景照 Admin 阶段 0 验证 V4 的形状：主干上 500 条记录，工作分支改过其中 300 条（未提交）；每一轮从工作分支切到主干，
 * 同时在切换开始后的某个时刻读出一条记录、改名并保存（偶数轮挑工作分支没改过的行，奇数轮挑改过的行）；落到主干上的保存
 * 读出条目、放弃后切回工作分支重放，让下一轮从同样的现场开始。
 */
import type { AiaoRx, UUID } from '@aiao/rx';
import type { AdapterCleanupTarget } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, expect, it } from 'vitest';
import { sqliteWasmFactory } from './sqlite-wasm-factory.js';

const ROUNDS = 40;
const ROWS = 500;
const CHANGED_ON_WORK = 300;

const opened: AdapterCleanupTarget[] = [];

afterEach(async () => {
  for (const adapter of opened.splice(0)) {
    await adapter.rx.disconnectAll();
    await sqliteWasmFactory.cleanupAdapter?.(adapter);
  }
});

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function credentials(db: AiaoRx) {
  const status = await db.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  };
}

async function rename(db: AiaoRx, id: UUID, title: string): Promise<void> {
  const row = await firstValueFrom(db.entityManager.getRepository(ConformanceNote).get(id));
  row.title = title;
  await db.entityManager.saveMany([row]);
}

async function titleOf(db: AiaoRx, id: UUID): Promise<string | undefined> {
  const row = await firstValueFrom(db.entityManager.getRepository(ConformanceNote).get(id));
  return row.title;
}

/** 主干上 {@link ROWS} 条记录并提交，开出工作分支、改 {@link CHANGED_ON_WORK} 条（不提交）；返回主干分支与记录 id。 */
async function prepare(db: AiaoRx): Promise<{ trunk: string; ids: UUID[] }> {
  await db.workingTree.enable();
  const notes = Array.from({ length: ROWS }, (_, index) =>
    db.entityManager.instantiate(ConformanceNote, { title: `原值 ${index}`, body: null })
  );
  await db.entityManager.saveMany(notes);
  const committed = await db.workingTree.commit('种子', {
    ...(await credentials(db)),
    authorId: 'switch-window',
    operationId: crypto.randomUUID()
  });
  expect(committed.ok).toBe(true);
  const trunk = (await db.workingTree.status()).branchId;
  const { headCommitId } = await db.workingTree.listCommits({ limit: 1 });
  const branched = await db.workingTree.createBranchFromCommit('work', headCommitId!);
  expect(branched.ok).toBe(true);
  await db.versionManager.switchBranch('work');
  for (const note of notes.slice(0, CHANGED_ON_WORK)) note.title += '（工作分支）';
  await db.entityManager.saveMany(notes.slice(0, CHANGED_ON_WORK));
  return { trunk, ids: notes.map(note => note.id) };
}

it('切分支与在途保存随机交错：每次报成功的保存都在一条分支上，不丢、不串', { timeout: 120_000 }, async () => {
  const adapter = await sqliteWasmFactory.createAdapter<AdapterCleanupTarget>({
    entities: [ConformanceNote],
    plugins: [aiaoRxPluginHistory, aiaoRxPluginWorkingTree],
    persistent: true
  });
  opened.push(adapter);
  const db = adapter.rx;
  const { trunk, ids } = await prepare(db);
  const started = performance.now();
  await db.versionManager.switchBranch(trunk);
  const switchMs = performance.now() - started;
  await db.versionManager.switchBranch('work');

  const lost: unknown[] = [];
  const leaked: unknown[] = [];
  const landed = { trunk: 0, work: 0 };
  for (let round = 0; round < ROUNDS; round++) {
    const id = round % 2 === 0 ? ids[CHANGED_ON_WORK + round] : ids[round];
    const value = `第 ${round} 轮保存`;
    const switching = db.versionManager.switchBranch(trunk);
    const saving = wait(Math.round((round / ROUNDS) * switchMs * 1.2)).then(() => rename(db, id, value));
    await Promise.all([switching, saving]);

    const onTrunk = await titleOf(db, id);
    const { entries } = await db.workingTree.diff();
    const capturedOnTrunk = entries.some(entry => entry.entityId === id);
    if (entries.length > 0) await db.workingTree.discard(await credentials(db));
    await db.versionManager.switchBranch('work');
    if (capturedOnTrunk) {
      landed.trunk++;
      await rename(db, id, value);
    } else if ((await titleOf(db, id)) !== value) {
      lost.push({ round, id });
    } else if (onTrunk === value) {
      leaked.push({ round, id });
    } else {
      landed.work++;
    }
  }

  expect(lost, '报成功的保存既不在主干也不在工作分支上').toEqual([]);
  expect(leaked, '留在工作分支上的保存串到了主干的投影上').toEqual([]);
  expect(landed.trunk + landed.work).toBe(ROUNDS);
});
