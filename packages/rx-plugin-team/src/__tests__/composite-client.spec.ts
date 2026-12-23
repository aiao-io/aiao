/**
 * US-338 的命令入口、客户端与会话：四个组合命令经 fetch 风格的命令入口（内存存储，真的引擎与处理函数）走 HTTP，`TeamPullClient`
 * 与 `TeamPullSession` 的新方法、读 PR 的新入口（`can.approveAndMerge`、`enableAutoMerge`、`disableAutoMerge`）与请求体的解析；
 * 以及一步转到目标状态（Admin ADMIN-US-290 E2 的平台后续 P-E5）的客户端与会话。
 */
import { TeamCommitError, type TeamCommitPartition } from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import { TeamPullClient, TeamPullSession } from '../pulls.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { memoryTeamServer } from '../testing/index.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import {
  admin,
  author,
  finance,
  matrix,
  merger,
  prices,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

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
function parseRejection(parse: () => unknown): TeamCommitError {
  try {
    parse();
  } catch (error) {
    expect(error).toBeInstanceOf(TeamCommitError);
    return error as TeamCommitError;
  }
  throw new Error('应当被拒绝');
}

const direct: TeamMergePolicy = { stages: [], keepApprovals: false };

/** 内存里的命令入口：价目表工作台已登记（可选规则）、主干已建。 */
async function desk(policy?: TeamMergePolicy, partition: TeamCommitPartition = prices) {
  const server = memoryTeamServer();
  for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
  const clientOf = (userId: string) =>
    new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => server.tokenOf(userId) });
  await clientOf(admin).registerSchema(partition, { schema: priceSchema });
  if (policy) await clientOf(admin).setPolicy(partition, { expectedRevision: 1, policy });
  const upload = async (
    userId: string,
    ref: string,
    expectedHead: string | null,
    commits: Parameters<typeof uploadBody>[2]
  ) =>
    server.fetch(`${server.url}/teams/${partition.teamId}/apps/${partition.appId}/commits`, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.tokenOf(userId)}`, 'content-type': 'application/json' },
      body: JSON.stringify(uploadBody(ref, expectedHead, commits, crypto.randomUUID()))
    });
  await upload(author, 'main', null, [rootCommit('root')]);
  /** 从根开一条任务分支：一个新增价格的提交。 */
  const task = async (userId: string, name: string) => {
    const commit = taskCommit(`${name}-1`, 'root', userId, [
      priceUnit('insert', name, { id: name, sku: name, amount: 1 })
    ]);
    await upload(userId, `tasks/${name}`, null, [commit]);
    return commit.commitId;
  };
  const sessionOf = (userId: string, pullId: string | null = null) =>
    new TeamPullSession({ client: clientOf(userId), partition, pullId });
  return { server, clientOf, sessionOf, task, upload };
}

describe('命令入口与 TeamPullClient：四个组合命令', () => {
  it('一步送审：200 交回带候选的 PR；旧的来源头 409 stale；只读成员 403', async () => {
    const { clientOf, task } = await desk();
    const head = await task(author, 's');
    const submitted = await clientOf(author).submit(prices, {
      sourceRef: 'tasks/s',
      title: '送审',
      expectedSourceHead: head
    });
    expect(submitted.pull).toMatchObject({
      sourceRef: 'tasks/s',
      revision: 2,
      candidateId: submitted.candidate.candidateId
    });
    expect(submitted.candidate).toMatchObject({ source: head, conflicts: [] });
    const other = await task(author, 'o');
    expect(
      await rejection(clientOf(author).submit(prices, { sourceRef: 'tasks/o', title: 'o', expectedSourceHead: 'root' }))
    ).toMatchObject({ code: 'stale', details: { problem: 'source_moved', source: other } });
    expect(
      (
        await rejection(
          clientOf(reader).submit(prices, { sourceRef: 'tasks/o', title: 'o', expectedSourceHead: other })
        )
      ).code
    ).toBe('forbidden');
  });

  it('一键合并：direct 档 200 交回已合并的 PR 与回执；review 档 403 review_required', async () => {
    const plain = await desk(direct);
    const head = await plain.task(merger, 'q');
    const landed = await plain
      .clientOf(merger)
      .mergeBranch(prices, { sourceRef: 'tasks/q', title: '直接合并', expectedSourceHead: head });
    expect(landed.pull).toMatchObject({ state: 'merged', mergedBy: merger });
    expect(plain.server.database.ref(prices, 'main')?.head).toBe(landed.merge.mergeCommitId);
    const guarded = await desk();
    const other = await guarded.task(merger, 'q');
    expect(
      await rejection(
        guarded.clientOf(merger).mergeBranch(prices, { sourceRef: 'tasks/q', title: 'q', expectedSourceHead: other })
      )
    ).toMatchObject({ code: 'forbidden', details: { problem: 'review_required' } });
  });

  it('批准并合并与自动合并的开关：经命令入口；审核结果带自动合并的回执', async () => {
    const { clientOf, task } = await desk();
    const head = await task(author, 'a');
    const { pull, candidate } = await clientOf(author).submit(prices, {
      sourceRef: 'tasks/a',
      title: 'a',
      expectedSourceHead: head
    });
    const merged = await clientOf(merger).approveAndMerge(prices, pull.pullId, {
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    expect(merged).toMatchObject({ review: { reviewerId: merger }, merge: { pullId: pull.pullId } });

    const next = await task(author, 'b');
    const second = await clientOf(author).submit(prices, {
      sourceRef: 'tasks/b',
      title: 'b',
      expectedSourceHead: next
    });
    const enabled = await clientOf(merger).autoMerge(prices, second.pull.pullId, {
      enabled: true,
      expectedRevision: second.pull.revision
    });
    expect(enabled.autoMerge).toMatchObject({ enabledBy: merger, sourceHead: next });
    const review = await clientOf(reviewer).review(prices, second.pull.pullId, {
      verdict: 'approve',
      candidateId: second.candidate.candidateId,
      expectedRevision: 0
    });
    expect(review.autoMerged).toMatchObject({ pullId: second.pull.pullId, trunk: 'main' });
    expect((await clientOf(reader).read(prices, second.pull.pullId)).pull).toMatchObject({
      state: 'merged',
      mergedBy: merger,
      autoMerge: null
    });
  });

  it('请求体不合法：400 invalid，details.field 指明字段；未知的 PR 动作仍是 404', async () => {
    const { server, clientOf, task } = await desk();
    const head = await task(author, 's');
    const post = (path: string, body: object) =>
      server.fetch(`${server.url}/teams/acme/apps/prices/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${server.tokenOf(author)}`, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
    const missing = await post('pulls/submit', { operationId: 'op-1', sourceRef: 'tasks/s', title: 's' });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: 'invalid', details: { field: 'expectedSourceHead' } });
    const { pull } = await clientOf(author).submit(prices, {
      sourceRef: 'tasks/s',
      title: 's',
      expectedSourceHead: head
    });
    const toggle = await post(`pulls/${pull.pullId}/auto-merge`, {
      operationId: 'op-2',
      enabled: 'yes',
      expectedRevision: 2
    });
    expect(toggle.status).toBe(400);
    expect(await toggle.json()).toMatchObject({ details: { field: 'enabled' } });
    expect((await post(`pulls/${pull.pullId}/approve-and-merge`, { operationId: 'op-3' })).status).toBe(404);
    expect((await post('pulls/submit/extra', { operationId: 'op-4' })).status).toBe(404);
  });
});

describe('读 PR 的新入口', () => {
  it('批准并合并：只差我的批准且我有 review 与 merge 时为真；还有要求修改、或我只有 review 时为假', async () => {
    const { clientOf, task } = await desk();
    const head = await task(author, 'e');
    const { pull } = await clientOf(author).submit(prices, {
      sourceRef: 'tasks/e',
      title: 'e',
      expectedSourceHead: head
    });
    const can = async (userId: string) => (await clientOf(userId).read(prices, pull.pullId)).viewer.can;
    expect(await can(merger)).toMatchObject({ approve: true, approveAndMerge: true, enableAutoMerge: true });
    expect(await can(admin)).toMatchObject({ approveAndMerge: true, enableAutoMerge: true, disableAutoMerge: false });
    expect(await can(reviewer)).toMatchObject({ approve: true, approveAndMerge: false, enableAutoMerge: false });
    expect(await can(author)).toMatchObject({ approveAndMerge: false, enableAutoMerge: false });
    await clientOf(finance).review(prices, pull.pullId, {
      verdict: 'request_changes',
      reason: '再看看',
      expectedRevision: 0
    });
    expect(await can(merger)).toMatchObject({ approve: true, approveAndMerge: false });
    await clientOf(merger).autoMerge(prices, pull.pullId, { enabled: true, expectedRevision: 2 });
    expect(await can(admin)).toMatchObject({ enableAutoMerge: false, disableAutoMerge: true });
    expect(await can(reviewer)).toMatchObject({ disableAutoMerge: false });
  });

  it('两个阶段时：我的批准凑不齐全部阶段，批准并合并为假；direct 档没有自动合并的入口', async () => {
    const staged = await desk({
      stages: [
        { name: 'business', minimum: 1, reviewers: [reviewer, merger] },
        { name: 'finance', minimum: 1, reviewers: [finance] }
      ],
      keepApprovals: false
    });
    const head = await staged.task(author, 'f');
    const { pull } = await staged
      .clientOf(author)
      .submit(prices, { sourceRef: 'tasks/f', title: 'f', expectedSourceHead: head });
    expect((await staged.clientOf(merger).read(prices, pull.pullId)).viewer.can).toMatchObject({
      approve: true,
      approveAndMerge: false
    });
    const plain = await desk(direct);
    const other = await plain.task(author, 'g');
    const raised = await plain
      .clientOf(author)
      .submit(prices, { sourceRef: 'tasks/g', title: 'g', expectedSourceHead: other });
    expect((await plain.clientOf(merger).read(prices, raised.pull.pullId)).viewer.can).toMatchObject({
      merge: true,
      enableAutoMerge: false
    });
  });
});

describe('TeamPullSession 的组合命令', () => {
  it('还没有 PR 的会话：读与别的命令以 state（no_pull）拒绝；一步送审之后跟着新建的 PR', async () => {
    const { sessionOf, task } = await desk();
    const head = await task(author, 's');
    const session = sessionOf(author);
    expect(session.pullId).toBeNull();
    expect((await rejection(session.refresh())).details).toEqual({ problem: 'no_pull' });
    expect(session.snapshot.error?.details).toEqual({ problem: 'no_pull' });
    const view = await session.submit({ sourceRef: 'tasks/s', title: '送审', expectedSourceHead: head });
    expect(session.pullId).toBe(view.pull.pullId);
    expect(session.snapshot).toMatchObject({ status: 'idle', error: null, view: { pull: { revision: 2 } } });
    expect(session.snapshot.view?.candidate?.source).toBe(head);
  });

  it('一键合并：会话跟着已合并的 PR，lastMerge 是合并的回执；被拒时错误进状态', async () => {
    const plain = await desk(direct);
    const head = await plain.task(merger, 'q');
    const session = plain.sessionOf(merger);
    const view = await session.mergeBranch({ sourceRef: 'tasks/q', title: 'q', expectedSourceHead: head });
    expect(view.pull.state).toBe('merged');
    expect(session.snapshot.lastMerge?.mergeCommitId).toBe(view.pull.mergeCommitId);
    const guarded = await desk();
    const other = await guarded.task(merger, 'q');
    const refused = guarded.sessionOf(merger);
    expect(
      (await rejection(refused.mergeBranch({ sourceRef: 'tasks/q', title: 'q', expectedSourceHead: other }))).details
    ).toEqual({ problem: 'review_required' });
    expect(refused.snapshot.error?.code).toBe('forbidden');
    expect(refused.pullId).toBeNull();
  });

  it('批准并合并、开关自动合并、触发自动合并的批准：入口、状态与 lastMerge', async () => {
    const { sessionOf, task } = await desk();
    const head = await task(author, 'a');
    const authoring = sessionOf(author);
    const { pull } = await authoring.submit({ sourceRef: 'tasks/a', title: 'a', expectedSourceHead: head });
    const merging = sessionOf(merger, pull.pullId);
    await merging.refresh();
    expect(merging.snapshot.can).toMatchObject({ approveAndMerge: true, enableAutoMerge: true });
    await merging.setAutoMerge(true);
    expect(merging.snapshot.view?.pull.autoMerge).toMatchObject({ enabledBy: merger });
    expect(merging.snapshot.can).toMatchObject({ enableAutoMerge: false, disableAutoMerge: true });
    await merging.setAutoMerge(false);
    expect(merging.snapshot.view?.pull.autoMerge).toBeNull();
    await merging.setAutoMerge(true);
    const reviewing = sessionOf(reviewer, pull.pullId);
    await reviewing.refresh();
    const merged = await reviewing.approve();
    expect(merged.pull).toMatchObject({ state: 'merged', mergedBy: merger });
    expect(reviewing.snapshot.lastMerge?.mergeCommitId).toBe(merged.pull.mergeCommitId);

    const next = await task(author, 'b');
    const second = await sessionOf(author).submit({ sourceRef: 'tasks/b', title: 'b', expectedSourceHead: next });
    const approving = sessionOf(merger, second.pull.pullId);
    const view = await approving.approveAndMerge('看过了');
    expect(view.pull).toMatchObject({ state: 'merged', mergedBy: merger });
    expect(approving.snapshot.lastMerge?.pullId).toBe(second.pull.pullId);
    expect(view.reviews.at(-1)).toMatchObject({ reviewerId: merger, reason: '看过了' });
  });
});

describe('P-E5 一步转到目标状态：客户端与会话', () => {
  /** 作者的一个草稿 PR 与它的来源头。 */
  async function drafted() {
    const { clientOf, sessionOf, task } = await desk();
    const head = await task(author, 't');
    const pull = await clientOf(author).create(prices, { sourceRef: 'tasks/t', title: 't', draft: true });
    return { clientOf, sessionOf, head, pull };
  }

  it('客户端：草稿改标题并送审，交回带候选的 PR；同状态交回没改过的 PR、候选为 null；旧的来源头 409 stale', async () => {
    const { clientOf, head, pull } = await drafted();
    const client = clientOf(author);
    const stale = await rejection(
      client.transition(prices, pull.pullId, { to: 'review', expectedRevision: 1, expectedSourceHead: 'elsewhere' })
    );
    expect(stale).toMatchObject({ code: 'stale', details: { problem: 'source_moved', source: head } });
    const sent = await client.transition(prices, pull.pullId, {
      to: 'review',
      expectedRevision: 1,
      title: '新标题',
      description: '说明',
      resolutions: [],
      expectedSourceHead: head
    });
    expect(sent.pull).toMatchObject({ title: '新标题', description: '说明', state: 'open', revision: 4 });
    expect(sent.candidate).toMatchObject({ candidateId: sent.pull.candidateId, source: head });
    const same = await client.transition(prices, pull.pullId, { to: 'review', expectedRevision: 4 });
    expect(same).toEqual({ pull: sent.pull, candidate: null });
    const closed = await client.transition(prices, pull.pullId, { to: 'closed', expectedRevision: 4 });
    expect(closed).toMatchObject({ pull: { state: 'closed', revision: 5 }, candidate: null });
    const denied = await rejection(
      clientOf(reader).transition(prices, pull.pullId, { to: 'draft', expectedRevision: 5 })
    );
    expect(denied).toMatchObject({ code: 'forbidden', details: { problem: 'needs_steer' } });
  });

  it('会话：带读到的修订号，之后重新读、入口跟着变；别人先改过即 conflict，错误进状态', async () => {
    const { sessionOf, head, pull } = await drafted();
    const session = sessionOf(author, pull.pullId);
    const view = await session.transition({ to: 'review', title: '新标题', expectedSourceHead: head });
    expect(view.pull).toMatchObject({ title: '新标题', state: 'open', revision: 4 });
    expect(view.candidate?.source).toBe(head);
    expect(session.snapshot.can).toMatchObject({ convertToDraft: true, markReady: false });
    const other = sessionOf(merger, pull.pullId);
    await other.transition({ to: 'closed' });
    expect((await rejection(session.transition({ to: 'draft' }))).code).toBe('conflict');
    expect(session.snapshot.error?.code).toBe('conflict');
    await session.refresh();
    await session.transition({ to: 'draft' });
    expect(session.snapshot).toMatchObject({
      error: null,
      view: { pull: { state: 'open', draft: true, revision: 7 } }
    });
    expect((await rejection(sessionOf(author).transition({ to: 'closed' }))).details).toEqual({ problem: 'no_pull' });
  });
});

describe('组合命令的请求体', () => {
  it('一步送审与一键合并：多字段、少字段、来源头不是标识都以 invalid 拒绝；meta 原样带上', () => {
    const body = { operationId: 'op-1', sourceRef: 'tasks/t', title: 't', expectedSourceHead: 't-1' };
    expect(parseTeamSubmitCommand(body)).toEqual(body);
    expect(parseTeamSubmitCommand({ ...body, meta: { ticket: 'T-1' } })).toEqual({ ...body, meta: { ticket: 'T-1' } });
    expect(parseRejection(() => parseTeamSubmitCommand({ ...body, extra: 1 })).details).toMatchObject({
      field: 'extra'
    });
    expect(parseRejection(() => parseTeamSubmitCommand({ ...body, expectedSourceHead: '' })).details).toMatchObject({
      field: 'expectedSourceHead'
    });
    expect(parseRejection(() => parseTeamSubmitCommand({ ...body, sourceRef: '/bad' })).details).toMatchObject({
      field: 'sourceRef'
    });
  });

  it('批准并合并：理由可选（缺省为空串），修订号是非负整数；开关：enabled 是布尔', () => {
    const body = {
      operationId: 'op-1',
      candidateId: 'c1',
      expectedRevision: 0,
      expectedSourceHead: 's',
      expectedTargetHead: 't'
    };
    expect(parseTeamApproveMergeCommand(body)).toEqual({ ...body, reason: '' });
    expect(parseRejection(() => parseTeamApproveMergeCommand({ ...body, expectedRevision: -1 })).details).toMatchObject(
      {
        field: 'expectedRevision'
      }
    );
    expect(parseTeamAutoMergeCommand({ operationId: 'op-2', enabled: false, expectedRevision: 3 })).toEqual({
      operationId: 'op-2',
      enabled: false,
      expectedRevision: 3
    });
    expect(
      parseRejection(() => parseTeamAutoMergeCommand({ operationId: 'op-2', enabled: 1, expectedRevision: 3 })).details
    ).toMatchObject({ field: 'enabled' });
  });

  it('不装扩展时带 meta 以 invalid 拒绝（与建 PR 相同）', async () => {
    const { server, task } = await desk();
    const head = await task(author, 'm');
    const response = await server.fetch(`${server.url}/teams/acme/apps/prices/pulls/submit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.tokenOf(author)}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        operationId: 'op-m',
        sourceRef: 'tasks/m',
        title: 'm',
        expectedSourceHead: head,
        meta: { ticket: 'T-1' }
      })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ details: { problem: 'invalid_request', field: 'meta' } });
  });
});
