/**
 * V9（ADMIN-US-226 AC#9）：启用了版本能力的空间库可以备份并恢复。库里有多条分支、已存成的版本与未存成的修改；`adapter.backup()`
 * 收进内存（与三端 `backup-ops.ts` 的 `collectBackup()` 相同），恢复到一个空库（同一账号、同一空间的新库文件），比对各分支的头、
 * 版本历史、未存成的修改与数据，再保存、存版本（推送的本机一半）、拉取各一次。另补 ADMIN-US-268 的五项观测：
 * 一、甲空间的归档恢复进乙空间的库；二、多个标签页开着时备份（由用例在另一个页面持有同一个库）；三、恢复目标与导出时装的插件集合
 * 不同（目标多装搜索）；四、恢复出的库打开时 `enableIfEmpty()` 的结果且不改动分支；五、归档大小与导出时的内存占用。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { firstValueFrom } from 'rxjs';
import type { TeamDatabase, TeamScope } from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import { credentials, openSpace, Trunk } from './space.js';

const userId = 'v9-user';
const scopeOf = (teamId: string): TeamScope => ({ userId, teamId, appId: 'assets' });
const assetType = (space: TeamDatabase): EntityType =>
  space.rx.config.entities.find(entity => getEntityMetadata(entity).name === 'Asset') as EntityType;

async function rows(space: TeamDatabase): Promise<string> {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const all = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] }, limit: 20_000 }));
  return JSON.stringify(
    all
      .map(row => row as unknown as { id: string; name: string; status: string; purchasePrice: number })
      .map(row => [row.id, row.name, row.status, row.purchasePrice])
      .sort()
  );
}

async function edit(space: TeamDatabase, from: number, count: number, status: string) {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const all = await firstValueFrom(
    repository.find({
      where: { combinator: 'and', rules: [] },
      orderBy: [{ field: 'name', sort: 'asc' }],
      limit: from + count
    })
  );
  const picked = all.slice(from, from + count);
  for (const row of picked) (row as unknown as { status: string }).status = status;
  await space.rx.entityManager.saveMany(picked);
}

/** 各分支的头、版本历史、未存成的修改条数与数据；结束时切回原来的分支。 */
async function snapshot(space: TeamDatabase, branches: string[]) {
  const current = await space.currentBranch();
  const result: Record<string, { head: string | null; history: string[]; entries: number; data: string }> = {};
  for (const branch of branches) {
    await space.switchBranch(branch);
    const { headCommitId, entries } = await space.tree.listCommits();
    result[branch] = {
      head: headCommitId,
      history: entries.map(entry => entry.commitId),
      entries: (await space.tree.status()).entryCount,
      data: await rows(space)
    };
  }
  await space.switchBranch(current);
  return { current, branches: result };
}

