/**
 * V8（ADMIN-US-226 AC#8）：启用了版本能力的空间库同时装搜索（`aiaoRxPluginSearch`）与活动索引（与三端的
 * `apps/<端>/src/app/rx/workbench-activity-index.ts` 相同的一份），切分支、导入、放弃修改、恢复历史版本之后各搜一次、
 * 各查一次最近活动：搜索结果与当前分支的数据逐条一致才算通过；活动索引能否建上、活动查询是否只返回当前分支的变更另记结论。
 * 另记 1 万条记录的搜索存量回填耗时，以及「部分实体已建好全文索引时，不装搜索插件打开、再带插件重开是否报错」。
 */
import { AiaoRxChange, getEntityMetadata, type AiaoRx, type EntityType, type IAiaoRxPlugin } from '@aiao/rx';
import { sqliteGetTableNameByMetadata } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { filter, firstValueFrom } from 'rxjs';
import type { TeamDatabase } from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import { credentials, openSpace, Trunk } from './space.js';

const userId = 'v8-user';

/** 与三端应用 `workbench-activity-index.ts` 相同：连接后为活动查询建覆盖索引。 */
function activityIndex(db: AiaoRx) {
  return {
    name: 'workbench-activity-index',
    lifecycle: 'scoped',
    inject: ['adapter:local'],
    async install(): Promise<void> {
      const adapter = db.localAdapterSync;
      const table = sqliteGetTableNameByMetadata(getEntityMetadata(AiaoRxChange), db.worktreeTableSet).replaceAll(
        '"',
        '""'
      );
      await adapter.bootstrapTransaction(
        tx =>
          tx.query(`CREATE INDEX IF NOT EXISTS "${table}_workbench_activity"
        ON "${table}" (branchId, namespace, id DESC, transactionId, createdAt, entity)`),
        false
      );
    }
  } satisfies IAiaoRxPlugin;
}

const withSearch = (database: AiaoRx) =>
  database.use(activityIndex).use(aiaoRxPluginSearch, { debounce: 0, pageSize: 200, snippetLength: 32 });

const assetType = (space: TeamDatabase): EntityType =>
  space.rx.config.entities.find(entity => getEntityMetadata(entity).name === 'Asset') as EntityType;

/** 全文搜索 `term`，返回命中的资产标识（排序）。 */
async function search(space: TeamDatabase, term: string): Promise<string[]> {
  const handle = space.rx.search('', { debounce: 0, pageSize: 200, snippetLength: 32 });
  try {
    handle.setQuery(term);
    const state = await firstValueFrom(handle.state$.pipe(filter(value => value !== 'loading')), {
      defaultValue: 'idle' as const
    });
    // 没有命中是 `empty`；`error` 等其余状态按失败标出，比对时不会与真实结果混淆
    if (state === 'idle' || state === 'empty') return [];
    if (state !== 'success') return [`<${state}>`];
    const results = await firstValueFrom(handle.results$);
    return results
      .filter(result => result.entity === 'Asset')
      .map(result => String(result.id))
      .sort();
  } finally {
    handle.destroy();
  }
}

/** 当前分支上名称含 `term` 的资产（逐条读出来比对）。 */
async function expected(space: TeamDatabase, term: string): Promise<string[]> {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const rows = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] }, limit: 20_000 }));
  return rows
    .map(row => row as unknown as { id: string; name: string })
    .filter(row => row.name.split(/\s+/).includes(term))
    .map(row => row.id)
    .sort();
}

/** 最近 50 条活动（按当前分支筛选），以及它们是否都属于当前分支。 */
async function recentActivity(space: TeamDatabase) {
  const branch = await space.currentBranch();
  const repository = space.rx.entityManager.getRepository(AiaoRxChange as unknown as EntityType);
  const rows = await firstValueFrom(
    repository.find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branch }] },
      orderBy: [{ field: 'id', sort: 'desc' }],
      limit: 50
    })
  );
  const branches = [...new Set(rows.map(row => String((row as unknown as { branchId: string }).branchId)))];
  return { branch, count: rows.length, onlyCurrent: branches.every(value => value === branch) };
}

/** 把一批资产的名称加上一个标记词（普通编辑）。 */
async function mark(space: TeamDatabase, ids: string[], term: string): Promise<void> {
  const repository = space.rx.entityManager.getRepository(assetType(space));
  const rows = await firstValueFrom(
    repository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: ids }] },
      limit: ids.length
    })
  );
  for (const row of rows) {
    const value = row as unknown as { name: string };
    value.name = `${value.name} ${term}`;
  }
  await space.rx.entityManager.saveMany(rows);
}

