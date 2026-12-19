import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emailConfirmation,
  fixtureService,
  publishedCatalogRepair,
  teamAfterDeployed
  // @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
} from '../scripts/e2e-fixtures.mjs';

/**
 * 全栈用例的夹具服务（`scripts/e2e-fixtures.mjs`）里与「部署的那一个工作台」有关的部分（ADMIN-US-282、ADMIN-US-286 的用例依赖它）：
 * - `?deployed=1` 让一个测试工作台成为栈上部署的那一个（商品只发布它的、用户下的订单落进它）。只有本机隔离栈给出接管用的连接；
 *   已部署目标不给，夹具拒绝，不接管真实部署的工作台。一个栈上同时只有一轮用例能接管（会话级咨询锁）。
 * - 接管之后与清理之后，公开投影按差集回到「部署的工作台主干上公开的商品」（与迁移 202612130282 的安装即修复同一组语句）；
 *   清理先把本轮团队的商品从公开投影撤下，不依赖清理时哪个测试团队恰好排第一。
 * - 已部署目标新建的团队标识排在部署的工作台之后；邮箱验证的夹具经迁移所有者改认证服务的用户表。
 */

interface Query {
  sql: string;
  values?: unknown[];
}
/** 假的连接：按 SQL 的开头给出结果，记下每一条查询。 */
function fakeClient(answers: { locked?: boolean; catalog?: boolean; first?: string | null } = {}) {
  const queries: Query[] = [];
  const client = {
    queries,
    released: 0,
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values });
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: answers.locked ?? true }] };
      if (sql.includes('to_regclass')) return { rows: [{ present: answers.catalog ?? true }] };
      if (sql.includes('FROM admin_private.workspaces'))
        return { rows: answers.first === null ? [] : [{ team_id: answers.first ?? 'admin-template-local' }] };
      return { rows: [], rowCount: 0 };
    }),
    on: vi.fn(),
    release: vi.fn(() => {
      client.released++;
    })
  };
  return client;
}
type FakeClient = ReturnType<typeof fakeClient>;
const poolOf = (client: FakeClient) => ({ connect: vi.fn(async () => client), query: client.query });

function fakeAuth() {
  return {
    auth: {
      admin: {
        createUser: vi.fn(async () => ({ data: { user: { id: randomUUID() } }, error: null })),
        generateLink: vi.fn(async () => ({ data: { properties: { email_otp: '123456' } }, error: null })),
        deleteUser: vi.fn(async () => ({ error: null }))
      }
    }
  };
}
function service(extra: Record<string, unknown> = {}) {
  const auth = fakeAuth();
  const repository = { initialize: vi.fn(async () => undefined) };
  const fixtures = fixtureService({
    auth,
    repository,
    commandBase: 'http://127.0.0.1:1',
    schema: { schemaVersion: 1, entities: [] },
    supabaseUrl: 'http://127.0.0.1:2',
    supabaseKey: 'anon',
    accessToken: async () => 'token',
    ...extra
  });
  return { fixtures, auth, repository };
}
/** 一组 SQL 的空白归一（比对迁移里的同一组语句）。 */
const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const index = (client: FakeClient, needle: string) => client.queries.findIndex(query => query.sql.includes(needle));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200 }))
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('`?deployed=1`：接管栈上部署的那一个工作台', () => {
  it('没有给出接管用的连接（已部署目标）：拒绝，不建账号也不建工作台', async () => {
    const { fixtures, auth, repository } = service();
    await expect(fixtures.roles('/__roles?deployed=1')).rejects.toThrow(/not available on this stack/);
    expect(auth.auth.admin.createUser).not.toHaveBeenCalled();
    expect(repository.initialize).not.toHaveBeenCalled();
  });

  it('本机隔离栈：先取得整个栈的接管锁，工作台排在最前，建好之后公开投影按差集对齐到它', async () => {
    const client = fakeClient();
    const { fixtures, repository } = service({ deployedTakeover: poolOf(client) });
    const result = await fixtures.roles('/__roles?deployed=1&protection=none');
    expect(result.workbench.teamId).toMatch(/^0000-deployed-\d{13}$/);
    expect(repository.initialize).toHaveBeenCalledWith(expect.objectContaining({ teamId: result.workbench.teamId }));
    expect(index(client, 'pg_try_advisory_lock')).toBe(0);
    const repair = publishedCatalogRepair.map((sql: string) => index(client, sql));
    expect(repair.every((at: number) => at > 0)).toBe(true);
    expect(index(client, 'BEGIN')).toBeLessThan(repair[0]);
    expect(index(client, 'COMMIT')).toBeGreaterThan(repair[1]);
    // 对齐在持有接管锁的连接上做；这条连接一直持有，到清理时才释放
    expect(client.released).toBe(0);
  });

  it('同一个栈上另一轮用例已持有接管锁：拒绝，不建账号', async () => {
    const client = fakeClient({ locked: false });
    const { fixtures, auth } = service({ deployedTakeover: poolOf(client) });
    await expect(fixtures.roles('/__roles?deployed=1')).rejects.toThrow(/Another e2e run/);
    expect(auth.auth.admin.createUser).not.toHaveBeenCalled();
    expect(client.released).toBe(1);
  });

  it('修复语句与迁移 202612130282 末尾的安装即修复逐字相同（空白归一）', () => {
    const migration = squash(
      readFileSync(new URL('../../../supabase/migrations/202612130282_public_catalog.sql', import.meta.url), 'utf8')
    );
    expect(publishedCatalogRepair).toHaveLength(2);
    for (const sql of publishedCatalogRepair as string[]) expect(migration).toContain(`${squash(sql)};`);
  });
});

