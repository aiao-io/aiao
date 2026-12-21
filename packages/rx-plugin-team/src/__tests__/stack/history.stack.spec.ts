/**
 * 版本历史的读取（Admin ADMIN-US-290 阶段 E2 的平台后续，D-49 第 1 项）的真栈用例：一次性 Supabase 栈上装了本包的参考 SQL，数据经
 * Node 命令入口写下（登记清单、压缩合并规则、主干、一条合并过的分支与一条还没合并的分支），读取经 PostgREST 上的六个只读函数
 * （`TeamCommitClient` 的 `commits`、`history`、`lineage`、`changes`、`changeCounts` 与 `records`）。
 */
import { randomUUID } from 'node:crypto';
import type { TeamCommitError } from '../../commit-protocol.js';
import { TeamCommitClient } from '../../commits.js';
import type { TeamCandidate, TeamMergePolicy, TeamPull } from '../../pull-protocol.js';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { priceSchema, priceUnit, taskCommit } from '../pull-fixtures.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  literal,
  member,
  runId,
  sql,
  team,
  url,
  type Account
} from './stack-env.js';

const base = process.env['TEAM_STACK_COMMANDS_NODE'] ?? '';
const teamId = `h-${runId}`;
const partition = { teamId, appId: 'history' };
const where = `team_id = ${literal(teamId)} AND app_id = 'history'`;
/** 压缩合并、免审批：合并者直接合并。 */
const direct: TeamMergePolicy = { stages: [], keepApprovals: false, mergeMethod: 'squash' };

let admin: Account;
let author: Account;
let reader: Account;
let outsider: Account;

async function post(userId: string, path: string, body: object): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${base}/teams/${teamId}/apps/history${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken(userId)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ operationId: `op-${randomUUID()}`, ...body })
  });
  return { status: response.status, body: (await response.json()) as unknown };
}
const upload = (userId: string, ref: string, commits: Parameters<typeof uploadBody>[2]) =>
  post(userId, '/commits', uploadBody(ref, null, commits, `op-${randomUUID()}`));

const clientFor = (who: Account) =>
  new TeamCommitClient({ supabase: clientOf(who.id), url: base, accessToken: async () => accessToken(who.id) });

async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  return (await work.then(
    () => {
      throw new Error('expected a rejection');
    },
    (caught: unknown) => caught
  )) as TeamCommitError;
}

/** 主干：根 → 压缩合并了分支 a（a-1、a-2）的版本；分支 b 从合并之后的主干头起，两个版本还没合并。 */
let squashed: string;
let candidateId: string;

