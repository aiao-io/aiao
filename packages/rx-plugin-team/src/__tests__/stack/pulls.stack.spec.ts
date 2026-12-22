/**
 * US-322 AC#1～#7、#9 与后续 `onlyActiveReviewersBlock` 的真栈用例：一次性 Supabase 栈上只装本包的参考 SQL（01～07），命令入口以 Node 与 Edge Function 两种形态
 * 部署在栈的 docker 网络里（`scripts/stack.mjs`），两个入口跑同一组用例（`describe.each`），各用自己的分区。
 *
 * 设备是真实的 AiaoRx（PGlite 内存库 + 历史 + 工作树 + 团队插件，`prOnly` 声明价目表实体），任务分支经 `TeamCommitSync` 推送，
 * 数据 PR 经 `TeamPullClient` / `TeamPullSession`，合并的共享提交经 `rx_team_commit_page()` 下载回设备的主干（US-321）。
 * 服务端写了什么，以迁移所有者在库里数行为准。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { randomUUID } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import { TeamCommitError, type TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamCommitClient } from '../../commits.js';
import { aiaoRxPluginTeam, type AiaoRxPluginTeam } from '../../plugin.js';
import type { TeamMergePolicy, TeamResolution } from '../../pull-protocol.js';
import { teamSchemaOf, type TeamPullClient } from '../../pulls.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  holdSession,
  holdWorkbenches,
  literal,
  member,
  outcomeOf,
  runId,
  settle,
  sql,
  team,
  until,
  url,
  waitingOn,
  type Account
} from './stack-env.js';

const entries: [string, string][] = [
  ['Node', process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''],
  ['Edge Function', process.env['TEAM_STACK_COMMANDS_EDGE'] ?? '']
];

/** 价目表的一项：仅经 PR 的实体（`SyncType.None`，只经提交交换与数据 PR 在设备之间流动）。 */
class PriceBase extends EntityBase {
  declare sku: string;
  declare amount: number;
  declare currency: string;
}
const Price = Entity({
  name: 'Price',
  tableName: 'prices',
  sync: { type: SyncType.None, local: { adapter: 'pglite' } },
  properties: [
    { name: 'sku', type: PropertyType.string, unique: true },
    { name: 'amount', type: PropertyType.number },
    { name: 'currency', type: PropertyType.enum, enum: ['CNY', 'USD'], default: 'CNY' }
  ]
})(PriceBase);

/** 一台设备：某个用户的本地库，连着某个命令入口。 */
interface Device {
  readonly who: Account;
  readonly rx: AiaoRx;
  readonly team: AiaoRxPluginTeam;
  readonly commits: TeamCommitClient;
  readonly pulls: TeamPullClient;
}

const opened: AiaoRx[] = [];
let devices = 0;

