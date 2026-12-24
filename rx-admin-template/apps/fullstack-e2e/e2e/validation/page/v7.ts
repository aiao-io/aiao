/**
 * V7（ADMIN-US-226 AC#7）：清空撤销栈在刷新后是否仍然有效。准备阶段在一条分支上依次做三件事，每件之前都有一次可撤销的编辑：
 * 导入一批版本、存成版本（推送成功的本机一半：版本存下即进入不可撤销边界）、切换分支；每件之后调一次
 * `versionManager.resetSessionState()`。刷新页面后检查阶段重开同一个空间库，看撤销栈里是否还有这三件之前的编辑，
 * 再调一次 `undo()` 核对数据没有变化。`resetOnOpen` 时打开之后先再清一次（不通过时的补测）。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { firstValueFrom, type Observable } from 'rxjs';
import type { TeamDatabase, TeamScope } from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import { credentials, openSpace, Trunk } from './space.js';

const userId = 'v7-user';

/** 活计数的当前值：订阅后等它安静 300 毫秒再取最后一次发射（撤销计数在写入之后异步重算）。 */
function settledCount(source: Observable<number>): Promise<number> {
  return new Promise(resolve => {
    let last = -1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = source.subscribe(value => {
      last = value;
      clearTimeout(timer);
      timer = setTimeout(() => {
        subscription.unsubscribe();
        resolve(last);
      }, 300);
    });
  });
}
const scopeOf = (teamId: string): TeamScope => ({ userId, teamId, appId: 'assets' });

function assetType(space: TeamDatabase): EntityType {
  return space.rx.config.entities.find(entity => getEntityMetadata(entity).name === 'Asset') as EntityType;
}

/** 把前 `count` 条资产（按名称排序）的状态改成 `status`，返回改了哪些。 */
async function edit(space: TeamDatabase, status: string, count = 1): Promise<string[]> {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const rows = await firstValueFrom(
    repository.find({
      where: { combinator: 'and', rules: [] },
      orderBy: [{ field: 'name', sort: 'asc' }],
      limit: count
    })
  );
  for (const row of rows) (row as unknown as { status: string }).status = status;
  await space.rx.entityManager.saveMany(rows);
  return rows.map(row => (row as unknown as { id: string }).id);
}

/** 资产的状态快照（按 id）。 */
async function statuses(space: TeamDatabase): Promise<Record<string, string>> {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const rows = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] }, limit: 1000 }));
  return Object.fromEntries(
    rows.map(row => {
      const value = row as unknown as { id: string; status: string };
      return [value.id, value.status];
    })
  );
}

/** 准备阶段：返回空间的团队标识（检查阶段按它重开同一个库）与三件事之前的编辑。 */
export async function v7Prepare(options: {
  teamId: string;
  /** 对照组传 false：三步之后都不清撤销栈 */
  reset?: boolean;
}): Promise<{ edits: string[]; undoableBeforeStep: number[]; undoCountAfter: number }> {
  const space = await openSpace(scopeOf(options.teamId), 'v7');
  try {
    const trunk = new Trunk(userId);
    const seed = await space.tree.importCommits(trunk.seed(50, 5), await credentials(space));
    if (!seed.ok) throw new Error(`seed import rejected: ${JSON.stringify(seed)}`);
    const created = await space.tree.createBranchFromCommit('work', trunk.head!);
    if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
    await space.switchBranch('work');
    const versions = space.rx.versionManager!;
    const reset = () => {
      if (options.reset !== false) versions.resetSessionState();
    };
    const edits: string[] = [];
    const undoableBeforeStep: number[] = [];
    const undoable = async () => undoableBeforeStep.push(await settledCount(versions.history().undoCount$));
    // 一、导入一批版本（与拉取相同：切到主干镜像导入、再切回分支），之前在分支上有一次编辑
    edits.push(...(await edit(space, '导入前的编辑')));
    await undoable();
    await space.switchBranch('main');
    const imported = await space.tree.importCommits(trunk.advance(3, 2), await credentials(space));
    if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
    await space.switchBranch('work');
    reset();
    // 二、存成版本（推送成功之后），之前有一次编辑
    edits.push(...(await edit(space, '推送前的编辑')));
    await undoable();
    const committed = await space.tree.commit('推送', {
      ...(await credentials(space)),
      authorId: userId,
      operationId: crypto.randomUUID()
    });
    if (!committed.ok) throw new Error(`commit rejected: ${JSON.stringify(committed)}`);
    reset();
    // 三、切换分支，之前有一次编辑
    edits.push(...(await edit(space, '切分支前的编辑')));
    await undoable();
    const other = await space.tree.createBranchFromCommit('other', committed.commitId);
    if (!other.ok) throw new Error(`branch rejected: ${other.reason}`);
    await space.switchBranch('other');
    reset();
    const undoCountAfter = await settledCount(versions.history().undoCount$);
    return { edits, undoableBeforeStep, undoCountAfter };
  } finally {
    await space.close();
  }
}

/** 检查阶段：重开同一个空间库，读撤销栈并试一次撤销，返回撤销前的条数与撤销是否改动了数据。 */
export async function v7Check(options: {
  teamId: string;
  resetOnOpen?: boolean;
  /** 先切到这条分支再检查（编辑发生在 `work` 上，撤销会话跟随分支） */
  branch?: string;
}): Promise<{ undoCount: number; changedByUndo: boolean; branch: string }> {
  const space = await openSpace(scopeOf(options.teamId), 'v7');
  try {
    if (options.branch) await space.switchBranch(options.branch);
    const versions = space.rx.versionManager!;
    if (options.resetOnOpen) versions.resetSessionState();
    const history = versions.history();
    const undoCount = await settledCount(history.undoCount$);
    const before = await statuses(space);
    await history.undo();
    const after = await statuses(space);
    return {
      undoCount,
      changedByUndo: JSON.stringify(before) !== JSON.stringify(after),
      branch: await space.currentBranch()
    };
  } finally {
    await space.close();
  }
}

/** 「另一个标签页一直开着」：在这个页面里打开同一个空间库并保持（不做任何编辑），直到 `v7HoldRelease()`。 */
let held: TeamDatabase | undefined;
export async function v7Hold(options: { teamId: string }): Promise<void> {
  held = await openSpace(scopeOf(options.teamId), 'v7');
}
export async function v7HoldRelease(): Promise<void> {
  await held?.close();
  held = undefined;
}
