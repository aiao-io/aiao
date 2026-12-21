/**
 * V10（ADMIN-US-226 AC#10）的第二、三项：工作树（可写检出位）在 sqlite-wasm 主线程 + IndexedDB 上的组合。
 *
 * 甲页面挂主检出位，乙页面打开同一个空间库并为另一条分支开一个可写检出位、挂上它；两边各自写入、存版本、切分支，甲同时拉取
 * （切到主干镜像导入、切回）。结束后核对两边互不改动对方的数据与所在分支。再在乙的检出位里 `exportCommits()`，以真实会话经命令入口
 * 上传：服务端接受（前像与指纹核对通过）。第一项（向根 epic-006 发起 Admin 场景的准入评审）是治理评审，不在这里。
 */
import { AiaoRxChange, getEntityMetadata, type EntityType } from '@aiao/rx';
import { WorktreeUnavailableError } from '@aiao/rx-plugin-working-tree';
import { parseCommitExchangeRecord, serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { createClient } from '@supabase/supabase-js';
import { firstValueFrom } from 'rxjs';
import type { TeamDatabase, TeamScope } from '../../../src/client/team-database.js';
import type { Records } from '../../../src/model.js';
import { credentials, exchangeRecord, openSpace } from './space.js';

let space: TeamDatabase | undefined;
let token = '';
let serverHead = '';
let scope: TeamScope | undefined;
let heldWrite: { release: () => void; done: Promise<unknown> } | undefined;

const typeOf = (database: TeamDatabase, entity: string): EntityType =>
  database.rx.config.entities.find(type => getEntityMetadata(type).name === entity) as EntityType;

/** 构造一组有关联的分类与资产。 */
function assetRows(database: TeamDatabase, label: string) {
  const manager = database.rx.entityManager;
  const category = manager.instantiate(typeOf(database, 'AssetCategory'), { name: `分类-${label}` } as never);
  const asset = manager.instantiate(typeOf(database, 'Asset'), {
    name: `资产-${label}`,
    categoryId: (category as unknown as { id: string }).id
  } as never);
  return [category, asset] as const;
}

/** 在当前位置新建一个分类与一条资产，返回资产标识。 */
async function create(database: TeamDatabase, label: string): Promise<string> {
  const [category, asset] = assetRows(database, label);
  await database.rx.entityManager.saveMany([category, asset] as never[]);
  return (asset as unknown as { id: string }).id;
}

/** 当前位置所有资产的名称（排序）。 */
async function names(database: TeamDatabase): Promise<string[]> {
  const rows = await firstValueFrom(
    database.rx.entityManager
      .getRepository(typeOf(database, 'Asset'))
      .find({ where: { combinator: 'and', rules: [] }, limit: 10_000 })
  );
  return rows.map(row => (row as unknown as { name: string }).name).sort();
}

async function commit(database: TeamDatabase, message: string) {
  const result = await database.tree.commit(message, {
    ...(await credentials(database)),
    authorId: scope!.userId,
    operationId: crypto.randomUUID()
  });
  if (!result.ok) throw new Error(`commit rejected: ${JSON.stringify(result)}`);
  return result.commitId;
}

/** 两个页面都调：以夹具账号的验证码登录（拿真实会话），打开同一个空间库并导入服务端的主干。 */
export async function v10Open(options: {
  teamId: string;
  appId: string;
  userId: string;
  email: string;
  otp: string;
  supabaseUrl: string;
  supabaseKey: string;
}): Promise<string> {
  const client = createClient(options.supabaseUrl, options.supabaseKey, { auth: { persistSession: false } });
  const signed = await client.auth.verifyOtp({ email: options.email, token: options.otp, type: 'email' });
  if (signed.error || !signed.data.session) throw new Error(`sign-in failed: ${signed.error?.message}`);
  token = signed.data.session.access_token;
  scope = { userId: options.userId, teamId: options.teamId, appId: options.appId };
  space = await openSpace(scope, 'v10');
  // 一次性栈刚起来时 PostgREST 可能还在重载结构缓存（PGRST002）：短暂重试
  let data: unknown;
  for (let attempt = 1; ; attempt++) {
    // 阶段 E2 起下发读平台的下载函数（上移的 admin_commit_exchange 不再是读取契约）
    const answer = await client.rpc('rx_team_commit_page', {
      p_team_id: options.teamId,
      p_app_id: options.appId,
      p_ref: 'shared',
      p_after: null,
      p_limit: 100
    });
    if (!answer.error) {
      data = answer.data;
      break;
    }
    if (attempt >= 20 || answer.error.code !== 'PGRST002') throw new Error(`download failed: ${answer.error.message}`);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const page = data as { head: string; commits: unknown[] };
  serverHead = page.head;
  // 导入服务端主干（第二个页面打开时库里已有，重复导入已有的提交不改动任何东西）
  const imported = await space.tree.importCommits(
    page.commits.map(json => parseCommitExchangeRecord(json)),
    await credentials(space)
  );
  if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
  return serverHead;
}

/** 甲调：在服务端主干头上建 a1、a2、wt、wt2 四条分支，停在 a1。 */
export async function v10Setup(): Promise<void> {
  for (const branch of ['a1', 'a2', 'wt', 'wt2']) {
    const created = await space!.tree.createBranchFromCommit(branch, serverHead);
    if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
  }
  await space!.switchBranch('a1');
}

/** 乙调：为 wt 开一个可写检出位并挂上（此后这个页面的读写都在那套表上）。 */
export async function v10Mount(): Promise<{ id: string } | { error: string }> {
  try {
    const worktree = await space!.rx.workingTree.checkouts.add('wt');
    await space!.rx.workingTree.checkouts.mount(worktree.id);
    return { id: worktree.id };
  } catch (error) {
    return { error: String(error).slice(0, 400) };
  }
}

/** 在新页面重开原来的本机空间库，不导入任何版本。 */
export async function v10OpenLocal(teamScope: TeamScope): Promise<void> {
  space = await openSpace(teamScope, 'v10');
}

/** 挂载指定检出位，返回挂载结果或平台拒绝的原因。 */
export async function v10MountExisting(id: string) {
  try {
    await space!.rx.workingTree.checkouts.mount(id);
    return 'mounted';
  } catch (error) {
    if (error instanceof WorktreeUnavailableError) return error.reason;
    throw error;
  }
}

/** 不切分支，读出当前挂载处的状态与资产。 */
export async function v10ReadCheckout() {
  const { branchId, entryCount } = await space!.tree.status();
  return { branchId, entryCount, assets: await names(space!) };
}

/** 甲调：`rounds` 轮在 a1、a2 之间写入、存版本、切分支，每轮再拉取一次（切到主干镜像导入一个版本、切回）。 */
export async function v10MainLoop(options: { rounds: number }) {
  const expected: Record<string, string[]> = { a1: [], a2: [], main: [] };
  let parent = serverHead;
  let trunk: Records = {};
  const errors: { round: number; error: string }[] = [];
  for (let round = 1; round <= options.rounds; round++) {
    const branch = round % 2 === 1 ? 'a1' : 'a2';
    try {
      await space!.switchBranch(branch);
      await create(space!, `甲-${branch}-${round}`);
      expected[branch].push(`资产-甲-${branch}-${round}`);
      await commit(space!, `甲 ${round}`);
      // 拉取：主干镜像导入一个版本（新增一个分类），切回
      await space!.switchBranch('main');
      const id = crypto.randomUUID();
      const next = {
        ...trunk,
        [id]: { entity: 'AssetCategory', fields: { name: `主干-${round}`, description: null } }
      };
      const version = exchangeRecord(crypto.randomUUID(), parent, scope!.userId, `主干 ${round}`, trunk, next);
      const imported = await space!.tree.importCommits([version], await credentials(space!));
      if (!imported.ok) throw new Error(`pull import rejected: ${JSON.stringify(imported)}`);
      parent = version.commitId;
      trunk = next;
      await space!.switchBranch(branch);
    } catch (error) {
      errors.push({ round, error: String(error).slice(-200) });
    }
  }
  return { expected, errors, current: await space!.currentBranch() };
}

/** 核对用：逐条分支读出当前位置的资产名称（两个页面的循环都结束之后调，不与对方争库），最后切回 `back`。 */
export async function v10Seen(options: { branches: string[]; back: string }) {
  const seen: Record<string, string[]> = {};
  for (const branch of options.branches) {
    await space!.switchBranch(branch);
    seen[branch] = await names(space!);
  }
  await space!.switchBranch(options.back);
  return { seen, current: await space!.currentBranch() };
}

/** 乙调：`rounds` 轮在检出位里写入、存版本，并在 wt 与 wt2 之间切换（检出位里切分支只推进它自己）。 */
export async function v10WorktreeLoop(options: { rounds: number }) {
  const expected: Record<string, string[]> = { wt: [], wt2: [] };
  const errors: { round: number; error: string }[] = [];
  for (let round = 1; round <= options.rounds; round++) {
    const branch = round % 2 === 1 ? 'wt' : 'wt2';
    try {
      await space!.switchBranch(branch);
      await create(space!, `乙-${branch}-${round}`);
      expected[branch].push(`资产-乙-${branch}-${round}`);
      await commit(space!, `乙 ${round}`);
    } catch (error) {
      errors.push({ round, error: String(error).slice(-200) });
    }
  }
  return { expected, errors, current: await space!.currentBranch() };
}

/** 乙调：在检出位里导出 wt 自主干头之后的版本，作为新任务经命令入口上传，返回服务端的应答。 */
export async function v10Upload(options: { teamId: string; appId: string }) {
  await space!.switchBranch('wt');
  const { commits } = await space!.tree.exportCommits({ afterCommitId: serverHead });
  const send = async (command: Record<string, unknown>) => {
    const response = await fetch(`/collaboration-api/workspaces/${options.teamId}/${options.appId}/commands`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...command, operationId: crypto.randomUUID() })
    });
    return { status: response.status, body: await response.json() };
  };
  const taskId = crypto.randomUUID();
  const task = await send({ type: 'task', id: taskId, name: taskId, expectedHead: serverHead });
  // 上传经平台的提交交换入口（`teams/:团队/apps/:应用/commits`，阶段 E2 起 Admin 的命令入口不再收上传）
  const response = await fetch(`/collaboration-api/teams/${options.teamId}/apps/${options.appId}/commits`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      operationId: crypto.randomUUID(),
      ref: `tasks/${taskId}`,
      expectedHead: serverHead,
      commits: commits.map(record => serializeCommitExchangeRecord(record))
    })
  });
  const upload = { status: response.status, body: await response.json() };
  return { exported: commits.length, task: task.status, upload: upload.status, body: upload.body };
}

