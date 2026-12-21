/**
 * 版本历史的读取（Admin ADMIN-US-290 阶段 E2 的平台后续，D-49 第 1 项）：`TeamCommitClient` 的 `commits`、`history`、`lineage`、`root`、
 * `changes`、`changeCounts` 与 `records` 调对应的只读函数，参数按函数的签名交出，函数返回 null（不是可读成员）即 `forbidden`，
 * 参数越界（22023）即 `invalid`，其余失败即 `internal`。函数本身的语义见真栈用例 `stack/history.stack.spec.ts`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import { TeamCommitClient } from '../commits.js';
import { acme } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';

function setup() {
  const supabase = new FakeSupabase();
  const client = new TeamCommitClient({
    supabase: supabase.client,
    url: 'https://commands.example',
    accessToken: async () => 'token-1'
  });
  return { supabase, client };
}

async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

const meta = {
  commitId: 'c2',
  parentIds: ['c1'],
  kind: 'normal',
  message: '调价',
  authorId: 'alice',
  createdAt: '2026-12-21T00:00:00.000Z',
  candidateId: null
};
const scope = { p_team_id: 'acme', p_app_id: 'notes' };

describe('TeamCommitClient 的版本历史读取', () => {
  it('七个方法各调对应的只读函数，参数按签名交出；结果原样交回（改动条数换成 Map）', async () => {
    const { client, supabase } = setup();
    supabase.next = { data: [meta], error: null };
    expect(await client.commits(acme, ['c2', 'x'])).toEqual([meta]);
    supabase.next = { data: { commits: [meta], more: true }, error: null };
    expect(await client.history(acme, { from: 'c2', until: 'root', limit: 1 })).toEqual({
      commits: [meta],
      more: true
    });
    await client.history(acme, { from: 'c2' });
    supabase.next = { data: [meta], error: null };
    expect(await client.lineage(acme, 'c2')).toEqual([meta]);
    supabase.next = { data: [{ commitId: 'c2', unitId: 'u1' }], error: null };
    await client.changes(acme, { commitIds: ['c2'], entityIds: ['p1'] });
    await client.changes(acme, { commitIds: ['c2'] });
    supabase.next = { data: { c2: 3 }, error: null };
    expect(await client.changeCounts(acme, ['c2', 'c1'])).toEqual(new Map([['c2', 3]]));
    supabase.next = { data: [meta], error: null };
    expect(await client.root(acme)).toEqual(meta);
    supabase.next = { data: [], error: null };
    expect(await client.root(acme)).toBeNull();
    supabase.next = { data: { head: 'c2', records: [], more: false }, error: null };
    expect(await client.records(acme)).toEqual({ head: 'c2', records: [], more: false });
    await client.records(acme, { after: { namespace: 'n', entity: 'Price', entityId: 'p1' }, limit: 2 });
    await client.records(acme, { entityIds: ['p1'] });
    expect(supabase.calls).toEqual([
      { fn: 'rx_team_commits', args: { ...scope, p_ids: ['c2', 'x'] } },
      { fn: 'rx_team_commit_history', args: { ...scope, p_from: 'c2', p_until: 'root', p_limit: 1 } },
      { fn: 'rx_team_commit_history', args: { ...scope, p_from: 'c2', p_until: null, p_limit: 100 } },
      { fn: 'rx_team_commit_lineage', args: { ...scope, p_commit_id: 'c2' } },
      { fn: 'rx_team_commit_changes', args: { ...scope, p_commit_ids: ['c2'], p_entity_ids: ['p1'] } },
      { fn: 'rx_team_commit_changes', args: { ...scope, p_commit_ids: ['c2'], p_entity_ids: null } },
      { fn: 'rx_team_commit_change_counts', args: { ...scope, p_commit_ids: ['c2', 'c1'] } },
      { fn: 'rx_team_commit_root', args: scope },
      { fn: 'rx_team_commit_root', args: scope },
      { fn: 'rx_team_records', args: { ...scope, p_entity_ids: null, p_after: null, p_limit: 1000 } },
      {
        fn: 'rx_team_records',
        args: { ...scope, p_entity_ids: null, p_after: { namespace: 'n', entity: 'Price', entityId: 'p1' }, p_limit: 2 }
      },
      { fn: 'rx_team_records', args: { ...scope, p_entity_ids: ['p1'], p_after: null, p_limit: 1000 } }
    ]);
  });

  it('不是可读成员：forbidden；参数越界：invalid；其余失败：internal', async () => {
    const { client, supabase } = setup();
    supabase.next = { data: null, error: null };
    expect((await rejection(client.lineage(acme, 'c2'))).code).toBe('forbidden');
    expect((await rejection(client.root(acme))).code).toBe('forbidden');
    supabase.next = {
      data: null,
      error: { message: 'invalid', details: 'rx_team_commits reads 0 to 100 ids', code: '22023' }
    };
    expect(await rejection(client.commits(acme, []))).toMatchObject({
      code: 'invalid',
      message: 'rx_team_commits reads 0 to 100 ids'
    });
    supabase.next = { data: null, error: { message: 'Could not find the function', code: 'PGRST202' } };
    expect(await rejection(client.records(acme))).toMatchObject({ code: 'internal', details: { code: 'PGRST202' } });
  });
});