beforeAll(async () => {
  if (!url || !container || !base) return;
  [admin, author, reader, outsider] = await Promise.all(
    ['h-admin', 'h-author', 'h-reader', 'h-outsider'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit', 'merge']);
  await member(teamId, reader, ['read']);
  expect((await post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
  expect((await post(admin.id, '/workbench/policy', { expectedRevision: 1, policy: direct })).status).toBe(200);
  expect((await upload(author.id, 'main', [rootCommit('root')])).status).toBe(200);
  const a1 = taskCommit('a-1', 'root', author.id, [priceUnit('insert', 'p1', { sku: 'A', amount: 1 })]);
  const a2 = taskCommit('a-2', 'a-1', author.id, [
    priceUnit('insert', 'p2', { sku: 'B', amount: 2 }),
    priceUnit('update', 'p1', { amount: 3 }, { amount: 1 })
  ]);
  expect((await upload(author.id, 'tasks/a', [a1, a2])).status).toBe(200);
  const pull = (await post(author.id, '/pulls', { sourceRef: 'tasks/a', title: 'a' })).body as TeamPull;
  const candidate = (
    await post(author.id, `/pulls/${pull.pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
  ).body as TeamCandidate;
  candidateId = candidate.candidateId;
  const merged = await post(author.id, `/pulls/${pull.pullId}/merge`, {
    candidateId,
    expectedSourceHead: candidate.source,
    expectedTargetHead: candidate.target
  });
  expect(merged.status).toBe(200);
  squashed = await sql(`SELECT head FROM rx_team.refs WHERE ${where} AND ref = 'main'`);
  const b1 = taskCommit('b-1', squashed, author.id, [priceUnit('update', 'p2', { amount: 5 }, { amount: 2 })]);
  const b2 = taskCommit('b-2', 'b-1', author.id, [priceUnit('delete', 'p1', null, { sku: 'A', amount: 3 })]);
  expect((await upload(author.id, 'tasks/b', [b1, b2])).status).toBe(200);
});

describe.skipIf(!url || !container || !base)('版本历史的读取（D-49 第 1 项）', () => {
  it('按标识读元数据：按给的顺序、不存在的不出现；主干上的压缩合并版本带候选；非成员读不到，超过 100 个标识即 invalid', async () => {
    const commits = await clientFor(reader).commits(partition, ['b-2', squashed, 'missing', 'root']);
    expect(commits.map(item => [item.commitId, item.parentIds, item.kind, item.candidateId])).toEqual([
      ['b-2', ['b-1'], 'normal', null],
      [squashed, ['root'], 'normal', candidateId],
      ['root', [], 'baseline', null]
    ]);
    expect(commits[0]).toMatchObject({ authorId: author.id, message: '改价 b-2' });
    expect(commits[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect((await rejection(clientFor(outsider).commits(partition, ['b-2']))).code).toBe('forbidden');
    const many = Array.from({ length: 101 }, (_, index) => `x-${index}`);
    expect((await rejection(clientFor(reader).commits(partition, many))).code).toBe('invalid');
  });

  it('沿第一父链分页读历史：到终点（不含）为止、走满一页时 more；压缩合并进主干的分支版本不在主干的历史里', async () => {
    const client = clientFor(reader);
    const ids = (page: { commits: readonly { commitId: string }[] }) => page.commits.map(item => item.commitId);
    const branch = await client.history(partition, { from: 'b-2', until: squashed });
    expect([ids(branch), branch.more]).toEqual([['b-2', 'b-1'], false]);
    const first = await client.history(partition, { from: 'b-2', limit: 1 });
    expect([ids(first), first.more]).toEqual([['b-2'], true]);
    const all = await client.history(partition, { from: 'b-2' });
    expect([ids(all), all.more]).toEqual([['b-2', 'b-1', squashed, 'root'], false]);
    const exact = await client.history(partition, { from: 'b-2', until: squashed, limit: 2 });
    expect([ids(exact), exact.more]).toEqual([['b-2', 'b-1'], false]);
    expect(await client.history(partition, { from: squashed, until: squashed })).toEqual({ commits: [], more: false });
    expect((await rejection(client.history(partition, { from: 'b-2', limit: 101 }))).code).toBe('invalid');
  });

  it('谱系：分支版本沿第一父链走到主干版本（含它）为止；主干版本自己只有一个；不存在的为空', async () => {
    const client = clientFor(reader);
    expect((await client.lineage(partition, 'b-2')).map(item => item.commitId)).toEqual(['b-2', 'b-1', squashed]);
    expect((await client.lineage(partition, squashed)).map(item => item.commitId)).toEqual([squashed]);
    expect((await client.lineage(partition, 'a-2')).map(item => item.commitId)).toEqual(['a-2', 'a-1', 'root']);
    expect(await client.lineage(partition, 'missing')).toEqual([]);
  });

  it('根提交：可读成员读得到分区的根（没有父提交）；还没有提交的分区读到 null；非成员 forbidden', async () => {
    const client = clientFor(reader);
    expect(await client.root(partition)).toMatchObject({ commitId: 'root', parentIds: [], kind: 'baseline' });
    expect(await client.root({ teamId, appId: 'empty' })).toBeNull();
    expect((await rejection(clientFor(outsider).root(partition))).code).toBe('forbidden');
  });

  it('合并候选的只读投影 rx_team_candidates：可读成员看得到候选的归属列，不是成员的读不到', async () => {
    const readable = await clientOf(reader.id)
      .from('rx_team_candidates')
      .select('candidate_id, pull_id, base, source, target, created_by')
      .eq('team_id', teamId);
    expect(readable.error).toBeNull();
    expect(readable.data).toEqual([
      expect.objectContaining({ candidate_id: candidateId, base: 'root', source: 'a-2', created_by: author.id })
    ]);
    const hidden = await clientOf(outsider.id).from('rx_team_candidates').select('candidate_id').eq('team_id', teamId);
    expect(hidden.data).toEqual([]);
  });

  it('字段级变更按给的提交顺序、提交内按写入顺序，可按实体 ID 筛；改动的记录数同一记录算一条、没有改动的提交不出现', async () => {
    const client = clientFor(reader);
    const changes = await client.changes(partition, { commitIds: ['b-2', 'a-2'] });
    expect(changes.map(unit => [unit.commitId, unit.entityId, unit.operation])).toEqual([
      ['b-2', 'p1', 'delete'],
      ['a-2', 'p2', 'insert'],
      ['a-2', 'p1', 'update']
    ]);
    expect(changes[0]).toMatchObject({ namespace: 'public', entity: 'Price', patch: null, inversePatch: { sku: 'A' } });
    const filtered = await client.changes(partition, { commitIds: ['a-2'], entityIds: ['p1'] });
    expect(filtered.map(unit => unit.entityId)).toEqual(['p1']);
    expect(await client.changeCounts(partition, ['a-2', 'b-1', 'root'])).toEqual(
      new Map([
        ['a-2', 2],
        ['b-1', 1]
      ])
    );
  });

  it('主干此刻的记录：带主干头；按位置分页，或按实体 ID 读；分支上还没合并的改动不在里面', async () => {
    const client = clientFor(reader);
    const all = await client.records(partition);
    expect(all.head).toBe(squashed);
    expect(all.records.map(record => [record.entityId, record.fields])).toEqual([
      ['p1', { sku: 'A', amount: 3 }],
      ['p2', { sku: 'B', amount: 2 }]
    ]);
    expect(all.more).toBe(false);
    const first = await client.records(partition, { limit: 1 });
    expect([first.records.map(record => record.entityId), first.more]).toEqual([['p1'], true]);
    const next = await client.records(partition, { after: first.records[0], limit: 1 });
    expect([next.records.map(record => record.entityId), next.more]).toEqual([['p2'], false]);
    const picked = await client.records(partition, { entityIds: ['p2', 'missing'] });
    expect(picked.records.map(record => record.entityId)).toEqual(['p2']);
    expect((await rejection(clientFor(outsider).records(partition))).code).toBe('forbidden');
  });
});
