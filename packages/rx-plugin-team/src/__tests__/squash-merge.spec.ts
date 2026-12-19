/**
 * US-336：团队工作台可选压缩合并。经内存存储走解析与领域引擎（与命令入口同一组函数），逐条对 AC#1、#4、#5、#7 的服务端部分与
 * AC#8 的默认形状；主干下载（按主干序号分页、页里的候选引用）与设备落地在真栈 `stack/squash.stack.spec.ts`，客户端落地的单测在
 * `commit-sync-landing.spec.ts`，三端绑定的 AC#9 在各绑定包的 `use-team-commit-sync.spec.ts`。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError } from '../commit-protocol.js';
import { teamMergeMethodOf, type TeamMergePolicy } from '../pull-protocol.js';
import { readTeamWorkbench } from '../server/pull-engine.js';
import { parseTeamMergePolicy, parseTeamPolicyCommand } from '../server/pull-parse.js';
import { memoryTeamServer } from '../testing/index.js';
import { uploadBody } from './commit-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  PriceDesk,
  priceSchema,
  priceUnit,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

/** 一个阶段、一人批准、压缩合并。 */
const squash: TeamMergePolicy = {
  stages: [{ name: 'review', minimum: 1, reviewers: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 同步解析的拒绝。 */
function parseRejection(value: unknown): TeamCommitError {
  try {
    parseTeamMergePolicy(value);
  } catch (error) {
    expect(error).toBeInstanceOf(TeamCommitError);
    return error as TeamCommitError;
  }
  throw new Error('应当被拒绝');
}

/** 从 `head` 沿全部父往回走，交出走到的提交（含 `head`）。 */
function ancestry(desk: PriceDesk, head: string): string[] {
  const seen: string[] = [];
  const queue = [head];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.includes(next)) continue;
    seen.push(next);
    const record: CommitExchangeRecord | undefined = desk.database.commit(desk.partition, next)?.record;
    queue.push(...(record?.parentIds ?? []));
  }
  return seen;
}

/** 作者的任务分支在起点之后有 3 个提交：新增 p1、改 p1 的金额、新增 p2；PR 已批准，候选无冲突。 */
async function approved(desk: PriceDesk, name = 't') {
  await desk.task(
    author,
    name,
    [priceUnit('insert', `${name}-p1`, { id: `${name}-p1`, sku: `${name}-A`, amount: 1, currency: 'CNY' })],
    [priceUnit('update', `${name}-p1`, { amount: 2 }, { amount: 1 })],
    [priceUnit('insert', `${name}-p2`, { id: `${name}-p2`, sku: `${name}-B`, amount: 5, currency: 'USD' })]
  );
  const pull = await desk.create(author, `tasks/${name}`, { title: `任务 ${name}` });
  const candidate = await desk.candidate(author, pull.pullId);
  await desk.approve(reviewer, pull.pullId);
  return { pull, candidate };
}

describe('合并形状的配置：放在合并规则里，改它要 manage、规则版本加一并写审计', () => {
  it('解析：mergeMethod 只收 merge 与 squash；不带时原样不带（旧请求的指纹不变）', () => {
    expect(parseTeamMergePolicy(squash)).toEqual(squash);
    expect(parseTeamMergePolicy({ ...squash, mergeMethod: 'merge' })).toMatchObject({ mergeMethod: 'merge' });
    const legacy = parseTeamMergePolicy({ stages: [], keepApprovals: false });
    expect(Object.keys(legacy)).toEqual(['stages', 'keepApprovals']);
    expect(parseRejection({ ...squash, mergeMethod: 'rebase' })).toMatchObject({
      code: 'invalid',
      details: { problem: 'invalid_request', field: 'policy.mergeMethod' }
    });
    expect(parseRejection({ ...squash, mergeMethod: null }).details['field']).toBe('policy.mergeMethod');
    expect(teamMergeMethodOf(squash)).toBe('squash');
    expect(teamMergeMethodOf(legacy)).toBe('merge');
  });

  it('只有 manage 能改；改了规则版本加一、写审计、读工作台带着它，进行中的候选随之过期', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 'x', [priceUnit('insert', 'x1', { id: 'x1', sku: 'X', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/x');
    await desk.candidate(author, pull.pullId);
    expect((await rejection(desk.policy(merger, squash))).code).toBe('forbidden');
    expect(await desk.policy(admin, squash)).toMatchObject({ policyRevision: 2, policy: { mergeMethod: 'squash' } });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'policy',
      details: { to: { mergeMethod: 'squash' }, policyRevision: 2 }
    });
    expect((await readTeamWorkbench(desk.as(author)))?.policy.mergeMethod).toBe('squash');
    expect(await desk.view(merger, pull.pullId)).toMatchObject({
      current: false,
      blockers: ['stale', 'approvals_missing']
    });
  });

  it('应用的默认合并规则可以带压缩合并：第一次登记的工作台就是压缩合并；不合规的形状在建处理函数时就拒绝', async () => {
    const server = memoryTeamServer({ defaultPolicy: squash });
    server.database.member('acme', admin, ['read', 'manage']);
    const response = await server.fetch(`${server.url}/teams/acme/apps/prices/workbench/schema`, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.tokenOf(admin)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ operationId: 'op-schema', schema: priceSchema })
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ policy: { mergeMethod: 'squash' }, policyRevision: 1 });
    const wrong = { ...squash, mergeMethod: 'fast-forward' } as unknown as TeamMergePolicy;
    expect(() => memoryTeamServer({ defaultPolicy: wrong })).toThrow(
      expect.objectContaining({ code: 'invalid', details: { problem: 'invalid_request', field: 'policy.mergeMethod' } })
    );
  });
});

