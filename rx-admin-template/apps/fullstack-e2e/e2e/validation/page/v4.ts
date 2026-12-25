/**
 * V4（ADMIN-US-226 AC#4）：单个标签页里，拉取窗口内在途的保存不会静默留在主干镜像上。
 *
 * 拉取按 V2 的处置不再重建分支：切到主干镜像 → 导入 → 切回原分支。写脏检测（原型）：拉取窗口内（从切走到切回）只要有本地写入
 * （`TeamDatabase.onWrite`），就回到主干镜像核对工作树；有条目即视为写脏，读出条目、在主干镜像上放弃，再切回分支按条目重放，
 * 直到一个窗口内没有新的写入为止。每轮在拉取开始前后的随机时刻不经界面发起一次保存，另在窗口内故意直接写一次主干镜像。
 * 结束时逐条核对：落到主干镜像的写入都被发现并修复（修改不丢），其余保存都在发起时所在的分支上，主干镜像的工作树为空、
 * 头等于云端主干头。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import type { WorkingTreeDiffEntry } from '@aiao/rx-plugin-working-tree';
import { firstValueFrom } from 'rxjs';
import type { TeamDatabase } from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import { credentials, openSpace, Trunk } from './space.js';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 一轮里发生的写入与检测。 */
interface V4Round {
  /** 在途保存相对拉取开始的偏移（毫秒，负数在拉取之前发起）。 */
  saveOffset: number;
  /** 写脏检测回到主干镜像核对的次数。 */
  checks: number;
  /** 在主干镜像上发现并修复的条目数。 */
  repaired: number;
  /** 在途保存是否落到了主干镜像上（被发现并修复）。 */
  saveLandedOnMain: boolean;
  /** 在途保存发起与完成时拉取所处的阶段（诊断用）。 */
  savePhase: string;
  /** 本轮结束时主干镜像的工作树为空、头等于云端主干头。 */
  mainClean: boolean;
  mainHeadMatches: boolean;
}

export interface V4Result {
  rounds: V4Round[];
  /** 主干镜像上被发现并修复的写入总数（含故意的直写）。 */
  detected: number;
  /** 期望在分支上的修改里，结束时不在分支上的（应为空）：记录、期望值与实际值。 */
  lost: { id: string; expected: string; actual: string | undefined }[];
  /** 结束时主干镜像的工作树条目数与头是否等于云端主干头。 */
  mainEntries: number;
  mainHeadMatches: boolean;
}

function assetType(space: TeamDatabase): EntityType {
  return space.rx.config.entities.find(entity => getEntityMetadata(entity).name === 'Asset') as EntityType;
}

/** 把一条资产的状态改成 `status`（普通保存，落在保存那一刻的当前分支上）。 */
async function saveStatus(space: TeamDatabase, id: string, status: string): Promise<void> {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const [row] = await firstValueFrom(
    repository.find({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }, limit: 1 })
  );
  (row as unknown as { status: string }).status = status;
  await space.rx.entityManager.saveMany([row]);
}

/** 在当前分支上按条目重放（只处理更新：本验证里的写入都是改状态）。 */
async function replay(space: TeamDatabase, entries: readonly WorkingTreeDiffEntry[]): Promise<void> {
  for (const entry of entries) {
    const status = (entry.patch as { status?: string } | null)?.status;
    if (entry.operation !== 'update' || status === undefined)
      throw new Error(`unexpected entry on main: ${JSON.stringify(entry)}`);
    await saveStatus(space, entry.entityId, status);
  }
}

/**
 * 主干镜像上写脏的条目：读出、放弃，交给调用方重放到分支。先取凭据、按那一版工作树读条目，再带同一份凭据放弃：
 * 读与放弃之间又有写入落进来时放弃被拒（工作树修订号已变），整轮重来，不会把没读到的条目一起放弃掉。
 */
async function takeMainEntries(space: TeamDatabase): Promise<WorkingTreeDiffEntry[]> {
  for (let attempt = 1; attempt <= 20; attempt++) {
    const status = await space.tree.status();
    if (status.branchId !== 'main') throw new Error(`expected main, got ${status.branchId}`);
    if (status.entryCount === 0) return [];
    const expected = {
      expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision
    };
    const diff = await space.rx.workingTree.diff();
    if (diff.workingTreeRevision !== status.workingTreeRevision) continue;
    const discarded = await space.tree.discard(expected);
    if (discarded.ok) return [...diff.entries];
  }
  throw new Error('main working tree kept changing while taking its entries');
}