describe('清理（removeRows）', () => {
  it('先把本轮团队主干上的商品从公开投影撤下再删主干记录，删完再对齐一次公开投影，随后释放接管锁', async () => {
    const lock = fakeClient();
    const { fixtures } = service({ deployedTakeover: poolOf(lock) });
    const { workbench } = await fixtures.roles('/__roles?deployed=1');
    const cleanup = fakeClient();
    await fixtures.removeRows(poolOf(cleanup));
    const unpublish = index(cleanup, 'DELETE FROM public.published_catalog_items p USING public.shared_records s');
    expect(unpublish).toBeGreaterThan(index(cleanup, 'BEGIN'));
    expect(unpublish).toBeLessThan(index(cleanup, 'DELETE FROM public.shared_records'));
    expect(cleanup.queries[unpublish].values).toEqual([[workbench.teamId]]);
    const repair = publishedCatalogRepair.map((sql: string) =>
      cleanup.queries.findLastIndex(query => query.sql === sql)
    );
    expect(repair[0]).toBeGreaterThan(index(cleanup, 'DELETE FROM admin_private.workspaces'));
    expect(index(cleanup, 'COMMIT')).toBeGreaterThan(repair[1]);
    // ADMIN-US-290 阶段 A：成员表的镜像在团队私有频道 rx:team:<团队> 上发的成员变动广播随团队一起删
    const teamTopics = cleanup.queries.find(
      query => query.sql.startsWith('DELETE FROM realtime.messages') && query.sql.includes("'rx:team:'")
    );
    expect(teamTopics?.values).toEqual([[workbench.teamId]]);
    expect(cleanup.queries.indexOf(teamTopics as Query)).toBeLessThan(index(cleanup, 'COMMIT'));
    expect(lock.queries.at(-1)?.sql).toContain('pg_advisory_unlock');
    expect(lock.released).toBe(1);
  });

  it('没有接管过（已部署目标）：同样先撤本轮团队的商品、删完再对齐，没有接管锁要释放', async () => {
    const { fixtures } = service();
    await fixtures.roles('/__roles');
    const cleanup = fakeClient();
    await fixtures.removeRows(poolOf(cleanup));
    expect(index(cleanup, 'DELETE FROM public.published_catalog_items p USING')).toBeGreaterThan(0);
    for (const sql of publishedCatalogRepair as string[])
      expect(index(cleanup, sql)).toBeGreaterThan(index(cleanup, 'DELETE FROM admin_private.workspaces'));
    expect(index(cleanup, 'pg_advisory_unlock')).toBe(-1);
  });

  it('库里还没有公开投影（202612130282 之前的版本）：只删团队的行', async () => {
    const { fixtures } = service();
    await fixtures.roles('/__roles');
    const cleanup = fakeClient({ catalog: false });
    await fixtures.removeRows(poolOf(cleanup));
    expect(index(cleanup, 'published_catalog_items p')).toBe(-1);
    expect(index(cleanup, 'DELETE FROM admin_private.workspaces')).toBeGreaterThan(0);
    expect(index(cleanup, 'COMMIT')).toBeGreaterThan(0);
  });
});

