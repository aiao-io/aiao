/**
 * US-336 AC#1～#7 的真栈用例（AC#10）：一次性 Supabase 栈上装了本包的参考 SQL，命令入口以 Node 与 Edge Function 两种形态部署
 * （`scripts/stack.mjs`），两个入口跑同一组用例（`describe.each`），各用自己的分区。
 *
 * 设备是真实的 AiaoRx（PGlite 内存库 + 历史 + 工作树 + 团队插件，`prOnly` 声明价目表实体）：任务分支经 `TeamCommitSync` 推送，
 * 数据 PR 经 `TeamPullClient`，主干经 `rx_team_commit_page()`（工作台的主干转给 `rx_team.trunk_page()`，按主干序号分页）下载回设备，
 * 带 `landing` 的拉取导入本机的主干分支并落地压缩合并。服务端写了什么，以迁移所有者在库里读到的为准。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import {
  computeCommitExchangeRecordFingerprint,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import { TeamCommitError, type TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamCommitLandingOptions } from '../../commit-sync.js';
import type { TeamCommitClient } from '../../commits.js';
import { aiaoRxPluginTeam, type AiaoRxPluginTeam } from '../../plugin.js';
import type { TeamMergePolicy, TeamMergeReceipt } from '../../pull-protocol.js';
import type { TeamChangeUnit } from '../../pull-records.js';
import { teamSchemaOf, type TeamPullClient } from '../../pulls.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  literal,
  member,
  runId,
  script,
  sql,
  team,
  url,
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

/** 压缩合并：一个阶段、一人批准。 */
const squash: TeamMergePolicy = {
  stages: [{ name: 'review', minimum: 1, reviewers: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};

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
    dbName: `squash-${runId}-${devices++}`,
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

/** 在当前分支上提交工作树里的改动，交回新提交。 */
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

const prices = async (target: Device) =>
  (
    await firstValueFrom(target.rx.entityManager.getRepository(Price).find({ where: { combinator: 'and', rules: [] } }))
  ).sort((a, b) => (a.sku < b.sku ? -1 : 1));

/** 新建一项价格（不提交）。 */
async function insertPrice(target: Device, sku: string, amount: number): Promise<void> {
  const price = target.rx.entityManager.instantiate(Price);
  price.sku = sku;
  price.amount = amount;
  await target.rx.entityManager.save(price);
}

/** 改一项价格的金额（不提交）。 */
async function setAmount(target: Device, sku: string, amount: number): Promise<void> {
  const price = (await prices(target)).find(item => item.sku === sku);
  if (!price) throw new Error(`no price ${sku}`);
  price.amount = amount;
  await target.rx.entityManager.save(price);
}

/** 主干此刻的头（只读投影）。 */
const trunkOf = async (target: Device, partition: TeamCommitPartition) =>
  (await target.commits.head(partition, 'main'))?.head ?? null;

/** 设备切回本地主干，把服务端主干在 `after` 之后的提交导入（不落地）。 */
async function pullTrunk(target: Device, partition: TeamCommitPartition, after: string | null) {
  await target.rx.versionManager.switchBranch('main');
  return target.team.commitSync(partition).pull({ ref: 'main', afterCommitId: after });
}

/** 本机一条分支的头。 */
async function headOf(target: Device, branchId: string): Promise<string | null> {
  const summary = await target.rx.workingTree.branchSummary('main');
  return summary.branches.find(item => item.branchId === branchId)?.headCommitId ?? null;
}

/** 从本地主干开一条任务分支 `task-<name>`、逐个提交改动、推到 `tasks/<name>`，交回服务端的头。 */
async function task(
  target: Device,
  partition: TeamCommitPartition,
  name: string,
  ...changes: (() => Promise<unknown>)[]
): Promise<string> {
  await target.rx.versionManager.switchBranch('main');
  const since = await trunkOf(target, partition);
  await target.rx.versionManager.createBranch(`task-${name}`);
  await target.rx.versionManager.switchBranch(`task-${name}`);
  for (const [index, change] of changes.entries()) {
    await change();
    await commit(target, `${name} 第 ${index + 1} 步`);
  }
  const pushed = await target.team.commitSync(partition).push({ ref: `tasks/${name}`, expectedHead: null, since });
  expect(pushed.ok).toBe(true);
  return pushed.head as string;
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

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;

/** 从一个提交沿全部父往回走到的提交（含它），按 ID 排序、逗号分隔。 */
const ancestryOf = (partition: TeamCommitPartition, head: string) =>
  sql(`WITH RECURSIVE walk AS (
      SELECT commit_id, parent_ids FROM rx_team.commits WHERE ${where(partition)} AND commit_id = ${literal(head)}
      UNION
      SELECT c.commit_id, c.parent_ids FROM walk w CROSS JOIN LATERAL unnest(w.parent_ids) AS p(id)
      JOIN rx_team.commits c ON c.team_id = ${literal(partition.teamId)} AND c.app_id = ${literal(partition.appId)}
        AND c.commit_id = p.id)
    SELECT string_agg(commit_id, ',' ORDER BY commit_id) FROM walk`);

/**
 * 以某个用户调一次下载函数，交回函数里每条语句的执行计划：auto_explain 以 LOG 级别把嵌套语句的计划送到客户端
 * （`client_min_messages = log`，psql 打在 stderr 上）。
 */
async function plansOf(userId: string, call: string): Promise<string> {
  const child = spawn(
    'docker',
    [
      'exec',
      '-i',
      container,
      'psql',
      '-X',
      '-q',
      '-tA',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'supabase_admin',
      '-d',
      'postgres'
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const closed = new Promise<number | null>(resolve => child.once('close', resolve));
  child.stdin.end(`LOAD 'auto_explain';
SET auto_explain.log_min_duration = 0;
SET auto_explain.log_nested_statements = on;
SET client_min_messages = log;
SET request.jwt.claims = ${literal(JSON.stringify({ sub: userId, role: 'authenticated' }))};
SET ROLE authenticated;
SELECT (${call}) IS NOT NULL;
`);
  expect(await closed).toBe(0);
  return stderr;
}

const teamId = `q-${runId}`;
let admin: Account;
let author: Account;
let reviewer: Account;
let merger: Account;
let reader: Account;

beforeAll(async () => {
  [admin, author, reviewer, merger, reader] = await Promise.all(
    ['q-admin', 'q-author', 'q-reviewer', 'q-merger', 'q-reader'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, reader, ['read']);
});
// 每个用例只用自己开的设备，用例结束就关：攒到文件末尾一起关时，PGlite 内存库会让测试进程占到 14 GB
afterEach(async () => {
  for (const rx of opened.splice(0)) await rx.disconnectAll();
});

describe.skipIf(!url || !container).each(entries)('US-336 压缩合并（命令入口：%s）', (entry, commandsUrl) => {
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

  /** 一个 PR：作者建、生成候选，审核者批准。 */
  async function approved(partition: TeamCommitPartition, by: Device, name: string) {
    const pull = await by.pulls.create(partition, { sourceRef: `tasks/${name}`, title: `任务 ${name}` });
    const candidate = await by.pulls.generateCandidate(partition, pull.pullId, {
      expectedRevision: pull.revision,
      resolutions: []
    });
    const r = await device(reviewer, commandsUrl);
    await r.pulls.review(partition, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    return { pull, candidate };
  }

  /** 合并者按当前候选合并。 */
  async function merge(partition: TeamCommitPartition, pullId: string): Promise<TeamMergeReceipt> {
    const m = await device(merger, commandsUrl);
    const { candidate } = await m.pulls.read(partition, pullId);
    if (!candidate) throw new Error('no candidate');
    return m.pulls.merge(partition, pullId, {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
  }

  /** 作者的任务分支在起点之后有 3 个提交（新增 A、改 A 的金额、新增 B），PR 已批准、候选无冲突。 */
  async function threeCommits(name: string) {
    const opened = await workbench(name, squash);
    const { partition, a } = opened;
    const source = await task(
      a,
      partition,
      'x',
      () => insertPrice(a, 'A', 1),
      () => setAmount(a, 'A', 2),
      () => insertPrice(a, 'B', 5)
    );
    const { pull, candidate } = await approved(partition, a, 'x');
    return { ...opened, source, pull, candidate };
  }

  it('AC#1、#2 主干多一个单父版本（父是合并前的主干头、作者是合并人、单元是候选结果、带候选引用）；空设备只拉到主干上的提交', async () => {
    const { partition, root, source, pull, candidate } = await threeCommits('ac1');
    const branch = (
      await sql(`SELECT string_agg(commit_id, ',' ORDER BY seq) FROM rx_team.commits
      WHERE ${where(partition)} AND cardinality(parent_ids) = 1`)
    ).split(',');
    expect(branch).toHaveLength(3);
    const receipt = await merge(partition, pull.pullId);
    const m = receipt.mergeCommitId;
    expect(receipt.squash).toEqual({
      commitId: m,
      pullId: pull.pullId,
      candidateId: candidate.candidateId,
      sourceRef: 'tasks/x',
      sourceHead: source
    });
    expect(
      await sql(`SELECT kind || '/' || author_id || '/' || array_to_string(parent_ids, ',') FROM rx_team.commits
        WHERE ${where(partition)} AND commit_id = ${literal(m)}`)
    ).toBe(`normal/${merger.id}/${root}`);
    expect(
      await sql(`SELECT string_agg(operation || ':' || (patch ->> 'sku') || ':' || (patch ->> 'amount'), ',' ORDER BY sequence)
        FROM rx_team.commit_changes WHERE ${where(partition)} AND commit_id = ${literal(m)}`)
    ).toBe('insert:A:2,insert:B:5');
    expect(await sql(`SELECT head FROM rx_team.refs WHERE ${where(partition)} AND ref = 'main'`)).toBe(m);
    expect(await ancestryOf(partition, m)).toBe([m, root].sort().join(','));
    expect(
      await sql(`SELECT string_agg(concat_ws('/', commit_id, mainline_seq, merge_seq, squashed, candidate_id), ',' ORDER BY commit_id)
        FROM rx_team.trunk_commits WHERE ${where(partition)}`)
    ).toBe([`${m}/1/f/${candidate.candidateId}`, ...branch.map(id => `${id}/1/t`)].sort().join(','));
    expect(
      await sql(`SELECT concat_ws('/', candidate_id, commit_id, details ->> 'source', details ->> 'mergeMethod')
        FROM rx_team.audit WHERE ${where(partition)} AND kind = 'merge'`)
    ).toBe(`${candidate.candidateId}/${m}/${source}/squash`);
    // AC#2：另一台空设备经 TeamCommitSync 拉主干
    const c = await device(reader, commandsUrl);
    const page = await c.commits.download(partition, { ref: 'main', afterCommitId: null });
    expect(page.commits.map(commit => commit.commitId)).toEqual([root, m]);
    expect(page.squashes).toEqual([receipt.squash]);
    expect(await pullTrunk(c, partition, null)).toEqual({ ok: true, head: m, imported: 2 });
    expect(await headOf(c, 'main')).toBe(m);
    const local = (await prices(c)).map(price => ({
      id: price.id,
      sku: price.sku,
      amount: price.amount,
      currency: price.currency
    }));
    const shared = JSON.parse(
      await sql(`SELECT json_agg(json_build_object('id', entity_id, 'sku', fields ->> 'sku',
          'amount', (fields ->> 'amount')::numeric, 'currency', fields ->> 'currency') ORDER BY fields ->> 'sku')
        FROM rx_team.records WHERE ${where(partition)}`)
    ) as unknown[];
    expect(local).toEqual(shared);
    expect(local.map(price => [price.sku, price.amount])).toEqual([
      ['A', 2],
      ['B', 5]
    ]);
  });

  it('AC#3、#4 作者干净的设备回到主干并快进，另一台有未推送修改的设备留在分支上；来源分支是终态', async () => {
    const { partition, a, root, source, pull } = await threeCommits('ac3');
    // 作者的另一台设备：从主干开同名分支、拉到这条任务分支，再改一处不提交
    const b = await device(author, commandsUrl);
    await pullTrunk(b, partition, null);
    await b.rx.versionManager.createBranch('task-x');
    await b.rx.versionManager.switchBranch('task-x');
    expect(await b.team.commitSync(partition).pull({ ref: 'tasks/x', afterCommitId: root })).toMatchObject({
      ok: true,
      head: source
    });
    await setAmount(b, 'A', 9);
    const receipt = await merge(partition, pull.pullId);
    const landing: TeamCommitLandingOptions = {
      trunkBranch: 'main',
      branches: [{ branchId: 'task-x', ref: 'tasks/x', remoteHead: source }]
    };
    const merged = {
      branchId: 'task-x',
      ref: 'tasks/x',
      pullId: pull.pullId,
      candidateId: receipt.candidateId,
      commitId: receipt.mergeCommitId,
      sourceHead: source
    };
    const clean = await a.team.commitSync(partition).pull({ ref: 'main', afterCommitId: root, landing });
    expect(clean).toEqual({
      ok: true,
      head: receipt.mergeCommitId,
      imported: 1,
      landing: { branchId: 'main', merged: [{ ...merged, unpushed: false, returned: true }] }
    });
    expect((await a.rx.workingTree.status()).branchId).toBe('main');
    expect(await headOf(a, 'main')).toBe(receipt.mergeCommitId);
    expect((await prices(a)).map(price => [price.sku, price.amount])).toEqual([
      ['A', 2],
      ['B', 5]
    ]);
    const dirty = await b.team.commitSync(partition).pull({ ref: 'main', afterCommitId: root, landing });
    expect(dirty).toEqual({
      ok: true,
      head: receipt.mergeCommitId,
      imported: 1,
      landing: { branchId: 'task-x', merged: [{ ...merged, unpushed: true, returned: false }] }
    });
    expect(await b.rx.workingTree.status()).toMatchObject({ branchId: 'task-x', clean: false });
    expect((await prices(b)).find(price => price.sku === 'A')?.amount).toBe(9);
    expect(await headOf(b, 'main')).toBe(receipt.mergeCommitId);
    // AC#4：再上传与以它为来源建 PR 都被拒，写明由哪个 PR 合并；主干与引用不变
    await commit(b, '合并之后接着改');
    const before =
      await sql(`SELECT string_agg(ref || '=' || head || '/' || coalesce(squashed_by, '-'), ',' ORDER BY ref)
      FROM rx_team.refs WHERE ${where(partition)}`);
    expect(before).toBe(`main=${receipt.mergeCommitId}/-,tasks/x=${source}/${pull.pullId}`);
    const upload = await rejection(b.team.commitSync(partition).push({ ref: 'tasks/x', expectedHead: source }));
    expect(upload).toMatchObject({
      code: 'state',
      details: { problem: 'source_merged', ref: 'tasks/x', pullId: pull.pullId }
    });
    const create = await rejection(b.pulls.create(partition, { sourceRef: 'tasks/x', title: '再来一次' }));
    expect(create).toMatchObject({
      code: 'state',
      details: { problem: 'source_merged', ref: 'tasks/x', pullId: pull.pullId }
    });
    expect(
      await sql(`SELECT string_agg(ref || '=' || head || '/' || coalesce(squashed_by, '-'), ',' ORDER BY ref)
        FROM rx_team.refs WHERE ${where(partition)}`)
    ).toBe(before);
  });

  it('AC#5 两个 PR 先后压缩合并：第二个的候选过期，重算后合并；主干依次多出两个单父版本，第一个带来的数据没有被覆盖', async () => {
    const { partition, a, root } = await workbench('ac5', squash);
    await task(a, partition, 'one', () => insertPrice(a, 'A', 1));
    await task(a, partition, 'two', () => insertPrice(a, 'B', 2));
    const first = await approved(partition, a, 'one');
    const second = await approved(partition, a, 'two');
    const one = await merge(partition, first.pull.pullId);
    const view = await a.pulls.read(partition, second.pull.pullId);
    expect(view).toMatchObject({ current: false, blockers: ['stale'] });
    const stale = await rejection(
      (await device(merger, commandsUrl)).pulls.merge(partition, second.pull.pullId, {
        candidateId: second.candidate.candidateId,
        expectedSourceHead: second.candidate.source,
        expectedTargetHead: second.candidate.target
      })
    );
    expect(stale.code).toBe('stale');
    const fresh = await a.pulls.generateCandidate(partition, second.pull.pullId, {
      expectedRevision: view.pull.revision,
      resolutions: []
    });
    await (
      await device(reviewer, commandsUrl)
    ).pulls.review(partition, second.pull.pullId, {
      verdict: 'approve',
      candidateId: fresh.candidateId,
      expectedRevision: 1
    });
    const two = await merge(partition, second.pull.pullId);
    const shape = (id: string) =>
      sql(`SELECT kind || '/' || array_to_string(parent_ids, ',') FROM rx_team.commits
        WHERE ${where(partition)} AND commit_id = ${literal(id)}`);
    expect(await shape(one.mergeCommitId)).toBe(`normal/${root}`);
    expect(await shape(two.mergeCommitId)).toBe(`normal/${one.mergeCommitId}`);
    expect(await ancestryOf(partition, two.mergeCommitId)).toBe(
      [two.mergeCommitId, one.mergeCommitId, root].sort().join(',')
    );
    expect(
      await sql(`SELECT string_agg(fields ->> 'sku', ',' ORDER BY fields ->> 'sku') FROM rx_team.records
      WHERE ${where(partition)}`)
    ).toBe('A,B');
    const c = await device(reader, commandsUrl);
    expect(await pullTrunk(c, partition, null)).toEqual({ ok: true, head: two.mergeCommitId, imported: 3 });
    expect((await prices(c)).map(price => price.sku)).toEqual(['A', 'B']);
  });

  it(
    'AC#6 主干上有 1000 个压缩合并版本、设备停在第 990 个：按主干序号取到剩下的 10 个，父先于子，执行计划没有递归展开祖先',
    { timeout: 600_000 },
    async () => {
      const { partition, a } = await workbench('ac6', squash);
      await task(a, partition, 'seed', () => insertPrice(a, 'S0', 1));
      const seeded = await approved(partition, a, 'seed');
      const first = await merge(partition, seeded.pull.pullId);
      const template = JSON.parse(
        await sql(`SELECT patch FROM rx_team.commit_changes WHERE ${where(partition)}
          AND commit_id = ${literal(first.mergeCommitId)}`)
      ) as Record<string, unknown>;
      // 第 2～1000 个版本按合并命令写下的形状直接写进库（提交、变更、PR、候选、主干序号与候选引用），每个新增一项价格
      const synthetic = (from: number, to: number, parent: string): CommitExchangeRecord[] => {
        const commits: CommitExchangeRecord[] = [];
        for (let index = from; index <= to; index++) {
          const id = randomUUID();
          const unit: TeamChangeUnit = {
            unitId: randomUUID(),
            transactionId: null,
            namespace: 'public',
            entity: 'Price',
            entityId: id,
            operation: 'insert',
            patch: { ...template, id, sku: `S${index}` },
            inversePatch: null,
            origin: 'local'
          };
          const draft = {
            commitId: `bulk-${partition.appId}-${index}`,
            parentIds: [commits.at(-1)?.commitId ?? parent],
            kind: 'normal' as const,
            message: `合并数据 PR：批量 ${index}`,
            authorId: merger.id,
            createdAt: new Date('2026-12-19T00:00:00.000Z'),
            units: [unit]
          };
          commits.push({ ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) });
        }
        return commits;
      };
      const seed = async (commits: readonly CommitExchangeRecord[], fromSeq: number) => {
        const rows = commits.map((record, index) => ({
          commit_id: record.commitId,
          parent_ids: record.parentIds,
          message: record.message,
          created_at: record.createdAt.toISOString(),
          fingerprint: record.contentFingerprint,
          unit: record.units[0],
          seq: fromSeq + index,
          pull_id: randomUUID(),
          candidate_id: randomUUID()
        }));
        const team$ = literal(partition.teamId);
        const app$ = literal(partition.appId);
        await script(`BEGIN;
CREATE TEMP TABLE bulk ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($json$${JSON.stringify(rows)}$json$::jsonb)
  AS x(commit_id text, parent_ids text[], message text, created_at timestamptz, fingerprint text, unit jsonb, seq bigint,
    pull_id text, candidate_id text);
INSERT INTO rx_team.commits (team_id, app_id, commit_id, parent_ids, kind, message, author_id, created_at,
    content_fingerprint, uploaded_by)
  SELECT ${team$}, ${app$}, commit_id, parent_ids, 'normal', message, ${literal(merger.id)}, created_at, fingerprint,
    ${literal(merger.id)} FROM bulk ORDER BY seq;
INSERT INTO rx_team.commit_changes (team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace, entity,
    entity_id, operation, patch, inverse_patch, origin)
  SELECT ${team$}, ${app$}, commit_id, 0, unit ->> 'unitId', NULL, 'public', 'Price', unit ->> 'entityId', 'insert',
    unit -> 'patch', NULL, 'local' FROM bulk;
INSERT INTO rx_team.pulls (team_id, app_id, pull_id, source_ref, title, author_id, state, revision, candidate_id,
    merge_commit_id, merged_by, created_at, updated_at)
  SELECT ${team$}, ${app$}, pull_id, 'tasks/bulk-' || seq, '批量 ' || seq, ${literal(author.id)}, 'merged', 3,
    candidate_id, commit_id, ${literal(merger.id)}, now(), now() FROM bulk;
INSERT INTO rx_team.candidates (team_id, app_id, candidate_id, pull_id, base, source, target, resolutions, conflicts,
    summary, digest, findings, schema_version, policy_revision, approval_base, source_authors, created_by, created_at)
  SELECT ${team$}, ${app$}, candidate_id, pull_id, parent_ids[1], 'bulk-source-' || seq, parent_ids[1], '[]', '[]',
    '{"inserted":1,"updated":0,"deleted":0}', repeat('0', 64), '[]', 1, 2, candidate_id, ARRAY[${literal(author.id)}],
    ${literal(author.id)}, now() FROM bulk;
INSERT INTO rx_team.trunk_commits (team_id, app_id, commit_id, mainline_seq, candidate_id)
  SELECT ${team$}, ${app$}, commit_id, seq, candidate_id FROM bulk;
UPDATE rx_team.refs SET head = (SELECT commit_id FROM bulk ORDER BY seq DESC LIMIT 1), revision = revision + 1
  WHERE team_id = ${team$} AND app_id = ${app$} AND ref = 'main';
COMMIT;
`);
      };
      const upTo990 = synthetic(2, 990, first.mergeCommitId);
      await seed(upTo990, 2);
      const d = await device(reader, commandsUrl);
      const c990 = upTo990[upTo990.length - 1].commitId;
      expect(await pullTrunk(d, partition, null)).toEqual({ ok: true, head: c990, imported: 991 });
      const last10 = synthetic(991, 1000, c990);
      await seed(last10, 991);
      const page = await d.commits.download(partition, { ref: 'main', afterCommitId: c990 });
      expect(page).toMatchObject({ head: last10[9].commitId, more: false, remaining: 10 });
      expect(page.commits.map(record => record.commitId)).toEqual(last10.map(record => record.commitId));
      expect(page.commits.map(record => record.parentIds[0])).toEqual([
        c990,
        ...last10.slice(0, 9).map(r => r.commitId)
      ]);
      expect(page.squashes?.map(item => item.commitId)).toEqual(last10.map(record => record.commitId));
      expect(await d.team.commitSync(partition).pull({ ref: 'main', afterCommitId: c990 })).toEqual({
        ok: true,
        head: last10[9].commitId,
        imported: 10
      });
      const count = d.rx.entityManager.getRepository(Price).count({ where: { combinator: 'and', rules: [] } });
      expect(await firstValueFrom(count)).toBe(1000);
      const plans = await plansOf(
        reader.id,
        `public.rx_team_commit_page(${literal(partition.teamId)}, ${literal(partition.appId)}, 'main', ${literal(c990)}, 100)`
      );
      expect(plans).toContain('trunk_commits');
      expect(plans).not.toMatch(/Recursive Union|WorkTable Scan/);
    }
  );

  it('AC#7 先双父合并一次、再改为压缩合并又合并一次：两种形状都能下载导入，旧的双父提交原样不变，两个 PR 都能追溯', async () => {
    const { partition, desk, a, root } = await workbench('ac7');
    const one = await task(a, partition, 'one', () => insertPrice(a, 'A', 1));
    const first = await approved(partition, a, 'one');
    const m1 = await merge(partition, first.pull.pullId);
    const legacy = `SELECT concat_ws('/', kind, array_to_string(parent_ids, ','), content_fingerprint, author_id)
      FROM rx_team.commits WHERE ${where(partition)} AND commit_id = ${literal(m1.mergeCommitId)}`;
    const before = await sql(legacy);
    expect(before.startsWith(`merge/${root},${one}/`)).toBe(true);
    await desk.pulls.setPolicy(partition, { expectedRevision: 1, policy: squash });
    // 作者在另一台设备上从新的主干接着做
    const a2 = await device(author, commandsUrl);
    await pullTrunk(a2, partition, null);
    const two = await task(a2, partition, 'two', () => insertPrice(a2, 'B', 2));
    const second = await approved(partition, a2, 'two');
    const m2 = await merge(partition, second.pull.pullId);
    expect(m1.squash).toBeUndefined();
    expect(m2.squash).toMatchObject({ sourceRef: 'tasks/two', sourceHead: two });
    expect(await sql(legacy)).toBe(before);
    const c = await device(reader, commandsUrl);
    const page = await c.commits.download(partition, { ref: 'main', afterCommitId: null });
    expect(page.commits.map(record => record.commitId)).toEqual([root, one, m1.mergeCommitId, m2.mergeCommitId]);
    expect(page.squashes?.map(item => item.commitId)).toEqual([m2.mergeCommitId]);
    expect(await pullTrunk(c, partition, null)).toEqual({ ok: true, head: m2.mergeCommitId, imported: 4 });
    expect((await prices(c)).map(price => [price.sku, price.amount])).toEqual([
      ['A', 1],
      ['B', 2]
    ]);
    for (const [landed, source] of [
      [first, one],
      [second, two]
    ] as const) {
      const view = await c.pulls.read(partition, landed.pull.pullId);
      expect(view.pull).toMatchObject({ state: 'merged', authorId: author.id });
      expect(view.candidate).toMatchObject({ source, sourceAuthors: [author.id] });
    }
    expect(
      await sql(`SELECT string_agg(concat_ws('/', details ->> 'source', details ->> 'authorId', coalesce(details ->> 'mergeMethod', 'merge')),
          ',' ORDER BY seq) FROM rx_team.audit WHERE ${where(partition)} AND kind = 'merge'`)
    ).toBe(`${one}/${author.id}/merge,${two}/${author.id}/squash`);
  });
});
