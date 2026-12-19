import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import pg from 'pg';
import type { Identity } from '../src/model.js';
import { rolePresets } from '../src/roles.js';
import { parseSchemaManifest } from '../src/schema.js';
import { CollaborationRepository } from '../src/server/repository.js';
import { postgresImage, registerUsers, type TestDatabase } from '../src/server/test-database.testing.js';
import { percentile, round, type Role } from './append-lock-stats.js';
import {
  asUser,
  cartRowId,
  operation,
  person,
  preludeOf,
  prepare,
  pushCart,
  type Account,
  type Session,
  type Stack,
  type Workspace
} from './append-lock-workload.js';

/**
 * 全库咨询锁基准的一次性栈：在 {@link TestDatabase}（集成用例同一个镜像、同一份安装清单）上建部署的工作台、上架商品、登记各角色的
 * 账号，并记下运行环境。
 */
const run = promisify(execFile);

/** 商品的件数：结算与购物车用的、发布者轮流改价的。 */
export interface Catalog {
  readonly stable: number;
  readonly published: number;
  readonly publishItems: number;
}

/** 以登录用户开一个临时会话（准备数据用）。 */
async function withSession<T>(db: TestDatabase, who: Identity, work: (session: Session) => Promise<T>): Promise<T> {
  const client = new pg.Client({ ...db.connection, user: 'postgres' });
  await client.connect();
  try {
    return await work({ client, prelude: preludeOf(client, who) });
  } finally {
    await client.end();
  }
}

/** 普通用户：登记账号、取购物车密钥；购物车客户端另放进三件商品（之后的推送改它们）。 */
async function shopper(db: TestDatabase, stack: Pick<Stack, 'stable'>, role: Role, index: number): Promise<Account> {
  const who = person(`bench-${role}-${index}`);
  await registerUsers(db, [who]);
  return withSession(db, who, async session => {
    const [row] = await asUser(session, 'SELECT public.storefront_cart_key() AS key', []);
    const account = { who, key: String(row['key']) };
    if (role !== 'cart') return account;
    const inserts = stack.stable
      .slice(0, 3)
      .map(product => ({ id: cartRowId(account.key, product.id), productId: product.id, quantity: 1 }));
    await pushCart({ ...session, account, clientId: `bench-seed-${who.id.slice(0, 8)}`, localId: 0 }, { inserts });
    return account;
  });
}

/** 成员：登记账号、经邀请以编辑者加入部署的工作台。 */
async function member(
  db: TestDatabase,
  repository: CollaborationRepository,
  admin: Identity,
  workspace: Workspace,
  index: number
): Promise<Account> {
  const who = person(`bench-member-${index}`);
  await registerUsers(db, [who]);
  const id = randomUUID();
  const invite = {
    type: 'invite',
    id,
    email: who.email,
    permissions: rolePresets.editor,
    tokenHash: `t-${id}`,
    expiresAt: Date.now() + 3600000,
    expectedVersion: 0
  };
  await operation(repository, admin, workspace, invite);
  await operation(repository, who, workspace, { type: 'accept_invite', id, tokenHash: `t-${id}` });
  return { who, key: '' };
}

/** 一次合并上架全部商品（都公开），之后公开投影里有它们的售价。 */
async function seedCatalog(stack: Stack, repository: CollaborationRepository): Promise<void> {
  const row = (name: string, price: number) => ({
    entity: 'CatalogItem',
    fields: { name, category: '基准', price, visibility: 'public' }
  });
  const prepared = await prepare(stack.db.pool, repository, stack, records => ({
    ...records,
    ...Object.fromEntries(stack.stable.map((product, index) => [product.id, row(`结算商品 ${index}`, product.price)])),
    ...Object.fromEntries(stack.published.map((id, index) => [id, row(`发布商品 ${index}`, 100)]))
  }));
  await operation(repository, stack.admin, stack.workspace, { type: 'merge', ...prepared });
  const { rows } = await stack.db.pool.query<{ n: string }>('SELECT count(*) AS n FROM public.published_catalog_items');
  const expected = stack.stable.length + stack.published.length;
  if (Number(rows[0].n) !== expected) throw new Error(`公开投影里有 ${rows[0].n} 件商品，应有 ${expected} 件`);
}

/**
 * 建部署的工作台（团队标识以 0 开头，排序第一）、无需审核、上架商品、按 `needed` 登记各角色的账号；把购物车每分钟写入次数、
 * 待处理订单数与 24 小时下单次数的上限调到足够大，闭环客户端不被按账号的限流挡住。
 */
