import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError } from '../commit-protocol.js';
import { TeamCommitClient } from '../commits.js';
import type { TeamServerExtension } from '../server/extension.js';
import { memoryTeamServer } from '../testing/index.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { acme, alice, chainOf, rootCommit } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';

/** 记下请求、按顺序交出响应的桩 fetch。 */
function fakeFetch(...responses: (Response | Error)[]) {
  const requests: Request[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    requests.push(new Request(input, init));
    const next = responses.shift() ?? new Error('no more responses');
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetch, requests };
}
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(...responses: (Response | Error)[]) {
  const supabase = new FakeSupabase();
  const { fetch, requests } = fakeFetch(...responses);
  const client = new TeamCommitClient({
    supabase: supabase.client,
    url: 'https://project.supabase.co/functions/v1/rx-team-commits/',
    accessToken: async () => 'token-1',
    fetch
  });
  return { supabase, client, requests };
}

const commits = [rootCommit(), ...chainOf('root', alice, 2, 'c')];
const upload = { operationId: 'op-1', ref: 'tasks/x', expectedHead: null, commits };

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

describe('TeamCommitClient.upload：经命令入口上传', () => {
  it('带令牌 POST 交换记录的 JSON 形态，成功交回回执', async () => {
    const receipt = { ref: 'tasks/x', head: 'c2', revision: 1, created: 3 };
    const { client, requests } = setup(jsonResponse(200, receipt));
    expect(await client.upload(acme, upload)).toEqual({ ok: true, receipt });
    const [request] = requests;
    expect(request.method).toBe('POST');
    expect(request.url).toBe('https://project.supabase.co/functions/v1/rx-team-commits/teams/acme/apps/notes/commits');
    expect(request.headers.get('authorization')).toBe('Bearer token-1');
    expect(request.headers.get('content-type')).toBe('application/json');
    expect(await request.json()).toEqual({
      operationId: 'op-1',
      ref: 'tasks/x',
      expectedHead: null,
      commits: commits.map(serializeCommitExchangeRecord)
    });
  });

  it('预期头过期：不抛，交回当前头', async () => {
    const { client } = setup(
      jsonResponse(409, { error: 'diverged', message: '分支已被推进', details: { head: 'b1' } })
    );
    expect(await client.upload(acme, upload)).toEqual({ ok: false, reason: 'diverged', head: 'b1' });
  });

  it('其余错误：按错误码抛 TeamCommitError，细节原样', async () => {
    const { client } = setup(
      jsonResponse(403, { error: 'forbidden', message: '新提交的作者必须是当前用户', details: { commitId: 'c1' } }),
      jsonResponse(500, { error: 'mystery', message: '?', details: {} }),
      new Response('<html>bad gateway</html>', { status: 502 }),
      new TypeError('fetch failed')
    );
    const forbidden = await rejection(client.upload(acme, upload));
    expect(forbidden).toMatchObject({
      code: 'forbidden',
      message: '新提交的作者必须是当前用户',
      details: { commitId: 'c1' }
    });
    expect((await rejection(client.upload(acme, upload))).code).toBe('internal');
    expect(await rejection(client.upload(acme, upload))).toMatchObject({
      code: 'unavailable',
      details: { status: 502 }
    });
    expect((await rejection(client.upload(acme, upload))).code).toBe('unavailable');
  });

  it('没有会话：unauthenticated，不发请求；默认从 supabase.auth.getSession() 取令牌', async () => {
    const supabase = new FakeSupabase();
    const { fetch, requests } = fakeFetch(jsonResponse(200, { ref: 'tasks/x', head: 'c2', revision: 1, created: 3 }));
    const client = new TeamCommitClient({ supabase: supabase.client, url: 'https://commands.test', fetch });
    expect((await rejection(client.upload(acme, upload))).code).toBe('unauthenticated');
    expect(requests).toHaveLength(0);
    supabase.session = { access_token: 'session-token' };
    await client.upload(acme, upload);
    expect(requests[0].headers.get('authorization')).toBe('Bearer session-token');
  });
});