async function archiveOf(space: TeamDatabase) {
  const adapter = (await space.rx.getAdapter('sqlite-wasm')) as unknown as {
    backup(sink: WritableStream<Uint8Array>): Promise<{ sha256: string; bytes: number }>;
  };
  const chunks: Uint8Array[] = [];
  const memory = () =>
    (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const before = memory();
  const result = await adapter.backup(new WritableStream({ write: chunk => void chunks.push(chunk.slice()) }));
  const after = memory();
  return {
    blob: new Blob(chunks as BlobPart[]),
    sha256: result.sha256,
    bytes: result.bytes,
    heapBefore: before,
    heapAfter: after
  };
}

const branches = ['main', 'b1', 'b2'];
let source: TeamDatabase | undefined;
let trunk: Trunk | undefined;

/** 准备：甲空间的库，三条分支（b1 有版本与未存成的修改，b2 只有未存成的修改），停在 b1。 */
export async function v9Prepare(options: { teamId: string; records?: number }) {
  trunk = new Trunk(userId);
  source = await openSpace(scopeOf(options.teamId), 'v9');
  const seeded = await source.tree.importCommits(trunk.seed(options.records ?? 300), await credentials(source));
  if (!seeded.ok) throw new Error(`seed import rejected: ${JSON.stringify(seeded)}`);
  for (const branch of ['b1', 'b2']) {
    const created = await source.tree.createBranchFromCommit(branch, trunk.head!);
    if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
  }
  await source.switchBranch('b1');
  await edit(source, 0, 5, 'b1 已存版本');
  const committed = await source.tree.commit('b1 版本', {
    ...(await credentials(source)),
    authorId: userId,
    operationId: crypto.randomUUID()
  });
  if (!committed.ok) throw new Error(`commit rejected: ${JSON.stringify(committed)}`);
  await edit(source, 5, 3, 'b1 未存成');
  await source.switchBranch('b2');
  await edit(source, 10, 4, 'b2 未存成');
  await source.switchBranch('b1');
}

/** 备份、关库，恢复到空库并比对，之后保存、存版本、拉取各一次；顺带五项观测里能在单页里做的四项。 */
export async function v9Run(options: { teamId: string; otherTeamId: string }) {
  const before = await snapshot(source!, branches);
  const archive = await archiveOf(source!);
  await source!.close();
  // 恢复到空库：同一账号、同一空间，新的库文件（前缀不同）
  const restored = await openSpace(scopeOf(options.teamId), 'v9r', { restore: archive.blob });
  const enableAgain = await restored.rx.workingTree.enableIfEmpty();
  const after = await snapshot(restored, branches);
  const same = JSON.stringify(after) === JSON.stringify(before);
  // 之后的保存、存版本、拉取
  const followUp: Record<string, unknown> = {};
  try {
    await restored.switchBranch('b1');
    await edit(restored, 20, 2, '恢复后保存');
    followUp['save'] = 'ok';
    const committed = await restored.tree.commit('恢复后推送', {
      ...(await credentials(restored)),
      authorId: userId,
      operationId: crypto.randomUUID()
    });
    followUp['push'] = committed.ok ? 'ok' : JSON.stringify(committed);
    await restored.switchBranch('main');
    const pulled = await restored.tree.importCommits(trunk!.advance(2, 2), await credentials(restored));
    await restored.switchBranch('b1');
    followUp['pull'] = pulled.ok ? 'ok' : JSON.stringify(pulled);
  } catch (error) {
    followUp['error'] = String(error).slice(0, 300);
  }
  const branchesAfterFollowUp = await snapshot(restored, branches);
  await restored.close();
  // 观测一：甲空间的归档恢复进乙空间的库
  let crossSpace: string;
  try {
    const other = await openSpace(scopeOf(options.otherTeamId), 'v9x', { restore: archive.blob });
    crossSpace = `accepted (branches ${Object.keys((await snapshot(other, branches)).branches).length})`;
    await other.close();
  } catch (error) {
    crossSpace = `rejected: ${String(error).slice(0, 300)}`;
  }
  // 观测三：恢复目标多装了搜索插件
  let pluginMismatch: string;
  try {
    const searchable = await openSpace(scopeOf(options.teamId), 'v9s', {
      restore: archive.blob,
      plugins: database => database.use(aiaoRxPluginSearch, { debounce: 0, pageSize: 20, snippetLength: 32 })
    });
    const check = await snapshot(searchable, branches);
    pluginMismatch = JSON.stringify(check) === JSON.stringify(before) ? 'accepted (identical)' : 'accepted (differs)';
    await searchable.close();
  } catch (error) {
    pluginMismatch = `rejected: ${String(error).slice(0, 300)}`;
  }
  return {
    same,
    before,
    after,
    followUp,
    branchesAfterFollowUp: Object.fromEntries(
      Object.entries(branchesAfterFollowUp.branches).map(([name, value]) => [
        name,
        { head: value.head, entries: value.entries }
      ])
    ),
    observations: {
      crossSpace,
      pluginMismatch,
      enableIfEmptyAfterRestore: enableAgain.kind,
      archiveBytes: archive.bytes,
      heapBeforeBackup: archive.heapBefore,
      heapAfterBackup: archive.heapAfter
    }
  };
}

/** 观测二：另一个页面打开同一个库并保持；这个页面在它开着时备份。 */
let held: TeamDatabase | undefined;
export async function v9Hold(options: { teamId: string }) {
  held = await openSpace(scopeOf(options.teamId), 'v9');
}
export async function v9Release() {
  await held?.close();
  held = undefined;
}
export async function v9BackupWhileOtherTabOpen(options: { teamId: string }) {
  const space = await openSpace(scopeOf(options.teamId), 'v9');
  try {
    const archive = await archiveOf(space);
    return `snapshot (${archive.bytes} bytes)`;
  } catch (error) {
    return `rejected: ${String(error).slice(0, 300)}`;
  } finally {
    await space.close();
  }
}
