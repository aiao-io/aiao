/**
 * US-342 的客户端：`TeamCommitClient.receipt`、`TeamPullClient` 的只读查询（回执、分页列表、收件箱、候选、审计）与给三端订阅的
 * `TeamReviewInbox`。服务端是内存里的命令入口（真的引擎与处理函数）；查询串的编码另用桩 fetch 核对。
 */
import { AiaoRx } from '@aiao/rx';
import { TeamCommitError } from '../commit-protocol.js';
import { TeamCommitClient } from '../commits.js';
import { AiaoRxPluginTeam } from '../plugin.js';
import { TeamPullClient } from '../pulls.js';
import { TeamReviewInbox } from '../review-inbox.js';
import { memoryTeamServer } from '../testing/index.js';
import { rootCommit } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';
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

/** 内存里的命令入口：工作台已登记、主干已建，作者推了一条任务分支（操作 ID op-up），建了 PR 并生成了候选。 */
async function desk() {
  const server = memoryTeamServer();
  for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
  const pullsOf = (userId: string) =>
    new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => server.tokenOf(userId) });
  const commitsOf = (userId: string) =>
    new TeamCommitClient({
      supabase: new FakeSupabase().client,
      url: server.url,
      fetch: server.fetch,
      accessToken: async () => server.tokenOf(userId)
    });
  await pullsOf(admin).registerSchema(prices, { schema: priceSchema });
  await server.upload(author, prices, { ref: 'main', expectedHead: null, commits: [rootCommit('root')] });
  const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
  const uploaded = await commitsOf(author).upload(prices, {
    operationId: 'op-up',
    ref: 'tasks/t',
    expectedHead: null,
    commits: [task]
  });
  const pull = await pullsOf(author).create(prices, { sourceRef: 'tasks/t', title: 't' });
  const candidate = await pullsOf(author).generateCandidate(prices, pull.pullId, {
    operationId: 'op-candidate',
    expectedRevision: pull.revision,
    resolutions: []
  });
  return { server, pullsOf, commitsOf, uploaded, pull, candidate };
}