describe('AC#1 压缩合并：主干多一个单父版本，分支上的提交不进主干的祖先链', () => {
  it('父是合并前的主干头、作者是合并人、单元是候选结果相对主干头的增量、带候选引用；审计记下来源头与候选', async () => {
    const desk = await new PriceDesk().open(squash);
    const before = desk.trunk();
    const { pull, candidate } = await approved(desk);
    const receipt = await desk.merge(merger, pull.pullId);
    const squashed = {
      commitId: receipt.mergeCommitId,
      pullId: pull.pullId,
      candidateId: candidate.candidateId,
      sourceRef: 'tasks/t',
      sourceHead: 't-3'
    };
    expect(receipt).toEqual({
      pullId: pull.pullId,
      candidateId: candidate.candidateId,
      mergeCommitId: receipt.mergeCommitId,
      trunk: 'main',
      revision: 2,
      squash: squashed
    });
    expect(desk.trunk()).toBe(receipt.mergeCommitId);
    const merge = desk.database.commit(desk.partition, receipt.mergeCommitId).record;
    expect(merge).toMatchObject({
      kind: 'normal',
      parentIds: [before],
      authorId: merger,
      message: '合并数据 PR：任务 t'
    });
    expect(merge.units.map(unit => [unit.operation, unit.entityId, unit.patch])).toEqual([
      ['insert', 't-p1', { id: 't-p1', sku: 't-A', amount: 2, currency: 'CNY' }],
      ['insert', 't-p2', { id: 't-p2', sku: 't-B', amount: 5, currency: 'USD' }]
    ]);
    expect(ancestry(desk, desk.trunk())).toEqual([receipt.mergeCommitId, before]);
    expect(desk.database.state.trunk[`acme|prices|${receipt.mergeCommitId}`]).toEqual({
      mainlineSeq: 1,
      candidateId: candidate.candidateId
    });
    expect(['t-1', 't-2', 't-3'].map(id => desk.database.state.trunk[`acme|prices|${id}`])).toEqual(
      Array(3).fill({ mainlineSeq: null, mergeSeq: 1, squashed: true })
    );
    expect(desk.database.records(desk.partition).map(record => record.fields)).toEqual([
      { id: 't-p1', sku: 't-A', amount: 2, currency: 'CNY' },
      { id: 't-p2', sku: 't-B', amount: 5, currency: 'USD' }
    ]);
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'merge',
      pullId: pull.pullId,
      candidateId: candidate.candidateId,
      commitId: receipt.mergeCommitId,
      actorId: merger,
      details: { source: 't-3', base: before, mergeMethod: 'squash', sourceAuthors: [author], authorId: author }
    });
  });

  it('来源分支的作者照旧回避：他不能批准；合并人以外的批准、候选绑定与原子性不变', async () => {
    const desk = await new PriceDesk().open(squash);
    await desk.task(merger, 'm', [priceUnit('insert', 'm1', { id: 'm1', sku: 'M', amount: 1 })]);
    const pull = await desk.create(merger, 'tasks/m');
    await desk.candidate(merger, pull.pullId);
    expect((await rejection(desk.approve(merger, pull.pullId))).details['problem']).toBe('self_review');
    await desk.approve(reviewer, pull.pullId);
    const before = structuredClone(desk.database.state);
    desk.database.failOn('recordMerge');
    await expect(desk.merge(merger, pull.pullId)).rejects.toThrow('injected failure in recordMerge');
    expect(desk.database.state).toEqual(before);
    expect(await desk.merge(merger, pull.pullId)).toHaveProperty('squash.sourceRef', 'tasks/m');
  });

  it('候选相对主干没有改动（分支上新增又删掉）：压缩合并没有可写的内容，以 empty 拒绝（US-339）且什么都不写', async () => {
    const desk = await new PriceDesk().open(squash);
    await desk.task(
      author,
      'noop',
      [priceUnit('insert', 'n1', { id: 'n1', sku: 'N', amount: 1 })],
      [priceUnit('delete', 'n1', null, { id: 'n1', sku: 'N', amount: 1 })]
    );
    const pull = await desk.create(author, 'tasks/noop');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const before = structuredClone(desk.database.state);
    const error = await rejection(desk.merge(merger, pull.pullId));
    expect(error).toMatchObject({ code: 'empty', details: { problem: 'empty_result' } });
    expect(desk.database.state).toEqual(before);
  });
});