async function device(who: Account, commandsUrl: string): Promise<Device> {
  const rx = new AiaoRx({
    dbName: `pulls-${runId}-${devices++}`,
    context: { userId: who.id },
    entities: [Price],
    sync: { type: SyncType.None, local: { adapter: 'pglite' } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginWorkingTree);
  rx.use(aiaoRxPluginTeam, {
    supabase: clientOf(who.id),
    commands: { url: commandsUrl, accessToken: async () => accessToken(who.id) },
    prOnly: { entities: [Price] }
  });
  opened.push(rx);
  await rx.connect('pglite');
  await rx.workingTree.enable();
  const [plugin] = rx.getPlugins('team') as AiaoRxPluginTeam[];
  return { who, rx, team: plugin, commits: plugin.commits as TeamCommitClient, pulls: plugin.pulls as TeamPullClient };
}

/** 在当前分支上提交工作树里的改动。 */
async function commit(target: Device, message: string): Promise<string> {
  const status = await target.rx.workingTree.status();
  const result = await target.rx.workingTree.commit(message, {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: target.who.id,
    operationId: randomUUID()
  });
  expect(result.ok).toBe(true);
  return (result as { commitId: string }).commitId;
}

const prices = (target: Device) =>
  firstValueFrom(target.rx.entityManager.getRepository(Price).find({ where: { combinator: 'and', rules: [] } }));

/** 新建一项价格并提交。 */
async function insertPrice(target: Device, sku: string, amount: number): Promise<string> {
  const price = target.rx.entityManager.instantiate(Price);
  price.sku = sku;
  price.amount = amount;
  await target.rx.entityManager.save(price);
  await commit(target, `新增 ${sku}`);
  return price.id;
}

/** 改一项价格的金额并提交。 */
async function setAmount(target: Device, amount: number): Promise<void> {
  const [price] = await prices(target);
  price.amount = amount;
  await target.rx.entityManager.save(price);
  await commit(target, `改价 ${amount}`);
}

/** 主干此刻的头（只读投影）。 */
const trunkOf = async (target: Device, partition: TeamCommitPartition) =>
  (await target.commits.head(partition, 'main'))?.head ?? null;

/** 设备切回本地主干，把服务端主干在 `after` 之后的提交导入。 */
async function pullTrunk(target: Device, partition: TeamCommitPartition, after: string | null) {
  await target.rx.versionManager.switchBranch('main');
  return target.team.commitSync(partition).pull({ ref: 'main', afterCommitId: after });
}

/** 从本地主干开一条任务分支、改动、推到 `tasks/<name>`。 */
async function task(target: Device, partition: TeamCommitPartition, name: string, change: () => Promise<unknown>) {
  const since = await trunkOf(target, partition);
  await target.rx.versionManager.createBranch(`task-${name}`);
  await target.rx.versionManager.switchBranch(`task-${name}`);
  await change();
  const pushed = await target.team.commitSync(partition).push({ ref: `tasks/${name}`, expectedHead: null, since });
  expect(pushed.ok).toBe(true);
}

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 服务端在这个分区里的行数：主干内容、提交、主干修订号、PR 状态、候选、审核、审计与 PR 回执。 */
async function rowsOf(partition: TeamCommitPartition): Promise<string> {
  const where = `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;
  return sql(`SELECT concat_ws('/',
    (SELECT count(*) FROM rx_team.records WHERE ${where}),
    (SELECT count(*) FROM rx_team.commits WHERE ${where}),
    (SELECT coalesce(max(revision), 0) FROM rx_team.refs WHERE ${where} AND ref = 'main'),
    (SELECT string_agg(state, ',' ORDER BY seq) FROM rx_team.pulls WHERE ${where}),
    (SELECT count(*) FROM rx_team.candidates WHERE ${where}),
    (SELECT count(*) FROM rx_team.reviews WHERE ${where}),
    (SELECT count(*) FROM rx_team.audit WHERE ${where}),
    (SELECT count(*) FROM rx_team.pull_operations WHERE ${where}))`);
}

const teamId = `p-${runId}`;
let admin: Account;
let author: Account;
let reviewer: Account;
let merger: Account;
let finance: Account;
let reader: Account;

beforeAll(async () => {
  [admin, author, reviewer, merger, finance, reader] = await Promise.all(
    ['p-admin', 'p-author', 'p-reviewer', 'p-merger', 'p-finance', 'p-reader'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, finance, ['read', 'review']);
  await member(teamId, reader, ['read']);
});
// 每个用例只用自己开的设备，用例结束就关：攒到文件末尾一起关时，PGlite 内存库会让测试进程占到 14 GB
afterEach(async () => {
  for (const rx of opened.splice(0)) await rx.disconnectAll();
});

describe.skipIf(!url || !container).each(entries)('US-322 仅经 PR 写入（命令入口：%s）', (entry, commandsUrl) => {
  const partitionOf = (name: string): TeamCommitPartition => ({
    teamId,
    appId: `${entry.startsWith('Node') ? 'node' : 'edge'}-${name}`
  });

  /** 管理员登记价目表工作台（可选规则），作者在空库上建出主干（空的根）。 */
  async function workbench(name: string, policy?: TeamMergePolicy) {
    const partition = partitionOf(name);
    const desk = await device(admin, commandsUrl);
    await desk.pulls.registerSchema(partition, { schema: teamSchemaOf([Price], 1) });
    if (policy) await desk.pulls.setPolicy(partition, { expectedRevision: 1, policy });
    const a = await device(author, commandsUrl);
    expect(await a.team.commitSync(partition).push({ ref: 'main', expectedHead: null })).toMatchObject({ ok: true });
    return { partition, desk, a, root: (await trunkOf(a, partition)) as string };
  }

  /** 一个 PR 从建、生成候选、批准到合并（审核者与财务先后批准）。 */
  async function land(partition: TeamCommitPartition, by: Device, name: string) {
    const pull = await by.pulls.create(partition, { sourceRef: `tasks/${name}`, title: name });
    const candidate = await by.pulls.generateCandidate(partition, pull.pullId, {
      expectedRevision: pull.revision,
      resolutions: []
    });
    for (const who of [reviewer, finance])
      await (
        await device(who, commandsUrl)
      ).pulls.review(partition, pull.pullId, {
        verdict: 'approve',
        candidateId: candidate.candidateId,
        expectedRevision: 0
      });
    const m = await device(merger, commandsUrl);
    return m.pulls.merge(partition, pull.pullId, {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
  }

  /** C04 回归例的场景：主干上 p1 = 100；作者开了改成 120 的 PR；管理员的另一条任务把它改成 110 并合并。 */
  async function regression(name: string, policy?: TeamMergePolicy) {
    const { partition, a: first } = await workbench(name, policy);
    await task(first, partition, 'seed', () => insertPrice(first, 'A', 100));
    const seeded = await land(partition, first, 'seed');
    // 作者在另一台空设备上从主干接着做（主干经下载回到设备，US-321）
    const a = await device(author, commandsUrl);
    expect(await pullTrunk(a, partition, null)).toMatchObject({ ok: true, head: seeded.mergeCommitId });
    await task(a, partition, 'raise', () => setAmount(a, 120));
    const raise = await a.pulls.create(partition, { sourceRef: 'tasks/raise', title: '涨到 120' });
    const b = await device(admin, commandsUrl);
    expect(await pullTrunk(b, partition, null)).toMatchObject({ ok: true, head: seeded.mergeCommitId });
    await task(b, partition, 'cut', () => setAmount(b, 110));
    await land(partition, b, 'cut');
    const [price] = await prices(a);
    const at = { namespace: 'public', entity: 'Price', entityId: price.id, field: 'amount' };
    return { partition, a, raise, at, m: await device(merger, commandsUrl), r: await device(reviewer, commandsUrl) };
  }

  it('AC#1 有 edit 与 merge 的成员推进主干、直写共享数据的表与函数：一律被拒，主干、主干内容与审计都不变', async () => {
    const { partition, a, root } = await workbench('ac1');
    await task(a, partition, 'seed', () => insertPrice(a, 'A', 1));
    await land(partition, a, 'seed');
    const before = await rowsOf(partition);
    const m = await device(merger, commandsUrl);
    await pullTrunk(m, partition, null);
    await insertPrice(m, 'B', 2);
    const local = await rejection(
      m.team.commitSync(partition).push({ ref: 'main', expectedHead: await trunkOf(m, partition) })
    );
    expect(local.details).toEqual({ problem: 'protected_ref', ref: 'main' });
    const exported = await m.rx.workingTree.exportCommits({ afterCommitId: (await trunkOf(m, partition)) as string });
    const server = await rejection(
      m.commits.upload(partition, {
        operationId: `op-${randomUUID()}`,
        ref: 'main',
        expectedHead: await trunkOf(m, partition),
        commits: exported.commits
      })
    );
    expect(server).toMatchObject({ code: 'forbidden', details: { problem: 'protected_ref', ref: 'main' } });
    const supabase = clientOf(merger.id);
    const direct = await Promise.all([
      supabase.schema('rx_team').from('records').insert({ team_id: teamId, app_id: partition.appId }),
      supabase.schema('rx_team').from('refs').update({ head: root }).eq('team_id', teamId),
      supabase.schema('rx_team').from('audit').delete().eq('team_id', teamId),
      supabase.from('rx_team_refs').update({ head: root }).eq('team_id', teamId).select(),
      supabase.rpc('pull_event', { p_team_id: teamId, p_kinds: ['refs'], p_ids: ['main'] }),
      supabase.schema('rx_team').rpc('pull_lock', { p_team_id: teamId })
    ]);
    expect(direct.map(result => result.error !== null)).toEqual([true, true, true, true, true, true]);
    expect(await rowsOf(partition)).toBe(before);
  });

  it('AC#2 生成候选：候选不可变，记下 B / S / T、冲突选择、结果摘要与规则版本', async () => {
    const { partition, raise, at, m } = await regression('ac2');
    const candidate = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision,
      resolutions: [{ ...at, choice: 'source' }]
    });
    expect(candidate).toMatchObject({
      resolutions: [{ ...at, choice: 'source' }],
      conflicts: [],
      summary: { inserted: 0, updated: 1, deleted: 0 },
      findings: [],
      schemaVersion: 1,
      policyRevision: 1,
      createdBy: merger.id
    });
    const stored = await sql(`SELECT base || '/' || source || '/' || target FROM rx_team.candidates
      WHERE candidate_id = ${literal(candidate.candidateId)}`);
    expect(stored).toBe(`${candidate.base}/${candidate.source}/${candidate.target}`);
    expect(candidate.target).toBe(await trunkOf(m, partition));
    await expect(
      sql(
        `SET ROLE rx_team_commands; UPDATE rx_team.candidates SET digest = repeat('0', 64)
        WHERE candidate_id = ${literal(candidate.candidateId)}`,
        'supabase_admin'
      )
    ).rejects.toThrow(/permission denied/);
    const view = await m.pulls.read(partition, raise.pullId);
    expect(view.candidate).toEqual(candidate);
  });

  it('AC#3 C04 回归例：C1 的批准与检查不能授权 C2；C2 有了自己的批准才能合并', async () => {
    const { partition, raise, at, m, r } = await regression('ac3');
    const open = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision,
      resolutions: []
    });
    expect(open.conflicts).toEqual([expect.objectContaining({ ...at, base: 100, source: 120, target: 110 })]);
    const c1 = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision + 1,
      resolutions: [{ ...at, choice: 'source' }]
    });
    await r.pulls.review(partition, raise.pullId, {
      verdict: 'approve',
      candidateId: c1.candidateId,
      expectedRevision: 0
    });
    const custom: TeamResolution = { ...at, choice: 'custom', value: 999 };
    const c2 = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision + 2,
      resolutions: [custom]
    });
    const merge = (candidateId: string, operationId = `op-${randomUUID()}`) =>
      m.pulls.merge(partition, raise.pullId, {
        operationId,
        candidateId,
        expectedSourceHead: c2.source,
        expectedTargetHead: c2.target
      });
    expect(await rejection(merge(c2.candidateId))).toMatchObject({
      code: 'blocked',
      details: { reasons: ['approvals_missing'] }
    });
    expect((await rejection(merge(c1.candidateId))).code).toBe('stale');
    const self = await rejection(
      m.pulls.review(partition, raise.pullId, { verdict: 'approve', candidateId: c2.candidateId, expectedRevision: 0 })
    );
    expect(self.details['problem']).toBe('self_review');
    await r.pulls.review(partition, raise.pullId, {
      verdict: 'approve',
      candidateId: c2.candidateId,
      expectedRevision: 1
    });
    const receipt = await merge(c2.candidateId);
    const reader$ = await device(reader, commandsUrl);
    expect(await pullTrunk(reader$, partition, null)).toMatchObject({ ok: true, head: receipt.mergeCommitId });
    expect((await prices(reader$)).map(price => price.amount)).toEqual([999]);
  });

  it('AC#4 未解除的要求修改、批准人失去审核权：拒绝合并并给出阻塞原因', async () => {
    const { partition, a } = await workbench('ac4');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const f = await device(finance, commandsUrl);
    await f.pulls.review(partition, pull.pullId, { verdict: 'request_changes', reason: '缺币种', expectedRevision: 0 });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const m = await device(merger, commandsUrl);
    const merge = () =>
      m.pulls.merge(partition, pull.pullId, {
        candidateId: candidate.candidateId,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target
      });
    expect(await rejection(merge())).toMatchObject({
      code: 'blocked',
      details: { reasons: ['changes_requested'], changesRequestedBy: [finance.id] }
    });
    const desk = await device(admin, commandsUrl);
    await desk.pulls.review(partition, pull.pullId, {
      verdict: 'dismiss',
      reviewerId: finance.id,
      reason: '已沟通',
      expectedRevision: 1
    });
    const [current] = (await desk.team.members.list(teamId)).filter(item => item.userId === reviewer.id);
    await desk.team.members.setPermissions(teamId, reviewer.id, ['read'], current.generation);
    expect(await rejection(merge())).toMatchObject({ code: 'blocked', details: { reasons: ['approvals_missing'] } });
    await desk.team.members.setPermissions(teamId, reviewer.id, ['read', 'review'], current.generation + 1);
    expect(await rejection(merge())).toMatchObject({ code: 'blocked', details: { reasons: ['approvals_missing'] } });
  });

  it('后续 onlyActiveReviewersBlock：审核者失去审核权之后，默认的命令入口照样拦着；打开选项的不拦，恢复审核权重新拦', async () => {
    const { partition, a } = await workbench('active-reviewers');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const f = await device(finance, commandsUrl);
    await f.pulls.review(partition, pull.pullId, { verdict: 'request_changes', reason: '缺币种', expectedRevision: 0 });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const mergeThrough = async (commands: string) => {
      const m = await device(merger, commands);
      return m.pulls.merge(partition, pull.pullId, {
        candidateId: candidate.candidateId,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target
      });
    };
    const blocked = {
      code: 'blocked',
      details: { reasons: ['changes_requested'], changesRequestedBy: [finance.id] }
    };
    const lapsing = `${commandsUrl}/active-reviewers`;
    const desk = await device(admin, lapsing);
    /** 改财务的权限；代次先读一遍，每次加一。 */
    const permit = async (permissions: ('read' | 'review')[]) => {
      const [current] = (await desk.team.members.list(teamId)).filter(item => item.userId === finance.id);
      await desk.team.members.setPermissions(teamId, finance.id, permissions, current.generation);
    };
    try {
      expect(await rejection(mergeThrough(lapsing))).toMatchObject(blocked);
      await permit(['read']);
      expect(await rejection(mergeThrough(commandsUrl))).toMatchObject(blocked);
      expect(await desk.pulls.read(partition, pull.pullId)).toMatchObject({ blockers: [], changesRequestedBy: [] });
      await permit(['read', 'review']);
      expect(await rejection(mergeThrough(lapsing))).toMatchObject(blocked);
      await permit(['read']);
      expect(await mergeThrough(lapsing)).toMatchObject({ pullId: pull.pullId, trunk: 'main' });
    } finally {
      // 财务是这一组用例共用的成员
      await permit(['read', 'review']);
    }
  });

  it('AC#5 合并：共享数据、主干头、合并提交、审计与回执一起提交；任一步失败整笔回滚', async () => {
    const { partition, a, root } = await workbench('ac5');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const m = await device(merger, commandsUrl);
    const request = {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    };
    const before = await rowsOf(partition);
    const trigger = `us322_fail_${partition.appId.replaceAll('-', '_')}`;
    await sql(
      `CREATE FUNCTION public.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$;
       CREATE TRIGGER ${trigger} BEFORE INSERT ON rx_team.audit FOR EACH ROW
         WHEN (NEW.app_id = ${literal(partition.appId)}) EXECUTE FUNCTION public.${trigger}();`,
      'supabase_admin'
    );
    const failed = await rejection(
      m.pulls.merge(partition, pull.pullId, { operationId: `op-${randomUUID()}`, ...request })
    );
    expect(failed.code).toBe('internal');
    expect(await rowsOf(partition)).toBe(before);
    await sql(`DROP TRIGGER ${trigger} ON rx_team.audit; DROP FUNCTION public.${trigger}();`, 'supabase_admin');
    const receipt = await m.pulls.merge(partition, pull.pullId, { operationId: `op-${randomUUID()}`, ...request });
    const where = `team_id = ${literal(teamId)} AND app_id = ${literal(partition.appId)}`;
    expect(await rowsOf(partition)).toBe('1/3/2/merged/1/1/2/5');
    expect(
      await sql(`SELECT kind || '/' || author_id || '/' || array_to_string(parent_ids, ',') FROM rx_team.commits
        WHERE ${where} AND commit_id = ${literal(receipt.mergeCommitId)}`)
    ).toBe(`merge/${merger.id}/${root},${candidate.source}`);
    expect(await sql(`SELECT head FROM rx_team.refs WHERE ${where} AND ref = 'main'`)).toBe(receipt.mergeCommitId);
    expect(await sql(`SELECT actor_id || '/' || commit_id FROM rx_team.audit WHERE ${where} AND kind = 'merge'`)).toBe(
      `${merger.id}/${receipt.mergeCommitId}`
    );
    expect(await sql(`SELECT fields ->> 'sku' FROM rx_team.records WHERE ${where}`)).toBe('A');
  });

  it('AC#6 同一幂等键重试已成功的合并：返回原回执、不重复合并；同一键配不同候选被拒', async () => {
    const { partition, a } = await workbench('ac6');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const m = await device(merger, commandsUrl);
    const request = {
      operationId: `merge-${randomUUID()}`,
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    };
    const receipt = await m.pulls.merge(partition, pull.pullId, request);
    const after = await rowsOf(partition);
    expect(await m.pulls.merge(partition, pull.pullId, request)).toEqual(receipt);
    expect(await rowsOf(partition)).toBe(after);
    expect(
      (await rejection(m.pulls.merge(partition, pull.pullId, { ...request, candidateId: randomUUID() }))).code
    ).toBe('idempotency');
  });

  it('AC#7 新 schema 版本会让现有共享数据不合法：拒绝并列出不合法的记录', async () => {
    const { partition, desk, a } = await workbench('ac7');
    await task(a, partition, 't', async () => {
      await insertPrice(a, 'A', 1);
      const [price] = await prices(a);
      price.currency = 'USD';
      await a.rx.entityManager.save(price);
      await commit(a, '换币种');
    });
    await land(partition, a, 't');
    const [price] = await prices(a);
    const base = teamSchemaOf([Price], 2);
    const stricter = {
      ...base,
      entities: base.entities.map(item => ({
        ...item,
        fields: item.fields.map(field => (field.name === 'currency' ? { ...field, values: ['CNY'] } : field))
      }))
    };
    const error = await rejection(desk.pulls.registerSchema(partition, { schema: stricter }));
    expect(error).toMatchObject({
      code: 'invalid',
      details: {
        problem: 'schema_violations',
        total: 1,
        violations: [{ namespace: 'public', entity: 'Price', entityId: price.id, problem: 'value', field: 'currency' }]
      }
    });
    expect(await desk.pulls.workbench(partition)).toMatchObject({ schema: { version: 1 } });
    expect(await desk.pulls.registerSchema(partition, { schema: base })).toMatchObject({ schema: { version: 2 } });
  });

  it('AC#9 两个审批阶段 + 保留已有批准：两个阶段都批准才能合并，C1 的批准照样不能授权 C2', async () => {
    const twoStages: TeamMergePolicy = {
      stages: [
        { name: 'business', minimum: 1, reviewers: [reviewer.id, admin.id] },
        { name: 'finance', minimum: 1, reviewers: [finance.id] }
      ],
      keepApprovals: true
    };
    const { partition, raise, at, m, r } = await regression('ac9', twoStages);
    const f = await device(finance, commandsUrl);
    const c1 = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision,
      resolutions: [{ ...at, choice: 'source' }]
    });
    const approve = (who: Device, candidateId: string, expectedRevision: number) =>
      who.pulls.review(partition, raise.pullId, { verdict: 'approve', candidateId, expectedRevision });
    expect(await rejection(approve(f, c1.candidateId, 0))).toMatchObject({
      code: 'blocked',
      details: { reasons: ['stage_waiting'], waiting: ['business'] }
    });
    await approve(r, c1.candidateId, 0);
    const merge = (candidateId: string) =>
      m.pulls.merge(partition, raise.pullId, {
        candidateId,
        expectedSourceHead: c1.source,
        expectedTargetHead: c1.target
      });
    expect(await rejection(merge(c1.candidateId))).toMatchObject({ details: { reasons: ['approvals_missing'] } });
    await approve(f, c1.candidateId, 0);
    expect((await m.pulls.read(partition, raise.pullId)).stages.map(stage => stage.complete)).toEqual([true, true]);
    const c2 = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision + 1,
      resolutions: [{ ...at, choice: 'custom', value: 999 }]
    });
    expect(c2.approvalBase).toBe(c2.candidateId);
    expect(await rejection(merge(c2.candidateId))).toMatchObject({ details: { reasons: ['approvals_missing'] } });
    await approve(r, c2.candidateId, 1);
    expect(await rejection(merge(c2.candidateId))).toMatchObject({ details: { reasons: ['approvals_missing'] } });
    await approve(f, c2.candidateId, 1);
    expect(await merge(c2.candidateId)).toMatchObject({ candidateId: c2.candidateId, trunk: 'main' });
  });

  it('AC#9 保留已有批准：旧候选的冲突选择从 jsonb 读回、键序变了，主干前进之后同样选择的新候选照样沿用批准', async () => {
    const twoStages: TeamMergePolicy = {
      stages: [
        { name: 'business', minimum: 1, reviewers: [reviewer.id, admin.id] },
        { name: 'finance', minimum: 1, reviewers: [finance.id] }
      ],
      keepApprovals: true
    };
    const { partition, raise, at, m, r } = await regression('keep', twoStages);
    const f = await device(finance, commandsUrl);
    const resolutions: TeamResolution[] = [{ ...at, choice: 'source' }];
    const c1 = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision,
      resolutions
    });
    for (const who of [r, f])
      await who.pulls.review(partition, raise.pullId, {
        verdict: 'approve',
        candidateId: c1.candidateId,
        expectedRevision: 0
      });
    // 主干前进：管理员另一条只新增价格的任务合并，来源要改的内容（p1 改成 120）不变
    const b = await device(admin, commandsUrl);
    await pullTrunk(b, partition, null);
    await task(b, partition, 'more', () => insertPrice(b, 'B', 5));
    await land(partition, b, 'more');
    const c2 = await m.pulls.generateCandidate(partition, raise.pullId, {
      expectedRevision: raise.revision + 1,
      resolutions
    });
    expect(c2.target).not.toBe(c1.target);
    expect(c2.approvalBase).toBe(c1.candidateId);
    expect((await m.pulls.read(partition, raise.pullId)).blockers).toEqual([]);
    expect(
      await m.pulls.merge(partition, raise.pullId, {
        candidateId: c2.candidateId,
        expectedSourceHead: c2.source,
        expectedTargetHead: c2.target
      })
    ).toMatchObject({ candidateId: c2.candidateId });
  });

  it('PR 回执按调用者区分：别的成员先用合并的操作 ID 发了别的命令，合并照常；同一调用者换请求复用同一 ID 报 idempotency', async () => {
    const { partition, a } = await workbench('receipts');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    // 会话合并用的操作 ID 由 PR 与候选决定，两者团队里谁都读得到：作者抢先拿它建另一个 PR
    const claimed = `merge-${pull.pullId}-${candidate.candidateId}`;
    await task(a, partition, 'other', () => insertPrice(a, 'B', 2));
    const squatted = await a.pulls.create(partition, {
      operationId: claimed,
      sourceRef: 'tasks/other',
      title: 'other'
    });
    const m = await device(merger, commandsUrl);
    const session = m.team.pull(partition, pull.pullId);
    await session.refresh();
    const merged = await session.merge();
    expect(merged.pull).toMatchObject({ state: 'merged', mergedBy: merger.id });
    const where = `team_id = ${literal(teamId)} AND app_id = ${literal(partition.appId)}`;
    expect(
      await sql(`SELECT string_agg(actor_id, ',' ORDER BY actor_id) FROM rx_team.pull_operations
        WHERE ${where} AND operation_id = ${literal(claimed)}`)
    ).toBe([author.id, merger.id].sort().join(','));
    expect(await a.pulls.create(partition, { operationId: claimed, sourceRef: 'tasks/other', title: 'other' })).toEqual(
      squatted
    );
    const reused = await rejection(
      a.pulls.create(partition, { operationId: claimed, sourceRef: 'tasks/other', title: '换了标题' })
    );
    expect(reused.code).toBe('idempotency');
  });

  it('往 PR 的来源引用上传与合并这个 PR 同时进行：不死锁，上传成功，合并按来源头已变报 stale', async () => {
    const { partition, a } = await workbench('merge-race');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    await setAmount(a, 2);
    const commits = (await a.rx.workingTree.exportCommits({ afterCommitId: candidate.source })).commits;
    const m = await device(merger, commandsUrl);
    const release = await holdWorkbenches();
    // 上传已经锁住来源引用（事务级咨询锁），停在读主干名上；之后写提交时外键要对团队行取 KEY SHARE
    const uploading = settle(
      a.commits.upload(partition, {
        operationId: `op-${randomUUID()}`,
        ref: 'tasks/t',
        expectedHead: candidate.source,
        commits
      })
    );
    // 上传停住之后再合并：合并先锁团队行（rx_team.pull_lock）与 PR 行，停在读工作台上；之后要锁来源引用
    const merging = settle(
      until(waitingOn('SELECT trunk FROM rx_team.workbenches%')).then(() =>
        m.pulls.merge(partition, pull.pullId, {
          candidateId: candidate.candidateId,
          expectedSourceHead: candidate.source,
          expectedTargetHead: candidate.target
        })
      )
    );
    try {
      await until(waitingOn('SELECT trunk, schema, policy, policy_revision FROM rx_team.workbenches%'));
    } finally {
      await release();
    }
    const [uploaded, merged] = await Promise.all([uploading, merging]);
    expect(outcomeOf(uploaded)).toBe('ok');
    expect(uploaded).toMatchObject({ value: { ok: true, receipt: { ref: 'tasks/t', created: 1 } } });
    // 合并要么排在上传之前完成，要么排在之后、按来源头已变报 stale；不能是死锁这类别的失败
    if (merged.status === 'fulfilled') expect(merged.value).toMatchObject({ candidateId: candidate.candidateId });
    else expect(outcomeOf(merged)).toMatchObject({ code: 'stale' });
    expect(await a.commits.head(partition, 'tasks/t')).toMatchObject({ head: commits[commits.length - 1].commitId });
  });

  it('US-334 AC#10 合并持着 PR 行等来源引用时，持着来源引用的会话插入外键指向这个 PR 的行：不死锁，插入提交，合并照常', async () => {
    const { partition, a } = await workbench('fk-race');
    await task(a, partition, 't', () => insertPrice(a, 'A', 1));
    const pull = await a.pulls.create(partition, { sourceRef: 'tasks/t', title: 't' });
    const candidate = await a.pulls.generateCandidate(partition, pull.pullId, { expectedRevision: 1, resolutions: [] });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    // 应用的表：外键指向 PR（Admin 的「新版本」通知就是这样），插入时对 PR 行取 KEY SHARE
    const table = `public.fk_notes_${partition.appId.replaceAll('-', '_')}`;
    await sql(`CREATE TABLE ${table} (team_id text, app_id text, pull_id text,
      FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls (team_id, app_id, pull_id))`);
    // 会话模拟一次上传：先拿到来源引用的咨询锁（与命令入口同一把），确认拿到之后再让合并开跑
    const session = holdSession();
    const key = ['rx_team', 'ref', teamId, partition.appId, 'tasks/t'].join('/');
    session.send(`BEGIN;\nSELECT pg_advisory_xact_lock(hashtextextended(${literal(key)}, 0));\nSELECT 'locked';`);
    await until(`EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid <> pg_backend_pid())`);
    const m = await device(merger, commandsUrl);
    // 合并锁住团队行与 PR 行，停在锁来源引用上
    const merging = settle(
      m.pulls.merge(partition, pull.pullId, {
        candidateId: candidate.candidateId,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target
      })
    );
    await until(waitingOn('SELECT pg_advisory_xact_lock%'));
    session.send(
      `INSERT INTO ${table} VALUES (${literal(teamId)}, ${literal(partition.appId)}, ${literal(pull.pullId)});\nCOMMIT;`
    );
    const inserted = await session.finish();
    const merged = await merging;
    expect(inserted).toMatchObject({ code: 0 });
    expect(inserted.output).not.toContain('deadlock');
    if (merged.status === 'fulfilled') expect(merged.value).toMatchObject({ candidateId: candidate.candidateId });
    else expect(outcomeOf(merged)).toMatchObject({ code: 'stale' });
    expect(await sql(`SELECT count(*) FROM ${table}`)).toBe('1');
  });
});