export async function runV8(options: { records?: number }) {
  const { records = 10_000 } = options;
  const scope = { userId, teamId: `v8-${crypto.randomUUID()}`, appId: 'assets' };
  const trunk = new Trunk(userId);
  // 存量：不带搜索插件导入 1 万条，关库；再带插件打开，连接期间回填全文索引
  const plain = await openSpace(scope, 'v8');
  const seeded = await plain.tree.importCommits(trunk.seed(records), await credentials(plain));
  if (!seeded.ok) throw new Error(`seed import rejected: ${JSON.stringify(seeded)}`);
  await plain.close();
  const started = performance.now();
  const space = await openSpace(scope, 'v8', { plugins: withSearch });
  const backfillMs = performance.now() - started;
  const checks: { step: string; term: string; searched: string[]; expected: string[]; matches: boolean }[] = [];
  const activity: Record<string, Awaited<ReturnType<typeof recentActivity>>> = {};
  const check = async (step: string, terms: string[]) => {
    for (const term of terms) {
      const [searched, wanted] = [await search(space, term), await expected(space, term)];
      checks.push({
        step,
        term,
        searched,
        expected: wanted,
        matches: JSON.stringify(searched) === JSON.stringify(wanted)
      });
    }
    activity[step] = await recentActivity(space);
  };
  try {
    await check('opened', ['alphaone', 'alphatwo']);
    // 两条分支：b1 有一个已存成的版本与未存成的修改，b2 只有未存成的修改
    const start = trunk.head!;
    for (const branch of ['b1', 'b2']) {
      const created = await space.tree.createBranchFromCommit(branch, trunk.head!);
      if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
    }
    await space.switchBranch('b1');
    await mark(space, trunk.assets.slice(0, 10), 'alphaone');
    const committed = await space.tree.commit('b1 版本', {
      ...(await credentials(space)),
      authorId: userId,
      operationId: crypto.randomUUID()
    });
    if (!committed.ok) throw new Error(`commit rejected: ${JSON.stringify(committed)}`);
    await mark(space, trunk.assets.slice(10, 15), 'alphaone');
    await check('b1 edited', ['alphaone', 'alphatwo']);
    await space.switchBranch('b2');
    await mark(space, trunk.assets.slice(20, 25), 'alphatwo');
    await check('switched to b2', ['alphaone', 'alphatwo']);
    // 导入：主干镜像上导入两条版本（只改价格），搜索照样一致
    await space.switchBranch('main');
    const imported = await space.tree.importCommits(trunk.advance(2, 3), await credentials(space));
    if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
    await check('imported on main', ['alphaone', 'alphatwo']);
    await space.switchBranch('b1');
    await check('switched back to b1', ['alphaone', 'alphatwo']);
    // 放弃修改：b1 只剩已存成版本里的 10 条
    const discarded = await space.tree.discard(await credentials(space));
    if (!discarded.ok) throw new Error(`discard rejected: ${JSON.stringify(discarded)}`);
    await check('discarded on b1', ['alphaone']);
    // 恢复历史版本：b1 恢复到起点（还没有标记的版本），差异成为未存成的修改
    const restored = await space.tree.restore({ commitId: start }, await credentials(space));
    if (!restored.ok) throw new Error(`restore rejected: ${JSON.stringify(restored)}`);
    await check('restored on b1', ['alphaone']);
    // 观测：不带搜索插件重开（全文索引已建好），写一条，再带插件重开
    await space.close();
    let reopenWithout = 'ok';
    let reopenWith = 'ok';
    try {
      const bare = await openSpace(scope, 'v8');
      await bare.switchBranch('b2');
      await mark(bare, trunk.assets.slice(40, 41), 'alphathree');
      await bare.close();
    } catch (error) {
      reopenWithout = String(error).slice(0, 300);
    }
    let afterReopen: string[] = [];
    try {
      const again = await openSpace(scope, 'v8', { plugins: withSearch });
      await again.switchBranch('b2');
      afterReopen = await search(again, 'alphathree');
      await again.close();
    } catch (error) {
      reopenWith = String(error).slice(0, 300);
    }
    return {
      backfillMs,
      records,
      checks,
      activity,
      restore: restored as unknown,
      observation: {
        reopenWithoutSearch: reopenWithout,
        reopenWithSearch: reopenWith,
        writtenWithoutPluginFound: afterReopen
      }
    };
  } catch (error) {
    await space.close().catch(() => undefined);
    throw error;
  }
}