export async function runV4(options: { rounds?: number; records?: number }): Promise<V4Result> {
  const { rounds = 200, records = 500 } = options;
  const userId = 'v4-user';
  const space = await openSpace({ userId, teamId: `v4-${crypto.randomUUID()}`, appId: 'assets' }, 'v4');
  try {
    const trunk = new Trunk(userId);
    const seed = await space.tree.importCommits(trunk.seed(records), await credentials(space));
    if (!seed.ok) throw new Error(`seed import rejected: ${JSON.stringify(seed)}`);
    const branch = 'work';
    const created = await space.tree.createBranchFromCommit(branch, trunk.head!);
    if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
    await space.switchBranch(branch);
    // 分支上原有的未推送修改
    await saveStatus(space, trunk.assets[0], '原有修改');
    const expected = new Map<string, string>([[trunk.assets[0], '原有修改']]);
    // 拉取窗口（从切走到切回）内发生的本地写入：写脏检测的触发条件
    let inWindow = false;
    let windowWrites = 0;
    const unsubscribe = space.onWrite(() => {
      if (inWindow) windowWrites++;
    });
    const result: V4Round[] = [];
    let detected = 0;
    for (let round = 1; round <= rounds; round++) {
      // 每轮两条主干版本只改购入价，与分支上改的状态是不同字段，不会互相覆盖
      const versions = trunk.advance(2, 2);
      const saveOffset = Math.round(Math.random() * 60 - 10);
      const saveId = trunk.assets[1 + ((round - 1) % (trunk.assets.length / 2 - 1))];
      const saveValue = `保存-${round}`;
      expected.set(saveId, saveValue);
      const strayId = trunk.assets[trunk.assets.length - 1 - ((round - 1) % (trunk.assets.length / 2 - 1))];
      const strayValue = `直写-${round}`;
      expected.set(strayId, strayValue);
      // 在途保存：在拉取开始前后的随机时刻发起（负偏移在拉取之前），不经界面、不等拉取
      let phase = 'before';
      let savePhase = '';
      const save = (saveOffset < 0 ? Promise.resolve() : wait(saveOffset)).then(async () => {
        const startPhase = phase;
        await saveStatus(space, saveId, saveValue);
        savePhase = `${startPhase}->${phase}`;
      });
      if (saveOffset < 0) await wait(-saveOffset);
      // —— 拉取：切到主干镜像 → 导入 → 切回原分支 ——
      windowWrites = 0;
      inWindow = true;
      const captured: WorkingTreeDiffEntry[] = [];
      phase = 'switching-to-main';
      await space.switchBranch('main');
      phase = 'on-main';
      await saveStatus(space, strayId, strayValue); // 故意在窗口内直接写主干镜像
      captured.push(...(await takeMainEntries(space)));
      let imported = await space.tree.importCommits(versions, await credentials(space));
      if (!imported.ok && imported.reason === 'dirty_working_tree') {
        captured.push(...(await takeMainEntries(space)));
        imported = await space.tree.importCommits(versions, await credentials(space));
      }
      if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
      captured.push(...(await takeMainEntries(space)));
      phase = 'switching-back';
      await space.switchBranch(branch);
      phase = 'on-branch';
      inWindow = false;
      // 等在途写入落地；窗口内有过故意直写之外的写入，就回主干镜像再核对一次
      await save;
      let checks = 0;
      let mainClean = false;
      let mainHeadMatches = false;
      if (windowWrites > 1) {
        checks++;
        inWindow = true;
        await space.switchBranch('main');
        captured.push(...(await takeMainEntries(space)));
        // 本轮的不变量：此刻没有在途写入，主干镜像的工作树为空、头等于云端主干头
        mainClean = (await space.tree.status()).entryCount === 0;
        mainHeadMatches = (await space.tree.listCommits({ limit: 1 })).headCommitId === trunk.head;
        await space.switchBranch(branch);
        inWindow = false;
      }
      await replay(space, captured);
      detected += captured.length;
      result.push({
        saveOffset,
        checks,
        repaired: captured.length,
        saveLandedOnMain: captured.some(entry => entry.entityId === saveId),
        savePhase,
        mainClean,
        mainHeadMatches
      });
    }
    unsubscribe();
    // 核对：分支上的值都是期望的最终值
    const repository = space.rx.entityManager.getRepository(assetType(space));
    const rows = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] }, limit: records }));
    const actual = new Map(
      rows.map(row => {
        const value = row as unknown as { id: string; status: string };
        return [value.id, value.status];
      })
    );
    const lost = [...expected]
      .filter(([id, value]) => actual.get(id) !== value)
      .map(([id, value]) => ({ id, expected: value, actual: actual.get(id) }));
    await space.switchBranch('main');
    const main = await space.tree.status();
    const { headCommitId } = await space.tree.listCommits({ limit: 1 });
    await space.switchBranch(branch);
    return {
      rounds: result,
      detected,
      lost,
      mainEntries: main.entryCount,
      mainHeadMatches: headCommitId === trunk.head
    };
  } finally {
    await space.close();
  }
}