describe('已部署目标', () => {
  it('新团队的标识取自 teamId：角色夹具与旧夹具的主工作区都用它', async () => {
    const teamId = vi.fn(async () => `admin-template-local-e2e-${randomUUID()}`);
    const { fixtures, repository } = service({ teamId });
    const roles = await fixtures.roles('/__roles');
    const old = await fixtures.fixture('/__fixture');
    expect(roles.workbench.teamId).toMatch(/^admin-template-local-e2e-/);
    expect(old.teamId).toMatch(/^admin-template-local-e2e-/);
    expect(teamId).toHaveBeenCalledTimes(2);
    expect(repository.initialize).toHaveBeenCalledWith(expect.objectContaining({ teamId: roles.workbench.teamId }));
  });

  it('teamAfterDeployed：标识以部署的工作台的团队标识开头，按码点排在它之后；库里还没有工作区时是随机 UUID', async () => {
    const first = 'admin-template-local';
    const after = await teamAfterDeployed(poolOf(fakeClient({ first })));
    expect(after.startsWith(`${first}-e2e-`)).toBe(true);
    expect(Buffer.compare(Buffer.from(after), Buffer.from(first))).toBe(1);
    expect(await teamAfterDeployed(poolOf(fakeClient({ first: null })))).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });

  // ADMIN-US-290 阶段 A 复核：工作区建出时镜像到 rx_team.teams，团队标识受平台约束 teams_topic_safe（字母、数字、下划线与连字符，
  // 至多 64 个字符）。部署的团队标识再长（合法的上限是 64 个字符），派生的标识也要合法、按码点排在它之后，每次不同
  it('teamAfterDeployed：部署的团队标识很长（直到 64 个字符、末尾是码点最大的 z）时，派生的标识仍合法、排在它之后、每次不同', async () => {
    const valid = /^[A-Za-z0-9_-]{1,64}$/;
    const firsts = [
      'a'.repeat(23),
      'a'.repeat(24),
      'b'.repeat(43),
      'c'.repeat(44),
      'Team_ID-'.repeat(8),
      `${'x'.repeat(42)}${'z'.repeat(22)}`,
      `${'0'.repeat(40)}z${'-'.repeat(23)}`
    ];
    for (const first of firsts) {
      expect(first, first).toMatch(valid);
      const [one, two] = await Promise.all([
        teamAfterDeployed(poolOf(fakeClient({ first }))),
        teamAfterDeployed(poolOf(fakeClient({ first })))
      ]);
      expect(one, first).toMatch(valid);
      expect(Buffer.compare(Buffer.from(one), Buffer.from(first)), first).toBe(1);
      expect(one, first).not.toBe(two);
    }
  });

  it('emailConfirmation：经迁移所有者改认证服务的用户表（GoTrue 的管理接口不能撤销确认）', async () => {
    const client = fakeClient();
    const id = randomUUID();
    await emailConfirmation(poolOf(client))(id, false);
    expect(client.queries).toEqual([
      {
        sql: 'UPDATE auth.users SET email_confirmed_at = CASE WHEN $2 THEN now() END WHERE id = $1',
        values: [id, false]
      }
    ]);
  });
});
