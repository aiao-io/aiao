// @vitest-environment node
/**
 * Supabase 业务表的列名就是实体的属性名：属性上的 `columnName` 只管本地库。
 *
 * 推送载荷按属性名带值（本地变更日志记的就是属性名），`rx_mutations` 按同名列落库。远端列照 `columnName` 起名时，
 * 表里没有这个属性名的列，新增与修改都整批拒绝，报错说出是哪张表的哪一列。文档「声明业务表分区」据此要求列名用属性名。
 *
 * 在 PGlite 上装真实的参考 SQL，以 `authenticated` 身份调用；Supabase 托管对象用最小桩代替。
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';

const sqlFile = (path: string): string =>
  readFileSync(new URL(`../../../../docker/sql/${path}`, import.meta.url), 'utf8');

const stubs = `
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT '00000000-0000-4000-8000-0000000000a1'::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated' $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE SCHEMA realtime;
  CREATE TABLE realtime.messages (topic text, extension text, payload jsonb);
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
`;

/** 同一个实体属性 `tenantId` 的两种远端列名：按属性名、按 `columnName` */
const tables = `
  CREATE TABLE public.by_property (id text PRIMARY KEY, title text, "tenantId" text);
  CREATE TABLE public.by_column_name (id text PRIMARY KEY, title text, tenant_id text);
  SELECT public.rx_enable_sync_for_table('by_property', 'public', 'ByProperty');
  SELECT public.rx_enable_sync_for_table('by_column_name', 'public', 'ByColumnName');
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.by_property, public.by_column_name TO authenticated;
`;

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(stubs);
  for (const path of ['01-rx-system-tables.sql', '02-rx-sync-functions.sql', '04-rx-utils-functions.sql']) {
    await db.exec(sqlFile(path));
  }
  await db.exec(tables);
}, 120_000);

afterAll(() => db.close());

let localId = 0;

/** 以登录用户身份推一条变更，载荷的键是属性名，与适配器发出的一致 */
const push = (table: string, entity: string, type: 'INSERT' | 'UPDATE', tenantId: string) => {
  const row = { id: 'a', title: '标题', tenantId };
  const groups = JSON.stringify([{ schema: 'public', table, data: [row] }]);
  const { id: entityId, ...patch } = row;
  const changes = JSON.stringify([
    {
      namespace: 'public',
      entity,
      schema: 'public',
      table,
      entityId,
      type,
      patch,
      branchId: 'main',
      clientId: 'device-1',
      localId: ++localId,
      createdAt: new Date().toISOString()
    }
  ]);
  const target = type === 'INSERT' ? 'p_upserts' : 'p_updates';
  return db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query(
      `SELECT public.rx_mutations(
         ${target} => $1::jsonb, p_changes => $2::jsonb, p_skip_sync => true, p_receipts => true
       )`,
      [groups, changes]
    );
  });
};

it(
  '远端列名用属性名才收得到值；照 columnName 起名时，新增与修改都整批拒绝，说出是哪一列',
  { timeout: 60_000 },
  async () => {
    await push('by_property', 'ByProperty', 'INSERT', 't1');
    await push('by_property', 'ByProperty', 'UPDATE', 't2');
    expect((await db.query('SELECT title, "tenantId" FROM public.by_property')).rows).toEqual([
      { title: '标题', tenantId: 't2' }
    ]);

    for (const type of ['INSERT', 'UPDATE'] as const) {
      await expect(push('by_column_name', 'ByColumnName', type, 't1')).rejects.toMatchObject({
        code: 'RX002',
        message: expect.stringContaining('(unknown_column): public.by_column_name."tenantId"')
      });
    }
    expect((await db.query('SELECT * FROM public.by_column_name')).rows).toEqual([]);
  }
);
