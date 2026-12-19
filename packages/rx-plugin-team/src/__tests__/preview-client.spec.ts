/**
 * US-339 的命令入口、客户端与会话：改标题与描述、转草稿或待审核、改指来源与审核者刷新经 fetch 风格的命令入口（内存存储，真的引擎与
 * 处理函数）走 HTTP；`regenerateOnPush` 打开时上传当场重算；`TeamPullClient` 与 `TeamPullSession` 的新方法；请求体的解析；新的错误码
 * `empty` 的状态码。
 */
import { TeamCommitError, teamCommitErrorCodes } from '../commit-protocol.js';
import { TeamPullClient, TeamPullSession } from '../pulls.js';
import {
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { memoryTeamServer } from '../testing/index.js';
import { rootCommit } from './commit-fixtures.js';
import {
  admin,
  author,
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

/** 内存里的命令入口：价目表工作台已登记、主干已建；`regenerateOnPush` 按需打开。 */
async function desk(regenerateOnPush = false) {
  const server = memoryTeamServer({ regenerateOnPush });
  for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
  const clientOf = (userId: string) =>
    new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => server.tokenOf(userId) });
  await clientOf(admin).registerSchema(prices, { schema: priceSchema });
  await server.upload(author, prices, { ref: 'main', expectedHead: null, commits: [rootCommit('root')] });
  /** 从主干头开一条任务分支：一个新增价格的提交。 */
  const task = async (name: string, parent = server.database.ref(prices, 'main')?.head ?? 'root') => {
    const commit = taskCommit(`${name}-1`, parent, author, [
      priceUnit('insert', name, { id: name, sku: name, amount: 1 })
    ]);
    await server.upload(author, prices, { ref: `tasks/${name}`, expectedHead: null, commits: [commit] });
    return commit.commitId;
  };
  /** 一条任务分支从送审到合并，主干前进。 */
  const land = async (name: string) => {
    const head = await task(name);
    const { pull, candidate } = await clientOf(author).submit(prices, {
      sourceRef: `tasks/${name}`,
      title: name,
      expectedSourceHead: head
    });
    await clientOf(merger).approveAndMerge(prices, pull.pullId, {
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
  };
  const sessionOf = (userId: string, pullId: string) =>
    new TeamPullSession({ client: clientOf(userId), partition: prices, pullId });
  return { server, clientOf, sessionOf, task, land };
}

describe('命令入口与 TeamPullClient：预览生命周期', () => {
  it('建 PR 带描述、建为草稿；改描述、转为待审核与改指来源都经命令入口，修订号依次加一', async () => {
    const { clientOf, task } = await desk();
    await task('t');
    const pull = await clientOf(author).create(prices, {
      sourceRef: 'tasks/t',
      title: '上架',
      description: '把 t 上架',
      draft: true
    });
    expect(pull).toMatchObject({ description: '把 t 上架', draft: true, revision: 1 });
    expect((await clientOf(reviewer).read(prices, pull.pullId)).blockers).toEqual([
      'draft',
      'no_candidate',
      'approvals_missing'
    ]);
    const edited = await clientOf(author).edit(prices, pull.pullId, { description: '改过', expectedRevision: 1 });
    expect(edited).toMatchObject({ description: '改过', revision: 2 });
    const ready = await clientOf(author).setDraft(prices, pull.pullId, { draft: false, expectedRevision: 2 });
    expect(ready.revision).toBe(3);
    expect(ready).not.toHaveProperty('draft');
    await task('t2');
    const moved = await clientOf(author).retarget(prices, pull.pullId, { sourceRef: 'tasks/t2', expectedRevision: 3 });
    expect(moved).toMatchObject({ pullId: pull.pullId, sourceRef: 'tasks/t2', revision: 4 });
    expect(
      await rejection(clientOf(reader).retarget(prices, pull.pullId, { sourceRef: 'tasks/t', expectedRevision: 4 }))
    ).toMatchObject({ code: 'forbidden', details: { problem: 'needs_retarget' } });
  });

  it('审核者刷新过期的候选：409 conflict（旧修订号）与 409 state（仍是当前的）；空合并 409 empty', async () => {
    const { clientOf, task, land } = await desk();
    const head = await task('r');
    const { pull } = await clientOf(author).submit(prices, {
      sourceRef: 'tasks/r',
      title: 'r',
      expectedSourceHead: head
    });
    await land('other');
    const refreshed = await clientOf(reviewer).generateCandidate(prices, pull.pullId, {
      expectedRevision: 2,
      resolutions: []
    });
    expect(refreshed.createdBy).toBe(reviewer);
    expect(
      await rejection(
        clientOf(reviewer).generateCandidate(prices, pull.pullId, { expectedRevision: 2, resolutions: [] })
      )
    ).toMatchObject({ code: 'conflict', details: { revision: 3 } });
    expect(
      await rejection(
        clientOf(reviewer).generateCandidate(prices, pull.pullId, { expectedRevision: 3, resolutions: [] })
      )
    ).toMatchObject({ code: 'state', details: { problem: 'candidate_current' } });
    expect(teamCommitErrorCodes).toContain('empty');
  });

  it('regenerateOnPush：上传当场重算正在审核的 PR 的候选；不打开时只让候选过期', async () => {
    for (const regenerate of [true, false]) {
      const { server, clientOf, task } = await desk(regenerate);
      const head = await task('p');
      const { pull, candidate } = await clientOf(author).submit(prices, {
        sourceRef: 'tasks/p',
        title: 'p',
        expectedSourceHead: head
      });
      const next = taskCommit('p-2', head, author, [priceUnit('update', 'p', { amount: 2 }, { amount: 1 })]);
      await server.upload(author, prices, { ref: 'tasks/p', expectedHead: head, commits: [next] });
      const view = await clientOf(reviewer).read(prices, pull.pullId);
      expect(view.current).toBe(regenerate);
      expect(view.candidate?.candidateId === candidate.candidateId).toBe(!regenerate);
      expect(view.pull.revision).toBe(regenerate ? 3 : 2);
    }
  });

  it('请求体不合法：400 invalid，details.field 指明字段', async () => {
    const { server, clientOf, task } = await desk();
    await task('s');
    const pull = await clientOf(author).create(prices, { sourceRef: 'tasks/s', title: 's' });
    const post = (path: string, body: object) =>
      server.fetch(`${server.url}/teams/acme/apps/prices/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${server.tokenOf(author)}`, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
    const cases: [string, object, string][] = [
      [`pulls/${pull.pullId}/edit`, { operationId: 'op-1', expectedRevision: 1 }, 'title'],
      [`pulls/${pull.pullId}/edit`, { operationId: 'op-2', expectedRevision: 1, title: ' ' }, 'title'],
      [`pulls/${pull.pullId}/draft`, { operationId: 'op-3', expectedRevision: 1, draft: 'yes' }, 'draft'],
      [`pulls/${pull.pullId}/retarget`, { operationId: 'op-4', expectedRevision: 1, sourceRef: '/bad' }, 'sourceRef'],
      ['pulls', { operationId: 'op-5', sourceRef: 'tasks/s', title: 's', draft: 1 }, 'draft']
    ];
    for (const [path, body, field] of cases) {
      const response = await post(path, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'invalid', details: { field } });
    }
  });
});

describe('请求体的解析', () => {
  it('不带描述、草稿时请求与之前逐字段相同（请求指纹不变）；描述至多 10000 字', () => {
    const plain = { operationId: 'op', sourceRef: 'tasks/t', title: 't' };
    expect(parseTeamPullCreateCommand(plain)).toEqual(plain);
    expect(parseTeamPullCreateCommand({ ...plain, description: '', draft: false })).toEqual({
      ...plain,
      description: '',
      draft: false
    });
    const raise = { ...plain, expectedSourceHead: 'h' };
    expect(parseTeamSubmitCommand(raise)).toEqual(raise);
    expect(parseTeamSubmitCommand({ ...raise, description: '说明' })).toMatchObject({ description: '说明' });
    expect(
      parseRejection(() => parseTeamPullCreateCommand({ ...plain, description: 'x'.repeat(10_001) })).details
    ).toEqual({ problem: 'invalid_request', field: 'description' });
    expect(parseTeamPullEditCommand({ operationId: 'op', expectedRevision: 2, description: '' })).toEqual({
      operationId: 'op',
      expectedRevision: 2,
      description: ''
    });
    expect(parseTeamPullDraftCommand({ operationId: 'op', expectedRevision: 2, draft: true })).toEqual({
      operationId: 'op',
      expectedRevision: 2,
      draft: true
    });
    expect(parseTeamPullRetargetCommand({ operationId: 'op', expectedRevision: 2, sourceRef: 'tasks/n' })).toEqual({
      operationId: 'op',
      expectedRevision: 2,
      sourceRef: 'tasks/n'
    });
    expect(
      parseRejection(() => parseTeamPullRetargetCommand({ operationId: 'op', expectedRevision: -1, sourceRef: 'x' }))
        .details
    ).toEqual({ problem: 'invalid_request', field: 'expectedRevision' });
  });
});

describe('TeamPullSession：刷新、改描述、转草稿与改指来源', () => {
  it('会话的命令带读到的修订号，之后重新读；入口跟着服务端判定', async () => {
    const { clientOf, sessionOf, task, land } = await desk();
    await task('t');
    const pull = await clientOf(author).create(prices, { sourceRef: 'tasks/t', title: 't', draft: true });
    const authoring = sessionOf(author, pull.pullId);
    await authoring.refresh();
    expect(authoring.snapshot.can).toMatchObject({
      edit: true,
      markReady: true,
      convertToDraft: false,
      retarget: true
    });
    await authoring.edit({ title: '新标题', description: '说明' });
    expect(authoring.snapshot.view?.pull).toMatchObject({ title: '新标题', description: '说明', revision: 2 });
    await authoring.generateCandidate();
    await authoring.setDraft(false);
    expect(authoring.snapshot.can).toMatchObject({ markReady: false, convertToDraft: true });
    await land('other');
    const reviewing = sessionOf(reviewer, pull.pullId);
    await reviewing.refresh();
    expect(reviewing.snapshot.can).toMatchObject({ refreshCandidate: true, approve: false });
    await reviewing.refreshCandidate();
    expect(reviewing.snapshot).toMatchObject({
      view: { current: true },
      can: { refreshCandidate: false, approve: true }
    });
    await task('t2');
    await expect(authoring.retarget('tasks/t2')).rejects.toMatchObject({ code: 'conflict' });
    await authoring.refresh();
    await authoring.retarget('tasks/t2');
    expect(authoring.snapshot.view).toMatchObject({ pull: { sourceRef: 'tasks/t2' }, candidate: null });
    expect(authoring.pullId).toBe(pull.pullId);
    const error = await rejection(sessionOf(reader, pull.pullId).retarget('tasks/t'));
    expect(error.details).toEqual({ problem: 'needs_retarget' });
  });
});