describe('TeamCommitClient.upload 的 meta（US-334，Admin ADMIN-US-290 E2 的平台后续 P-E1）', () => {
  const receipt = { ref: 'tasks/x', head: 'c2', revision: 1, created: 3 };
  const plain = {
    operationId: 'op-1',
    ref: 'tasks/x',
    expectedHead: null,
    commits: commits.map(serializeCommitExchangeRecord)
  };

  it('不带 meta（或给 undefined）时请求体与之前逐字节相同，带了就接在最后', async () => {
    const { client, requests } = setup(...[1, 2, 3].map(() => jsonResponse(200, receipt)));
    await client.upload(acme, upload);
    await client.upload(acme, { ...upload, meta: undefined });
    await client.upload(acme, { ...upload, meta: { admin: { type: 'upload' } } });
    const bodies = await Promise.all(requests.map(request => request.text()));
    expect(bodies).toEqual([
      JSON.stringify(plain),
      JSON.stringify(plain),
      JSON.stringify({ ...plain, meta: { admin: { type: 'upload' } } })
    ]);
  });

  /** 以 alice 连到内存里的命令入口（给了扩展就装上）。 */
  function connected(extension?: TeamServerExtension) {
    const database = new MemoryTeamDatabase().member('acme', alice, ['read', 'edit']);
    const server = memoryTeamServer({ database, extension });
    return new TeamCommitClient({
      supabase: new FakeSupabase().client,
      url: server.url,
      fetch: server.fetch,
      accessToken: async () => server.tokenOf(alice)
    });
  }
  /** 把收到的 meta 原样交回的扩展。 */
  const echo: TeamServerExtension = {
    afterCommand: async (_context, event) =>
      event.command === 'upload' ? { output: { meta: event.input.meta ?? null } } : undefined
  };

  it('装了扩展：meta 交到钩子，回执带 extension；同一操作 ID 重发是原回执（连同 extension），换了 meta 即 idempotency', async () => {
    const client = connected(echo);
    const request = { ...upload, meta: { admin: { type: 'upload' } } };
    const first = await client.upload(acme, request);
    expect(first).toEqual({ ok: true, receipt: { ...receipt, extension: { meta: request.meta } } });
    expect(first.ok && first.receipt.extension).toEqual({ meta: request.meta });
    expect(await client.upload(acme, request)).toEqual(first);
    const changed = await rejection(client.upload(acme, { ...upload, meta: { admin: { type: 'other' } } }));
    expect(changed.code).toBe('idempotency');
    expect((await rejection(client.upload(acme, upload))).code).toBe('idempotency');
  });

  it('没装扩展的命令入口：带 meta 以 invalid（field: meta）拒绝，不带照常', async () => {
    const client = connected();
    expect(await rejection(client.upload(acme, { ...upload, meta: { a: 1 } }))).toMatchObject({
      code: 'invalid',
      details: { problem: 'invalid_request', field: 'meta' }
    });
    expect(await client.upload(acme, upload)).toEqual({ ok: true, receipt });
  });
});

describe('TeamCommitClient.download：经只读函数按页下载', () => {
  it('调 rx_team_commit_page，记录按平台规则严格解析（时间还原成 Date）', async () => {
    const { client, supabase } = setup();
    supabase.next = {
      data: { head: 'c2', more: true, remaining: 3, commits: commits.slice(0, 2).map(serializeCommitExchangeRecord) },
      error: null
    };
    const page = await client.download(acme, { ref: 'tasks/x', afterCommitId: null, limit: 2 });
    expect(page).toEqual({ head: 'c2', more: true, remaining: 3, commits: commits.slice(0, 2) });
    expect(supabase.calls).toEqual([
      {
        fn: 'rx_team_commit_page',
        args: { p_team_id: 'acme', p_app_id: 'notes', p_ref: 'tasks/x', p_after: null, p_limit: 2 }
      }
    ]);
  });

  it('不给 limit：一页 100 个', async () => {
    const { client, supabase } = setup();
    supabase.next = { data: { head: null, more: false, remaining: 0, commits: [] }, error: null };
    await client.download(acme, { ref: 'main', afterCommitId: 'c2' });
    expect(supabase.calls[0].args).toMatchObject({ p_after: 'c2', p_limit: 100 });
  });

  it('不是该团队的可读成员（函数返回 null）：forbidden', async () => {
    const { client, supabase } = setup();
    supabase.next = { data: null, error: null };
    expect((await rejection(client.download(acme, { ref: 'main', afterCommitId: null }))).code).toBe('forbidden');
  });

  it('已知提交不在这条分支的第一父链上：ancestry；其余错误：internal', async () => {
    const { client, supabase } = setup();
    supabase.next = {
      data: null,
      error: { message: 'ancestry', details: 'p_after is not on the chain', code: 'P0001' }
    };
    expect((await rejection(client.download(acme, { ref: 'main', afterCommitId: 'x' }))).code).toBe('ancestry');
    supabase.next = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' } };
    expect(await rejection(client.download(acme, { ref: 'main', afterCommitId: 'x' }))).toMatchObject({
      code: 'internal',
      details: { code: 'PGRST202' }
    });
  });

  it('服务端交回的记录不合格：internal，带问题枚举', async () => {
    const { client, supabase } = setup();
    supabase.next = {
      data: {
        head: 'c1',
        more: false,
        remaining: 1,
        commits: [{ ...serializeCommitExchangeRecord(commits[1]), extra: 1 }]
      },
      error: null
    };
    expect(await rejection(client.download(acme, { ref: 'main', afterCommitId: 'root' }))).toMatchObject({
      code: 'internal',
      details: { problem: 'unknown_field', commitId: 'c1' }
    });
  });
});

describe('TeamCommitClient.head：经只读投影读引用的头', () => {
  it('有引用：头与修订号；没有：null', async () => {
    const { client, supabase } = setup();
    supabase.next = { data: { head: 'c2', revision: 4 }, error: null };
    expect(await client.head(acme, 'tasks/x')).toEqual({ head: 'c2', revision: 4 });
    const [query] = supabase.queries;
    expect(query.table).toBe('rx_team_refs');
    expect(query.columns).toBe('head, revision');
    expect(query.filters).toEqual([
      ['team_id', 'acme'],
      ['app_id', 'notes'],
      ['ref', 'tasks/x']
    ]);
    supabase.next = { data: null, error: null };
    expect(await client.head(acme, 'tasks/y')).toBeNull();
  });

  it('读不了：internal', async () => {
    const { client, supabase } = setup();
    supabase.next = { data: null, error: { message: 'permission denied', code: '42501' } };
    expect((await rejection(client.head(acme, 'main'))).code).toBe('internal');
  });
});