/** 记下请求、交出同一个 JSON 响应的桩 fetch。 */
function recording(body: unknown, status = 200) {
  const requests: Request[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { requests, fetch };
}

describe('US-342 客户端的只读查询', () => {
  it('TeamCommitClient.receipt：自己上传的回执原样交回；别人与没落库的是 null；失去 read 被拒', async () => {
    const { commitsOf, uploaded, server } = await desk();
    expect(uploaded.ok).toBe(true);
    expect(await commitsOf(author).receipt(prices, 'op-up')).toEqual(uploaded.ok ? uploaded.receipt : null);
    expect(await commitsOf(merger).receipt(prices, 'op-up')).toBeNull();
    expect(await commitsOf(author).receipt(prices, 'op-lost')).toBeNull();
    server.database.member('acme', author, ['edit']);
    expect((await rejection(commitsOf(author).receipt(prices, 'op-up'))).code).toBe('forbidden');
  });

  it('TeamCommitClient.receipt 走 GET receipts/commits/:op，带令牌；连不上是 unavailable、没有会话是 unauthenticated', async () => {
    const { requests, fetch } = recording(null);
    const client = new TeamCommitClient({
      supabase: new FakeSupabase().client,
      url: 'https://commands.test/fn/',
      accessToken: async () => 'token-1',
      fetch
    });
    expect(await client.receipt({ teamId: 'acme', appId: 'a b' }, 'op:1')).toBeNull();
    expect(requests[0].method).toBe('GET');
    expect(requests[0].url).toBe('https://commands.test/fn/teams/acme/apps/a%20b/receipts/commits/op%3A1');
    expect(requests[0].headers.get('authorization')).toBe('Bearer token-1');
    const offline = new TeamCommitClient({
      supabase: new FakeSupabase().client,
      url: 'https://commands.test',
      accessToken: async () => 'token-1',
      fetch: () => Promise.reject(new Error('offline'))
    });
    expect((await rejection(offline.receipt(prices, 'op-1'))).code).toBe('unavailable');
    const anonymous = new TeamCommitClient({
      supabase: new FakeSupabase().client,
      url: 'https://commands.test',
      fetch
    });
    expect((await rejection(anonymous.receipt(prices, 'op-1'))).code).toBe('unauthenticated');
  });

  it('TeamPullClient.receipt / listPage / inbox / candidate / audit 经命令入口', async () => {
    const { pullsOf, pull, candidate } = await desk();
    expect(await pullsOf(author).receipt(prices, 'op-candidate')).toEqual(candidate);
    expect(await pullsOf(reviewer).receipt(prices, 'op-candidate')).toBeNull();
    const page = await pullsOf(reader).listPage(prices, { state: 'open', authorId: author, limit: 1 });
    expect(page).toEqual({
      items: [
        {
          pull: { ...pull, candidateId: candidate.candidateId, revision: 2, updatedAt: candidate.createdAt },
          can: (await pullsOf(reader).read(prices, pull.pullId)).viewer.can
        }
      ],
      nextCursor: null
    });
    expect((await pullsOf(reviewer).inbox(prices)).map(item => item.pull.pullId)).toEqual([pull.pullId]);
    expect(await pullsOf(author).inbox(prices)).toEqual([]);
    const read = await pullsOf(reader).candidate(prices, pull.pullId, candidate.candidateId);
    expect(read).toMatchObject({ candidate, total: 1, nextCursor: null });
    expect(read.changes.map(change => [change.entityId, change.operation])).toEqual([['p1', 'insert']]);
    const audit = await pullsOf(admin).audit(prices, { kinds: ['schema'] });
    expect(audit.entries.map(entry => entry.kind)).toEqual(['schema']);
    expect((await rejection(pullsOf(reader).audit(prices))).code).toBe('forbidden');
  });

  it('查询串：列表、候选与审计的参数按名编码（kind 每个一项），没给的不带', async () => {
    const { requests, fetch } = recording({ items: [], nextCursor: null });
    const client = new TeamPullClient({ url: 'https://commands.test/', accessToken: async () => 't', fetch });
    await client.listPage(prices, { state: 'open', authorId: 'a b', sourceRef: 'tasks/1', cursor: 'c~d', limit: 5 });
    await client.listPage(prices);
    await client.inbox(prices);
    await client.candidate(prices, 'pull-1', 'cand-1', { cursor: '200', limit: 100 });
    await client.audit(prices, {
      kinds: ['merge', 'policy'],
      pullId: 'pull-1',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
      cursor: '9',
      limit: 20
    });
    await client.receipt(prices, 'op-1');
    const prefix = 'https://commands.test/teams/acme/apps/prices/';
    expect(requests.map(request => [request.method, request.url.slice(prefix.length)])).toEqual([
      ['GET', 'pull-page?state=open&authorId=a+b&sourceRef=tasks%2F1&cursor=c%7Ed&limit=5'],
      ['GET', 'pull-page'],
      ['GET', 'inbox'],
      ['GET', 'pulls/pull-1/candidates/cand-1?cursor=200&limit=100'],
      [
        'GET',
        'audit?kind=merge&kind=policy&pullId=pull-1&from=2026-12-01T00%3A00%3A00.000Z&to=2026-12-02T00%3A00%3A00.000Z&cursor=9&limit=20'
      ],
      ['GET', 'receipts/pulls/op-1']
    ]);
  });
});

describe('US-342 TeamReviewInbox', () => {
  it('refresh 读收件箱：状态经 loading 回到 idle，items 是服务端的结论；失败记进 error 并原样抛出，下一次开始时清空', async () => {
    const { pullsOf, pull } = await desk();
    const inbox = new TeamReviewInbox({ client: pullsOf(reviewer), partition: prices });
    expect(inbox.snapshot).toEqual({ status: 'idle', items: null, error: null });
    const statuses: string[] = [];
    inbox.state$.subscribe(state => statuses.push(state.status));
    const items = await inbox.refresh();
    expect(items.map(item => item.pull.pullId)).toEqual([pull.pullId]);
    expect(inbox.snapshot).toEqual({ status: 'idle', items, error: null });
    expect(statuses).toEqual(['idle', 'loading', 'idle']);
    const failing = new TeamReviewInbox({
      client: new TeamPullClient({ url: 'https://commands.test', accessToken: async () => null }),
      partition: prices
    });
    expect((await rejection(failing.refresh())).code).toBe('unauthenticated');
    expect(failing.snapshot).toMatchObject({ status: 'idle', items: null, error: { code: 'unauthenticated' } });
  });

  it('并发的 refresh 排队执行，后一次的结果是最终状态', async () => {
    const { pullsOf } = await desk();
    const inbox = new TeamReviewInbox({ client: pullsOf(reviewer), partition: prices });
    const [first, second] = await Promise.all([inbox.refresh(), inbox.refresh()]);
    expect(second).toEqual(first);
    expect(inbox.snapshot.items).toEqual(second);
  });

  it('插件的 inbox() 给出收件箱；没配命令入口时报错', () => {
    const rx = { grants: { refresh: () => Promise.resolve() } } as unknown as AiaoRx;
    const supabase = new FakeSupabase();
    const bare = new AiaoRxPluginTeam(rx, { supabase: supabase.client });
    expect(() => bare.inbox(prices)).toThrow(/commands: \{ url \}/);
    const plugin = new AiaoRxPluginTeam(rx, { supabase: supabase.client, commands: { url: 'https://commands.test' } });
    expect(plugin.inbox(prices)).toBeInstanceOf(TeamReviewInbox);
  });
});
