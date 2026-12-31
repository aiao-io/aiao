import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemaManifest } from '../model.js';
import { parseSchemaManifest } from '../schema.js';
import { CollaborationRepository } from './repository.js';
import { withShop } from './shop-application.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 全栈用例的夹具服务带着商城的扩展（`shop/fixtures.mjs`）接管「部署的那一个工作台」（`/__roles?deployed=1`，ADMIN-US-282、ADMIN-US-286 的
 * 用例依赖它）与清理，在装着商城的临时库上：栈上原来部署的工作台有一件公开商品，两轮用例先后接管，再清理。
 * - 后一轮接管时，前一轮测试团队的公开商品撤下；同一个栈上另一轮用例（另一个夹具服务）接管被拒。
 * - 清理之后测试团队的行与公开商品都不在，公开投影回到原来部署的那个工作台的商品，接管锁释放，别的用例又能接管。
 * 夹具经 PostgREST 调的成员与邀请 RPC 在这里不存在（ADMIN-US-290 阶段 M；fetch 换成成功的回执，邀请的回执带一个服务端令牌）：只看工作台与
 * 公开投影。
 */
let db: TestDatabase;
let repository: CollaborationRepository;
let schema: SchemaManifest;
const owner = { id: randomUUID(), email: 'e2e-fixtures-owner@example.test', verified: true };
/** 栈上原来部署的那一个工作台（标识与本地预演的部署相同，排在测试团队 `0000-deployed-…` 之后）。 */
const real = { teamId: 'admin-template-local', appId: 'assets' };
const realItem = randomUUID();

/** 主干上的一件商品，等同于一次合并的结果（发布触发器随之更新公开投影）。 */
async function put(workspace: { teamId: string; appId: string }, id: string, visibility: 'public' | 'internal') {
  await db.pool.query(
    `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
     VALUES ($1, $2, 'catalog', 'CatalogItem', $3, $4)
     ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
    [
      workspace.teamId,
      workspace.appId,
      id,
      JSON.stringify({ name: `商品-${id.slice(0, 8)}`, category: '家居', price: 9, cost: 1, visibility })
    ]
  );
}
const published = async () =>
  (await db.pool.query<{ id: string }>('SELECT id::text FROM public.published_catalog_items ORDER BY id')).rows.map(
    row => row.id
  );
const advisoryLocks = async () =>
  Number((await db.pool.query("SELECT count(*) AS n FROM pg_catalog.pg_locks WHERE locktype = 'advisory'")).rows[0].n);

/** 本用例用到的夹具服务的那几处（`roles` 交回的工作台、本轮建的团队与清理）。 */
interface FixtureRun {
  roles(url: string): Promise<{ workbench: { teamId: string; appId: string } }>;
  readonly teams: readonly string[];
  removeRows(pool: Pool): Promise<void>;
}

/**
 * 夹具服务（纯 JS 的 Node 脚本，没有类型声明）：按地址动态导入，与 `role-consistency.spec.ts` 导入开发种子相同，不把脚本及其导入的
 * 包外文件拉进类型检查。
 */
const { fixtureService } = (await import(new URL('../../scripts/e2e-fixtures.mjs', import.meta.url).href)) as {
  fixtureService: (options: Record<string, unknown>) => FixtureRun;
};
const { default: extension } = (await import(new URL('../../shop/fixtures.mjs', import.meta.url).href)) as {
  default: unknown;
};

function service(): FixtureRun {
  return fixtureService({
    auth: {
      auth: {
        admin: {
          createUser: async ({ email }: { email: string }) => ({
            data: { user: { id: randomUUID(), email } },
            error: null
          }),
          generateLink: async () => ({ data: { properties: { email_otp: '123456' } }, error: null }),
          deleteUser: async () => ({ error: null })
        }
      }
    },
    repository,
    schema,
    supabaseUrl: 'http://127.0.0.1:2',
    supabaseKey: 'anon',
    accessToken: async () => 'token',
    deployedTakeover: db.pool,
    extension
  });
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-e2e-fixtures', poolSize: 8, installOptions: withShop });
  await registerUsers(db, [owner]);
  schema = parseSchemaManifest(
    JSON.parse(await readFile(new URL('../../tests/fixtures/collaboration-schema.json', import.meta.url), 'utf8'))
  );
  repository = new CollaborationRepository(db.pool);
  await repository.initialize({ ...real, name: '本地预演团队', bootstrapKey: randomUUID(), admin: owner, schema });
  await put(real, realItem, 'public');
}, 180_000);
afterAll(async () => {
  await db?.stop();
});
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      input.endsWith('/rpc/rx_team_invite') ?
        new Response(JSON.stringify({ invitationId: randomUUID(), version: 1, token: randomUUID() }), { status: 200 })
      : new Response('{}', { status: 200 })
    )
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('接管部署的工作台与清理（e2e-fixtures.mjs 加上商城的扩展）', () => {
  it('原来部署的工作台的公开商品在投影里', async () => {
    expect(await published()).toEqual([realItem]);
  });

  it('两轮接管：后一轮接管时前一轮的公开商品撤下；另一个夹具服务被拒；清理之后投影回到原来部署的工作台，接管锁释放', async () => {
    const run = service();
    const first = await run.roles('/__roles?deployed=1&protection=none');
    // 测试团队排在最前：原来部署的工作台的商品随之撤下
    expect(await published()).toEqual([]);
    const lampFirst = randomUUID();
    await put(first.workbench, lampFirst, 'public');
    expect(await published()).toEqual([lampFirst]);
    const second = await run.roles('/__roles?deployed=1&protection=none');
    expect(second.workbench.teamId < first.workbench.teamId).toBe(true);
    expect(await published()).toEqual([]);
    const lampSecond = randomUUID();
    await put(second.workbench, lampSecond, 'public');
    await put(second.workbench, randomUUID(), 'internal');
    expect(await published()).toEqual([lampSecond]);
    expect(await advisoryLocks()).toBe(1);

    // 同一个栈上的另一轮用例：接管被拒，不建工作台
    const other = service();
    await expect(other.roles('/__roles?deployed=1')).rejects.toThrow(/Another e2e run/);
    expect(other.teams).toEqual([]);

    await run.removeRows(db.pool);
    expect(await published()).toEqual([realItem]);
    const left = await db.pool.query('SELECT 1 FROM admin_private.workspaces WHERE team_id = ANY($1::text[])', [
      [first.workbench.teamId, second.workbench.teamId]
    ]);
    expect(left.rowCount).toBe(0);
    expect(await advisoryLocks()).toBe(0);

    // 锁已释放：另一轮用例可以接管，清理之后同样回到原来部署的工作台
    const third = await other.roles('/__roles?deployed=1');
    await put(third.workbench, randomUUID(), 'public');
    await other.removeRows(db.pool);
    expect(await published()).toEqual([realItem]);
    expect(await advisoryLocks()).toBe(0);
  });
});
