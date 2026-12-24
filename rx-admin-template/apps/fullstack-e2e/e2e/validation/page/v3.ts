/**
 * V3（ADMIN-US-226 AC#3）：同一浏览器上下文的两个页面打开同一个空间库、停在同一条工作分支上。甲连续拉取与切换分支，乙同时持续保存；
 * 另在甲存版本（推送的本机一半）时乙保存。先测不加协调的现状，再测加上 Web Locks 互斥与广播后重读的原型：
 * 甲的拉取、切换与存版本都在空间锁里做，做完广播当前分支；乙的每次保存先拿同一把锁，在锁里读当前分支、写入，
 * 收到广播后不刷新即重读。
 *
 * 判定（结束后由甲逐条分支核对）：乙的每条保存要么落在发起时所在的分支上，要么被拦下并返回明确的拒绝；落到主干镜像或别的分支、
 * 既未落地也未被拒绝的都计为写错分支。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import type { TeamDatabase } from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import { credentials, openSpace, Trunk } from './space.js';

const LOCK = 'admin-v3-space';
const CHANNEL = 'admin-v3-space';
const userId = 'v3-user';
const scopeOf = (teamId: string) => ({ userId, teamId, appId: 'assets' });

let space: TeamDatabase | undefined;

function assetType(database: TeamDatabase): EntityType {
  return database.rx.config.entities.find(entity => getEntityMetadata(entity).name === 'Asset') as EntityType;
}

async function findAsset(database: TeamDatabase, id: string) {
  const repository = database.rx.entityManager.getRepository(assetType(database));
  const [row] = await firstValueFrom(
    repository.find({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }, limit: 1 })
  );
  return row as unknown as { id: string; status: string };
}

/** 两个页面都调：打开同一个空间库。 */
export async function v3Open(options: { teamId: string }): Promise<void> {
  space = await openSpace(scopeOf(options.teamId), 'v3');
}

export async function v3Close(): Promise<void> {
  await space?.close();
  space = undefined;
}

/** 甲调：种子、两条工作分支（a、b），停在 a 上；返回资产标识（乙按顺序取来保存）。 */
export async function v3Setup(options: { records: number }): Promise<{ assets: string[]; head: string }> {
  const trunk = new Trunk(userId);
  const seed = await space!.tree.importCommits(trunk.seed(options.records), await credentials(space!));
  if (!seed.ok) throw new Error(`seed import rejected: ${JSON.stringify(seed)}`);
  for (const branch of ['work-a', 'work-b']) {
    const created = await space!.tree.createBranchFromCommit(branch, trunk.head!);
    if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
  }
  await space!.switchBranch('work-a');
  (globalThis as unknown as { v3Trunk: Trunk }).v3Trunk = trunk;
  return { assets: trunk.assets, head: trunk.head! };
}

/** 乙的一次保存记录：保存的资产、写入的值、发起时（锁里读到的）所在分支，以及结果。 */
export interface V3Save {
  id: string;
  value: string;
  branch: string;
  outcome: 'saved' | 'rejected';
  error?: string;
}

let stopSaving = false;

