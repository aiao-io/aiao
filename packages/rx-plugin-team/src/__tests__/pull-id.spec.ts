/**
 * ADMIN-US-290 阶段 C 的平台后续 P1（US-322、US-338 的后续）：建 PR 与一步送审可以带客户端选定的 PR 标识（`pullId`，1～128 位
 * 字母、数字、下划线与连字符，与命令入口的 PR 路径同一口径）。这个分区里已有同标识的 PR（打开、关闭或已合并）即 `state`
 * （`pull_id_taken`），在团队行的锁下明确核对，不靠主键冲突（平台表上的 23505 会被当成可重试的 `unavailable`）；一键合并不收这个
 * 字段（`invalid`）；不带时与之前相同（服务端生成 UUID，请求指纹不变）。命令入口上的路径见 `pull-handler.spec.ts`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import { isTeamPullId, type TeamMergePolicy } from '../pull-protocol.js';
import { TeamPullClient } from '../pulls.js';
import { createTeamPull, generateTeamCandidate, mergeTeamBranch, submitTeamPull } from '../server/pull-engine.js';
import { parseTeamCandidateCommand, parseTeamPullCreateCommand, parseTeamSubmitCommand } from '../server/pull-parse.js';
import { pageTeamPulls } from '../server/read-engine.js';
import { memoryTeamServer } from '../testing/index.js';
import { author, merger, PriceDesk, prices, priceUnit, reader, reviewer } from './pull-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

function parseRejection(parse: () => unknown): TeamCommitError {
  try {
    parse();
  } catch (error) {
    expect(error).toBeInstanceOf(TeamCommitError);
    return error as TeamCommitError;
  }
  throw new Error('应当被拒');
}

const longest = 'x'.repeat(128);
const create = { operationId: 'op-c', sourceRef: 'tasks/a', title: '调价' };
const submit = { operationId: 'op-s', sourceRef: 'tasks/a', title: '调价', expectedSourceHead: 'a-1' };

let operations = 0;
const operation = () => `pull-id-${++operations}`;

/** 以某个用户建 PR，带客户端选定的标识。 */
function createWith(desk: PriceDesk, userId: string, sourceRef: string, pullId: string, operationId = operation()) {
  return createTeamPull(
    desk.as(userId),
    parseTeamPullCreateCommand({ operationId, sourceRef, title: sourceRef, pullId })
  );
}

/** 主干已建、三条任务分支 a、b、c 都已推送的价目表工作台。 */
async function opened(policy?: TeamMergePolicy): Promise<PriceDesk> {
  const desk = await new PriceDesk().open(policy);
  for (const name of ['a', 'b', 'c'])
    await desk.task(author, name, [priceUnit('insert', `p-${name}`, { sku: name, amount: 1 })]);
  return desk;
}

describe('P1 解析：pullId 可选，1～128 位字母、数字、下划线与连字符', () => {
  it('建 PR 与一步送审：带了原样交回，不带时不出现这一项（请求与之前逐项相同）', () => {
    expect(parseTeamPullCreateCommand({ ...create, pullId: 'draft-t1' })).toEqual({ ...create, pullId: 'draft-t1' });
    expect(parseTeamPullCreateCommand({ ...create, pullId: longest })).toEqual({ ...create, pullId: longest });
    expect(parseTeamPullCreateCommand(create)).toEqual(create);
    expect(Object.keys(parseTeamPullCreateCommand(create))).not.toContain('pullId');
    expect(parseTeamSubmitCommand({ ...submit, pullId: 'draft-t1' })).toEqual({ ...submit, pullId: 'draft-t1' });
    expect(parseTeamSubmitCommand(submit)).toEqual(submit);
  });

  it.each([[''], ['has space'], ['x'.repeat(129)], ['中文'], [7], [null]])(
    '不合规的 pullId（%j）以 invalid 拒绝，details.field 为 pullId',
    pullId => {
      for (const parse of [
        () => parseTeamPullCreateCommand({ ...create, pullId }),
        () => parseTeamSubmitCommand({ ...submit, pullId })
      ])
        expect(parseRejection(parse)).toMatchObject({
          code: 'invalid',
          details: { problem: 'invalid_request', field: 'pullId' }
        });
    }
  );

  it('isTeamPullId 与命令入口的 PR 路径同一口径：128 位合规，129 位不合规', () => {
    expect(isTeamPullId(longest)).toBe(true);
    expect(isTeamPullId('x'.repeat(129))).toBe(false);
    expect(isTeamPullId('a/b')).toBe(false);
  });
});