export async function prepareStack(db: TestDatabase, catalog: Catalog, needed: Record<Role, number>): Promise<Stack> {
  const admin = person('bench-admin');
  await registerUsers(db, [admin]);
  await db.pool.query('UPDATE admin_private.cart_limits SET max_writes_per_minute = 1000000000');
  await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 1000000000, max_daily = 1000000000');
  const schema = parseSchemaManifest(
    JSON.parse(await readFile(new URL('../../../schema/collaboration-schema.json', import.meta.url), 'utf8'))
  );
  const workspace = { teamId: `0${randomUUID().slice(1)}`, appId: 'assets' };
  const repository = new CollaborationRepository(db.pool);
  await repository.initialize({ ...workspace, name: 'append-lock', bootstrapKey: randomUUID(), admin, schema });
  await operation(repository, admin, workspace, { type: 'policy', stages: [], expectedVersion: 1 });
  const keys = await db.pool.query<{ classid: string; objid: string }>(
    `SELECT (pg_catalog.hashtext('rx')::bigint & 4294967295)::text AS classid,
       (pg_catalog.hashtext('rx_change:append')::bigint & 4294967295)::text AS objid`
  );
  const stack: Stack = {
    db,
    admin,
    workspace,
    stable: Array.from({ length: catalog.stable }, (_, index) => ({ id: randomUUID(), price: 10 + index })),
    published: Array.from({ length: catalog.published }, () => randomUUID()),
    publishItems: catalog.publishItems,
    accounts: { cart: [], checkout: [], order: [] },
    lockKey: [keys.rows[0].classid, keys.rows[0].objid],
    publishRound: 0
  };
  await seedCatalog(stack, repository);
  for (const role of ['cart', 'checkout'] as const)
    for (let index = 0; index < needed[role]; index++) stack.accounts[role].push(await shopper(db, stack, role, index));
  for (let index = 0; index < needed.order; index++)
    stack.accounts.order.push(await member(db, repository, admin, workspace, index));
  return stack;
}

/** 一条连接上连续执行 `count` 次，返回每次耗时的中位数与 p95（毫秒）。 */
async function probeLatency(client: pg.Client, sql: string, count: number) {
  const latencies: number[] = [];
  for (let index = 0; index < count; index++) {
    const start = performance.now();
    await client.query(sql);
    latencies.push(performance.now() - start);
  }
  return { p50: round(percentile(latencies, 0.5), 2), p95: round(percentile(latencies, 0.95), 2) };
}

/** 运行环境：宿主、Docker、库的版本与设置，以及一次往返与一次只写一行的提交（含 WAL 落盘）的耗时。 */
export async function environment(db: TestDatabase) {
  const [info, nproc, commit] = await Promise.all([
    run('docker', ['info', '--format', '{{.NCPU}}|{{.MemTotal}}|{{.ServerVersion}}|{{.OperatingSystem}}']),
    run('docker', ['exec', db.container, 'nproc']),
    run('git', ['rev-parse', 'HEAD'])
  ]);
  const [dockerCpus, dockerMemory, dockerVersion, dockerOs] = info.stdout.trim().split('|');
  const names = ['max_connections', 'shared_buffers', 'synchronous_commit', 'fsync', 'wal_sync_method', 'commit_delay'];
  const settings = await db.pool.query<{ name: string; setting: string; unit: string | null }>(
    'SELECT name, setting, unit FROM pg_catalog.pg_settings WHERE name = ANY($1) ORDER BY name',
    [names]
  );
  const version = await db.pool.query<{ server_version: string }>('SHOW server_version');
  const probes = await db.asSuperuser(async client => {
    await client.query('CREATE TABLE public.bench_commit_probe (id bigserial PRIMARY KEY)');
    const roundTripMs = await probeLatency(client, 'SELECT 1', 200);
    const commitMs = await probeLatency(client, 'INSERT INTO public.bench_commit_probe DEFAULT VALUES', 200);
    await client.query('DROP TABLE public.bench_commit_probe');
    return { roundTripMs, commitMs };
  });
  return {
    commit: commit.stdout.trim(),
    host: {
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0].model,
      memoryGiB: round(os.totalmem() / 2 ** 30, 1),
      node: process.version
    },
    docker: {
      version: dockerVersion,
      os: dockerOs,
      cpus: Number(dockerCpus),
      memoryGiB: round(Number(dockerMemory) / 2 ** 30, 1),
      containerCpus: Number(nproc.stdout.trim())
    },
    postgres: {
      image: postgresImage,
      version: version.rows[0].server_version,
      settings: Object.fromEntries(
        settings.rows.map(row => [row.name, [row.setting, row.unit].filter(Boolean).join(' ')])
      )
    },
    probes
  };
}
