/**
 * 客户端带上交给扩展的 `meta`（Admin ADMIN-US-290 阶段 E2 的平台后续）：上传、建 PR、一步送审与一键合并的请求体原样带上它，
 * 不给时不出现；扩展 `afterCommand` 交回的 `output` 随结果的 `extension` 交回调用方。
 */
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitClient } from '../commits.js';
import { TeamPullClient } from '../pulls.js';
import { acme, alice, chainOf, rootCommit } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';

/** 记下请求体、按顺序交出响应的桩 fetch。 */
function recorder(...responses: unknown[]) {
  const bodies: unknown[] = [];
  const fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    bodies.push(init?.body === undefined ? undefined : JSON.parse(String(init.body)));
    return new Response(JSON.stringify(responses.shift() ?? {}), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
  return { fetch, bodies };
}

const meta = { register: { name: '调价', base: 'root' } };

describe('TeamCommitClient.upload：交给扩展的 meta', () => {
  it('给了就原样带上、不给不出现；回执上的 extension 原样交回', async () => {
    const receipt = { ref: 'tasks/x', head: 'c2', revision: 1, created: 3, extension: { taskId: 'x' } };
    const { fetch, bodies } = recorder(receipt, receipt);
    const client = new TeamCommitClient({
      supabase: new FakeSupabase().client,
      url: 'https://project.supabase.co/functions/v1/rx-team-commits',
      accessToken: async () => 'token-1',
      fetch
    });
    const commits = [rootCommit(), ...chainOf('root', alice, 1, 'c')];
    const request = { operationId: 'op-1', ref: 'tasks/x', expectedHead: null, commits };
    expect(await client.upload(acme, { ...request, meta })).toEqual({ ok: true, receipt });
    await client.upload(acme, request);
    const wire = commits.map(serializeCommitExchangeRecord);
    expect(bodies).toEqual([
      { operationId: 'op-1', ref: 'tasks/x', expectedHead: null, commits: wire, meta },
      { operationId: 'op-1', ref: 'tasks/x', expectedHead: null, commits: wire }
    ]);
  });
});

describe('TeamPullClient：建 PR、一步送审与一键合并带上 meta', () => {
  it('三条命令的请求体原样带上 meta 与客户端选定的操作 ID；结果的 extension 原样交回', async () => {
    const { fetch, bodies } = recorder({ pullId: 'pr-1', extension: { prId: 'pr-1' } }, {}, {});
    const client = new TeamPullClient({ url: 'https://commands.example', accessToken: async () => 'token-1', fetch });
    const raise = { sourceRef: 'tasks/x', title: '调价', expectedSourceHead: 'c2', meta };
    const created = await client.create(acme, { sourceRef: 'tasks/x', title: '调价', meta, operationId: 'op-create' });
    expect(created.extension).toEqual({ prId: 'pr-1' });
    await client.submit(acme, { ...raise, pullId: 'pr-2', operationId: 'op-submit' });
    await client.mergeBranch(acme, { ...raise, operationId: 'op-merge' });
    expect(bodies).toEqual([
      { operationId: 'op-create', sourceRef: 'tasks/x', title: '调价', meta },
      { operationId: 'op-submit', ...raise, pullId: 'pr-2' },
      { operationId: 'op-merge', ...raise }
    ]);
  });
});