/** 乙调：持续保存，直到收到停止；`coordinated` 时每次保存都在空间锁里做，并在收到广播后重读当前分支。 */
export async function v3Save(options: { assets: string[]; coordinated: boolean; label: string }): Promise<{
  saves: V3Save[];
  rereads: number;
  rereadMismatches: number;
}> {
  stopSaving = false;
  const saves: V3Save[] = [];
  let rereads = 0;
  let rereadMismatches = 0;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = event => {
    const message = event.data as { type: string; branch?: string };
    if (message.type === 'stop') stopSaving = true;
    if (message.type === 'switched' && options.coordinated) {
      // 广播后重读：不刷新页面，按库里的当前分支重读
      void navigator.locks.request(LOCK, async () => {
        const branch = await space!.currentBranch();
        rereads++;
        if (branch !== message.branch) rereadMismatches++;
        channel.postMessage({ type: 'ack', branch });
      });
    }
  };
  let index = 0;
  while (!stopSaving && index < options.assets.length) {
    const id = options.assets[index];
    const value = `${options.label}-${index}`;
    index++;
    const write = async () => {
      const branch = await space!.currentBranch();
      try {
        const row = await findAsset(space!, id);
        row.status = value;
        await space!.rx.entityManager.saveMany([row as never]);
        saves.push({ id, value, branch, outcome: 'saved' });
      } catch (error) {
        saves.push({ id, value, branch, outcome: 'rejected', error: String(error) });
      }
    };
    if (options.coordinated) await navigator.locks.request(LOCK, write);
    else await write();
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  channel.close();
  return { saves, rereads, rereadMismatches };
}

/** 甲调：拉取与切换分支 `rounds` 轮（`coordinated` 时在空间锁里做，做完广播）；`pushEvery` 轮存一次版本。 */
export async function v3Pull(options: { rounds: number; coordinated: boolean; pushEvery: number }): Promise<{
  pushes: { ok: boolean; retries: number }[];
  ackMs: number[];
  /** 甲这一侧失败的轮次（不加协调时两个连接争同一个库会报错）：轮次与错误。 */
  errors: { round: number; error: string }[];
}> {
  const trunk = (globalThis as unknown as { v3Trunk: Trunk }).v3Trunk;
  const channel = new BroadcastChannel(CHANNEL);
  const acks: ((branch: string) => void)[] = [];
  channel.onmessage = event => {
    const message = event.data as { type: string; branch: string };
    if (message.type === 'ack') acks.shift()?.(message.branch);
  };
  const pushes: { ok: boolean; retries: number }[] = [];
  const ackMs: number[] = [];
  const errors: { round: number; error: string }[] = [];
  const exclusive = async <T>(work: () => Promise<T>) =>
    options.coordinated ? navigator.locks.request(LOCK, work) : work();
  for (let round = 1; round <= options.rounds; round++) {
    const target = round % 2 === 0 ? 'work-a' : 'work-b';
    try {
      await exclusive(async () => {
        await space!.switchBranch('main');
        const imported = await space!.tree.importCommits(trunk.advance(1, 2), await credentials(space!));
        if (!imported.ok && imported.reason !== 'dirty_working_tree')
          throw new Error(`import rejected: ${JSON.stringify(imported)}`);
        await space!.switchBranch(target);
      });
    } catch (error) {
      errors.push({ round, error: String(error).slice(0, 300) });
      continue;
    }
    if (options.coordinated) {
      const started = performance.now();
      const ack = new Promise<string>(resolve => acks.push(resolve));
      channel.postMessage({ type: 'switched', branch: target });
      await Promise.race([ack, new Promise(resolve => setTimeout(resolve, 1000))]);
      ackMs.push(performance.now() - started);
    }
    if (round % options.pushEvery === 0) {
      // 存版本（推送的本机一半）：版本冲突时重试
      let retries = 0;
      for (;;) {
        const result = await exclusive(async () =>
          space!.tree.commit(`推送 ${round}`, {
            ...(await credentials(space!)),
            authorId: userId,
            operationId: crypto.randomUUID()
          })
        ).catch((error: unknown) => {
          errors.push({ round, error: String(error).slice(0, 300) });
          return { ok: false as const };
        });
        if (result.ok) {
          pushes.push({ ok: true, retries });
          break;
        }
        retries++;
        if (retries > 5) {
          pushes.push({ ok: false, retries });
          break;
        }
      }
    }
  }
  channel.postMessage({ type: 'stop' });
  channel.close();
  return { pushes, ackMs, errors };
}

/**
 * 甲调：逐条分支核对乙的保存。每条 `saved` 的保存只应在发起时的分支上读到它写的值；在主干镜像或另一条分支上读到即写错分支，
 * 哪里都读不到即丢失（`rejected` 的不计）。
 */
export async function v3Verify(options: { saves: V3Save[] }): Promise<{
  misplaced: V3Save[];
  missing: V3Save[];
  rejected: number;
}> {
  const seen: Record<string, Map<string, string>> = {};
  for (const branch of ['main', 'work-a', 'work-b']) {
    await space!.switchBranch(branch);
    const repository = space!.rx.entityManager.getRepository(assetType(space!));
    const rows = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] }, limit: 10_000 }));
    seen[branch] = new Map(
      rows.map(row => {
        const value = row as unknown as { id: string; status: string };
        return [value.id, value.status];
      })
    );
  }
  const misplaced: V3Save[] = [];
  const missing: V3Save[] = [];
  for (const save of options.saves.filter(item => item.outcome === 'saved')) {
    const where = Object.keys(seen).filter(branch => seen[branch].get(save.id) === save.value);
    if (!where.includes(save.branch)) missing.push(save);
    if (where.some(branch => branch !== save.branch)) misplaced.push(save);
  }
  return { misplaced, missing, rejected: options.saves.filter(item => item.outcome === 'rejected').length };
}