/** 在当前挂载的检出位连续保存一组记录。 */
export async function v10WriteAssets(prefix: string, rounds: number): Promise<void> {
  for (let round = 0; round < rounds; round++) await create(space!, `${prefix}-${round}`);
}

/** 在主检出位写入一行后保持事务开启，直到另一个页面完成等待测试。 */
export async function v10HoldWrite(): Promise<void> {
  const database = space!.rx;
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const adapter = await firstValueFrom(database.localAdapter$);
  const rows = [...assetRows(space!, '持锁者')];
  const done = adapter.transaction(async executor => {
    await executor.saveMany(rows);
    ready.resolve();
    await release.promise;
  });
  heldWrite = { release: release.resolve, done };
  void done.catch(ready.reject);
  await ready.promise;
}

/** 结束正在持锁的写事务。 */
export async function v10ReleaseWrite(): Promise<void> {
  const current = heldWrite;
  heldWrite = undefined;
  current?.release();
  await current?.done;
}

/** 统计写入留下的工作树条目与变更日志。 */
export async function v10WriteFootprint(): Promise<{ entries: number; changes: number }> {
  const adapter = await firstValueFrom(space!.rx.localAdapter$);
  const changes = await adapter.transaction(
    executor => executor.getRepository(AiaoRxChange).count({ where: { combinator: 'and', rules: [] } }),
    false
  );
  return { entries: (await space!.tree.status()).entryCount, changes };
}

/** 读出主检出位上所有资产名称。 */
export const v10SharedMainNames = (): Promise<string[]> => names(space!);

export async function v10Close(): Promise<void> {
  await space?.close();
  space = undefined;
}