describe('P1 建 PR：用客户端选定的标识', () => {
  it('建出的 PR 就是这个标识；候选也挂在它上面；同一操作 ID 重发原样交回，换了标识即 idempotency', async () => {
    const desk = await opened();
    const pull = await createWith(desk, author, 'tasks/a', 'draft-a', 'op-draft-a');
    expect(pull).toMatchObject({ pullId: 'draft-a', sourceRef: 'tasks/a', revision: 1, state: 'open' });
    expect(desk.database.state.pulls['acme|prices|draft-a']).toMatchObject({ pullId: 'draft-a' });
    expect(await createWith(desk, author, 'tasks/a', 'draft-a', 'op-draft-a')).toEqual(pull);
    expect(await rejection(createWith(desk, author, 'tasks/a', 'draft-other', 'op-draft-a'))).toMatchObject({
      code: 'idempotency'
    });
    const body = parseTeamCandidateCommand({ operationId: operation(), expectedRevision: 1, resolutions: [] });
    expect(await generateTeamCandidate(desk.as(author), 'draft-a', body)).toMatchObject({ pullId: 'draft-a' });
  });

  it('不带标识时照旧由服务端生成 UUID', async () => {
    const desk = await opened();
    const pull = await desk.create(author, 'tasks/a');
    expect(pull.pullId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('标识已被打开、关闭或已合并的 PR 用过：state（pull_id_taken，带这个标识），什么都不写', async () => {
    const desk = await opened({
      stages: [{ name: 'business', minimum: 1, reviewers: [reviewer] }],
      keepApprovals: false
    });
    await createWith(desk, author, 'tasks/a', 'taken');
    const taken = { code: 'state', details: { problem: 'pull_id_taken', pullId: 'taken' } };
    const before = structuredClone(desk.database.state);
    expect(await rejection(createWith(desk, author, 'tasks/b', 'taken'))).toMatchObject(taken);
    expect(desk.database.state).toEqual(before);

    await desk.setState(author, 'taken', 'closed');
    expect(await rejection(createWith(desk, author, 'tasks/b', 'taken'))).toMatchObject(taken);

    const merged = await createWith(desk, author, 'tasks/c', 'merged-c');
    await desk.candidate(author, merged.pullId);
    await desk.approve(reviewer, merged.pullId);
    await desk.merge(merger, merged.pullId);
    expect(desk.database.state.pulls['acme|prices|merged-c']).toMatchObject({ state: 'merged' });
    expect(await rejection(createWith(desk, author, 'tasks/b', 'merged-c'))).toMatchObject({
      code: 'state',
      details: { problem: 'pull_id_taken', pullId: 'merged-c' }
    });
    expect(await createWith(desk, author, 'tasks/b', 'fresh-b')).toMatchObject({ pullId: 'fresh-b' });
  });

  it('同一来源已有打开着的 PR 时照旧先报 pull_exists；没有 edit 照旧 forbidden', async () => {
    const desk = await opened();
    await createWith(desk, author, 'tasks/a', 'first');
    expect(await rejection(createWith(desk, author, 'tasks/a', 'first'))).toMatchObject({
      code: 'state',
      details: { problem: 'pull_exists', pullId: 'first' }
    });
    expect(await rejection(createWith(desk, reader, 'tasks/b', 'second'))).toMatchObject({ code: 'forbidden' });
  });
});

describe('P1 一步送审与一键合并', () => {
  it('一步送审带标识：PR 与候选都用它；标识已被用过即 pull_id_taken，PR、候选都不建', async () => {
    const desk = await opened();
    const body = (sourceRef: string, head: string, pullId: string) =>
      parseTeamSubmitCommand({
        operationId: operation(),
        sourceRef,
        title: sourceRef,
        expectedSourceHead: head,
        pullId
      });
    const submitted = await submitTeamPull(desk.as(author), body('tasks/a', 'a-1', 'submit-a'));
    expect(submitted.pull).toMatchObject({ pullId: 'submit-a', revision: 2 });
    expect(submitted.candidate.pullId).toBe('submit-a');
    const before = structuredClone(desk.database.state);
    expect(await rejection(submitTeamPull(desk.as(author), body('tasks/b', 'b-1', 'submit-a')))).toMatchObject({
      code: 'state',
      details: { problem: 'pull_id_taken', pullId: 'submit-a' }
    });
    expect(desk.database.state).toEqual(before);
  });

  it('一键合并不收 pullId：invalid（field: pullId），不开事务、什么都不写', async () => {
    const desk = await opened({ stages: [], keepApprovals: false });
    const transactions = desk.database.transactions;
    const body = parseTeamSubmitCommand({
      operationId: operation(),
      sourceRef: 'tasks/a',
      title: 'a',
      expectedSourceHead: 'a-1',
      pullId: 'quick-a'
    });
    expect(await rejection(mergeTeamBranch(desk.as(merger), body))).toMatchObject({
      code: 'invalid',
      details: { problem: 'invalid_request', field: 'pullId' }
    });
    expect(desk.database.transactions).toBe(transactions);
  });
});

describe('P1 列表与客户端', () => {
  it('128 位的标识也能翻页：游标带着它', async () => {
    const desk = await opened();
    await createWith(desk, author, 'tasks/a', longest);
    await createWith(desk, author, 'tasks/b', 'short-b');
    // 同一时刻建的两个 PR 按标识的字节序倒序：128 位的那个在前，下一页的游标带着它
    const first = await pageTeamPulls(desk.as(reader), { limit: 1 });
    expect(first.items.map(item => item.pull.pullId)).toEqual([longest]);
    expect(first.nextCursor?.endsWith(`~${longest}`)).toBe(true);
    const second = await pageTeamPulls(desk.as(reader), { limit: 1, cursor: first.nextCursor ?? '' });
    expect(second.items.map(item => item.pull.pullId)).toEqual(['short-b']);
    expect(second.nextCursor).toBeNull();
  });

  it('TeamPullClient 的 create 与 submit 把 pullId 原样带给命令入口', async () => {
    const desk = await opened();
    const server = memoryTeamServer({ database: desk.database });
    const pulls = new TeamPullClient({
      url: server.url,
      fetch: server.fetch,
      accessToken: async () => server.tokenOf(author)
    });
    expect(await pulls.create(prices, { sourceRef: 'tasks/a', title: 'a', pullId: 'client-a' })).toMatchObject({
      pullId: 'client-a'
    });
    const submitted = await pulls.submit(prices, {
      sourceRef: 'tasks/b',
      title: 'b',
      expectedSourceHead: 'b-1',
      pullId: 'client-b'
    });
    expect(submitted.pull.pullId).toBe('client-b');
  });
});