describe('AC#4 来源分支终态：再上传、以它为来源建 PR 都被拒，错误写明由哪个 PR 合并', () => {
  it('上传与建 PR 被拒（state、source_merged、pullId），主干与引用不变', async () => {
    const desk = await new PriceDesk().open(squash);
    const { pull } = await approved(desk);
    await desk.merge(merger, pull.pullId);
    const before = structuredClone(desk.database.state);
    const more = taskCommit('t-4', 't-3', author, [priceUnit('update', 't-p1', { amount: 9 }, { amount: 2 })]);
    const upload = await rejection(desk.upload(author, 'tasks/t', 't-3', [more]));
    expect(upload).toMatchObject({
      code: 'state',
      details: { problem: 'source_merged', ref: 'tasks/t', pullId: pull.pullId }
    });
    const create = await rejection(desk.create(author, 'tasks/t'));
    expect(create).toMatchObject({
      code: 'state',
      details: { problem: 'source_merged', ref: 'tasks/t', pullId: pull.pullId }
    });
    expect(desk.database.state).toEqual(before);
    expect(desk.database.ref(desk.partition, 'tasks/t')?.head).toBe('t-3');
  });

  it('同一操作 ID 重发合并之前的那次上传：原样返回原回执（重放先于终态的检查）', async () => {
    const desk = await new PriceDesk().open(squash);
    const commit = taskCommit('r-1', desk.trunk(), author, [
      priceUnit('insert', 'r1', { id: 'r1', sku: 'R', amount: 1 })
    ]);
    const body = uploadBody('tasks/r', null, [commit], 'op-replay');
    const first = await desk.uploadBody(author, body);
    const pull = await desk.create(author, 'tasks/r');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    await desk.merge(merger, pull.pullId);
    expect(await desk.uploadBody(author, body)).toEqual(first);
  });

  it('从压缩合并过的提交另开引用：上传照收，生成候选时找不到可信的共同起点（already_merged）', async () => {
    const desk = await new PriceDesk().open(squash);
    const { pull } = await approved(desk);
    await desk.merge(merger, pull.pullId);
    const fork = taskCommit('f-1', 't-2', author, [priceUnit('update', 't-p1', { amount: 7 }, { amount: 2 })]);
    expect(await desk.upload(author, 'tasks/fork', null, [fork])).toMatchObject({ head: 'f-1' });
    const forked = await desk.create(author, 'tasks/fork');
    const error = await rejection(desk.candidate(author, forked.pullId));
    expect(error).toMatchObject({ code: 'ancestry', details: { problem: 'already_merged' } });
  });
});

