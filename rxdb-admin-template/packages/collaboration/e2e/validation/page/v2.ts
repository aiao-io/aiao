/**
 * V2（ADMIN-US-226 AC#2）：万级数据下一次完整拉取的延迟。主干 `records` 条记录，本机落后 `behind` 个版本（每个版本改
 * `perVersion` 条），工作分支上有 `pending` 条记录的未推送修改；每轮：读出工作分支的修改 → 切到主干镜像 → 导入 →
 * 在新主干头建分支 → 切过去 → 重放修改 → 活查询重跑稳定，分步计时。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rxdb';
import { firstValueFrom } from 'rxjs';
import { credentials, openSpace, Trunk } from './space.js';

/** 一轮的分步耗时（毫秒）。 */
export interface V2Round {
  diff: number;
  switchToMain: number;
  importCommits: number;
  rebuild: number;
  switchBack: number;
  replay: number;
  settle: number;
  total: number;
}

const now = () => performance.now();

/** 等活查询重跑到 `expected` 条并安静 `quiet` 毫秒：返回从调用起到最后一次相关发射的耗时。 */
function settled(emissions: { at: number; count: number }[], expected: number, since: number, quiet = 100) {
  return new Promise<number>((resolve, reject) => {
    const deadline = since + 30_000;
    const check = () => {
      const last = emissions.at(-1);
      const time = now();
      if (last && last.count === expected && last.at >= since && time - last.at >= quiet)
        return resolve(last.at - since);
      if (last && last.count === expected && last.at < since && time - since >= quiet) return resolve(0);
      if (time > deadline) return reject(new Error(`live query never settled at ${expected}: ${JSON.stringify(last)}`));
      setTimeout(check, 10);
    };
    check();
  });
}

export async function runV2(options: {
  records?: number;
  behind?: number;
  perVersion?: number;
  pending?: number;
  rounds?: number;
}): Promise<{ seedMs: number; rounds: V2Round[] }> {
  const { records = 10_000, behind = 100, perVersion = 5, pending = 100, rounds = 10 } = options;
  const userId = 'v2-user';
  const space = await openSpace({ userId, teamId: `v2-${crypto.randomUUID()}`, appId: 'assets' }, 'v2');
  try {
    const trunk = new Trunk(userId);
    const seedStart = now();
    const seed = await space.tree.importCommits(trunk.seed(records), await credentials(space));
    if (!seed.ok) throw new Error(`seed import rejected: ${JSON.stringify(seed)}`);
    const seedMs = now() - seedStart;
    const Asset = space.rxdb.config.entities.find(entity => getEntityMetadata(entity).name === 'Asset') as EntityType;
    const repository = space.rxdb.entityManager.getRepository(Asset);
    const emissions: { at: number; count: number }[] = [];
    const subscription = repository
      .find({ where: { combinator: 'and', rules: [{ field: 'status', operator: '=', value: '维修中' }] }, limit: 1000 })
      .subscribe(rows => emissions.push({ at: now(), count: rows.length }));
    /** 工作分支上的修改：前 `pending` 条资产的状态改成维修中（与主干改的购入价是不同字段），按普通编辑保存。 */
    const modify = async () => {
      const ids = trunk.assets.slice(0, pending);
      const rows = await firstValueFrom(
        repository.find({
          where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: ids }] },
          limit: pending
        })
      );
      if (rows.length !== pending) throw new Error(`expected ${pending} rows to modify, got ${rows.length}`);
      for (const row of rows) (row as unknown as { status: string }).status = '维修中';
      await space.rxdb.entityManager.saveMany(rows);
    };
    let branch = `work-0`;
    const created = await space.tree.createBranchFromCommit(branch, trunk.head!);
    if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
    await space.switchBranch(branch);
    await modify();
    await settled(emissions, pending, 0);
    const result: V2Round[] = [];
    for (let round = 1; round <= rounds; round++) {
      const versions = trunk.advance(behind, perVersion);
      const t0 = now();
      await space.rxdb.workingTree.diff();
      const t1 = now();
      await space.switchBranch('main');
      const t2 = now();
      const imported = await space.tree.importCommits(versions, await credentials(space));
      if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
      const t3 = now();
      const next = `work-${round}`;
      const rebuilt = await space.tree.createBranchFromCommit(next, trunk.head!);
      if (!rebuilt.ok) throw new Error(`rebuild rejected: ${rebuilt.reason}`);
      const t4 = now();
      await space.switchBranch(next);
      const t5 = now();
      await modify();
      const t6 = now();
      const settle = await settled(emissions, pending, t6);
      const total = t6 - t0 + settle;
      result.push({
        diff: t1 - t0,
        switchToMain: t2 - t1,
        importCommits: t3 - t2,
        rebuild: t4 - t3,
        switchBack: t5 - t4,
        replay: t6 - t5,
        settle,
        total
      });
      await space.removeBranch(branch);
      branch = next;
    }
    subscription.unsubscribe();
    return { seedMs, rounds: result };
  } finally {
    await space.close();
  }
}