describe('AC#5 两个 PR 先后压缩合并', () => {
  it('第一个合并后第二个的候选过期；重算后合并，主干依次多出两个单父版本，第二个的父是第一个，第一个的数据没有被覆盖', async () => {
    const desk = await new PriceDesk().open(squash);
    const root = desk.trunk();
    const first = await approved(desk, 'a');
    const second = await approved(desk, 'b');
    const one = await desk.merge(merger, first.pull.pullId);
    expect((await desk.view(merger, second.pull.pullId)).blockers).toEqual(['stale']);
    expect((await rejection(desk.merge(merger, second.pull.pullId))).code).toBe('stale');
    await desk.candidate(author, second.pull.pullId);
    await desk.approve(reviewer, second.pull.pullId);
    const two = await desk.merge(merger, second.pull.pullId);
    const commit = (id: string) => desk.database.commit(desk.partition, id).record;
    expect(commit(one.mergeCommitId)).toMatchObject({ kind: 'normal', parentIds: [root] });
    expect(commit(two.mergeCommitId)).toMatchObject({ kind: 'normal', parentIds: [one.mergeCommitId] });
    expect(ancestry(desk, desk.trunk())).toEqual([two.mergeCommitId, one.mergeCommitId, root]);
    expect(desk.database.records(desk.partition).map(record => record.entityId)).toEqual([
      'a-p1',
      'a-p2',
      'b-p1',
      'b-p2'
    ]);
    expect(two.squash).toMatchObject({ sourceRef: 'tasks/b', sourceHead: 'b-3' });
  });
});

describe('AC#7 先双父合并一次，再改为压缩合并又合并一次', () => {
  it('两种形状混存：旧的双父提交原样不变，两个 PR 都能经候选与审计追溯到各自的来源头与作者', async () => {
    const desk = await new PriceDesk().open();
    const root = desk.trunk();
    const first = await approved(desk, 'a');
    const one = await desk.merge(merger, first.pull.pullId);
    expect(one).not.toHaveProperty('squash');
    const legacy = structuredClone(desk.database.commit(desk.partition, one.mergeCommitId).record);
    expect(legacy).toMatchObject({ kind: 'merge', parentIds: [root, 'a-3'] });
    await desk.policy(admin, squash);
    const second = await approved(desk, 'b');
    const two = await desk.merge(merger, second.pull.pullId);
    expect(desk.database.commit(desk.partition, one.mergeCommitId).record).toEqual(legacy);
    expect(desk.database.commit(desk.partition, two.mergeCommitId).record.parentIds).toEqual([one.mergeCommitId]);
    expect(desk.database.state.trunk[`acme|prices|a-1`]).toEqual({ mainlineSeq: null, mergeSeq: 1 });
    expect(desk.database.state.trunk[`acme|prices|b-1`]).toEqual({ mainlineSeq: null, mergeSeq: 2, squashed: true });
    for (const [landed, source] of [
      [first, 'a-3'],
      [second, 'b-3']
    ] as const) {
      const view = await desk.view(finance, landed.pull.pullId);
      expect(view.pull).toMatchObject({ state: 'merged', authorId: author, candidateId: landed.candidate.candidateId });
      expect(view.candidate).toMatchObject({ source, sourceAuthors: [author] });
    }
    const merges = desk.database.audit(desk.partition).filter(entry => entry.kind === 'merge');
    expect(
      merges.map(entry => [entry.details['source'], entry.details['authorId'], entry.details['mergeMethod']])
    ).toEqual([
      ['a-3', author, undefined],
      ['b-3', author, 'squash']
    ]);
  });
});

describe('AC#8 默认配置（未设压缩）：合并仍写双父提交，回执与审计不带压缩合并的字段', () => {
  it('双父合并、来源引用不是终态（上传照收），存储形状与之前相同', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await approved(desk);
    const receipt = await desk.merge(merger, pull.pullId);
    expect(Object.keys(receipt)).toEqual(['pullId', 'candidateId', 'mergeCommitId', 'trunk', 'revision']);
    expect(desk.database.commit(desk.partition, receipt.mergeCommitId).record.kind).toBe('merge');
    expect(desk.database.audit(desk.partition).at(-1)?.details).not.toHaveProperty('mergeMethod');
    expect(desk.database.state.trunk[`acme|prices|${receipt.mergeCommitId}`]).toEqual({ mainlineSeq: 1 });
    const more = taskCommit('t-4', 't-3', author, [priceUnit('update', 't-p1', { amount: 9 }, { amount: 2 })]);
    expect(await desk.upload(author, 'tasks/t', 't-3', [more])).toMatchObject({ head: 't-4' });
    expect(desk.database.ref(desk.partition, 'tasks/t')).not.toHaveProperty('squashedBy');
  });

  it('改规则的旧请求（不带 mergeMethod）解析出的规则与之前同形', () => {
    const command = parseTeamPolicyCommand({
      operationId: 'op',
      expectedRevision: 1,
      policy: { stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: false }
    });
    expect(command.policy).toEqual({ stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: false });
    expect(command.policy).not.toHaveProperty('mergeMethod');
  });
});
