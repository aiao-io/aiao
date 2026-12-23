/**
 * 在真实 PostgreSQL 上验本包的构建产物（US-916 AC#1、#2），Nx 目标 `supabase-dev:test-postgres`。容器跑完无论成败都删掉。
 *
 * 1. 幂等初始化：在一个「共享库」容器上建两张带唯一约束的表与一个 NOLOGIN 角色，按稳定键初始化（`ensureRows` 加
 *    `rolePasswordStatement`）连续执行两次、再同时启动两个；行数不变、没有重复；改过的预置行重跑后保持；服务角色能用口令登录；
 * 2. 一次性隔离栈：`runIsolatedStack` 起一个新的 postgres 容器 → 装迁移 → 验收 → 删除；另跑一次迁移失败的路径。两条路径跑完
 *    容器与匿名卷都不在了，「共享库」里的数据不受影响。
 * 失败时退出码非 0。
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { runIsolatedStack } from '../dist/index.js';
import { ensureRows, rolePasswordStatement, withBootstrapLock } from '../dist/sql.js';

const run = promisify(execFile);
const image = 'postgres:18-alpine';
const id = `aiao-dev-${randomUUID().slice(0, 8)}`;
const docker = (...args) => run('docker', args, { maxBuffer: 16 * 1024 * 1024 });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = [];
function check(label, pass, detail = '') {
  checks.push({ label, pass });
  console.info(`${pass ? '✓' : '✗'} ${label}${detail ? `（${detail}）` : ''}`);
}

/** 起一个 postgres 容器（带匿名数据卷），等它经 TCP 可连，返回连接串。 */
async function startPostgres(name) {
  await docker('run', '-d', '--name', name, '-e', 'POSTGRES_PASSWORD=postgres', '-p', '127.0.0.1::5432', image);
  const { stdout } = await docker('port', name, '5432/tcp');
  const url = `postgres://postgres:postgres@127.0.0.1:${stdout.trim().split('\n')[0].split(':').at(-1)}/postgres`;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const client = new pg.Client(url);
    const ready = await client.connect().then(
      () => client.query('select 1').then(() => true),
      () => false
    );
    await client.end().catch(() => undefined);
    if (ready) return url;
    await sleep(500);
  }
  throw new Error(`${name} 在 60 秒内没有就绪`);
}
const psql = (name, sql) => docker('exec', name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-c', sql);
/** 容器与它的匿名卷是否都已删掉。 */
async function gone(name, volumes) {
  const { stdout: containers } = await docker('ps', '-a', '--filter', `name=^${name}$`, '--format', '{{.Names}}');
  const { stdout: left } = await docker('volume', 'ls', '--format', '{{.Name}}');
  return containers.trim() === '' && volumes.every(volume => !left.split('\n').includes(volume));
}
const volumesOf = async name =>
  (await docker('inspect', name, '--format', '{{range .Mounts}}{{.Name}} {{end}}')).stdout
    .trim()
    .split(' ')
    .filter(Boolean);

const schema = `
  CREATE SCHEMA app;
  CREATE TABLE app.accounts (email text PRIMARY KEY, role text NOT NULL);
  CREATE TABLE app.spaces (team_id text NOT NULL, app_id text NOT NULL, name text NOT NULL, UNIQUE (team_id, app_id));
  CREATE ROLE app_service NOLOGIN;`;
const accounts = [
  { email: 'owner@example.local', role: 'admin' },
  { email: 'editor@example.local', role: 'editor' },
  { email: 'viewer@example.local', role: 'viewer' }
];
const spaces = [{ team_id: 'local', app_id: 'assets', name: '本地工作台' }];

/** 稳定键初始化：账号、工作台与服务角色口令；全部幂等，并发启动时经咨询锁串行。 */
async function bootstrap(url) {
  const client = new pg.Client(url);
  await client.connect();
  try {
    return await withBootstrapLock(client, 'aiao-dev-bootstrap', async () => {
      const inserted =
        (await ensureRows(client, { table: 'app.accounts', key: ['email'], rows: accounts })) +
        (await ensureRows(client, { table: 'app.spaces', key: ['team_id', 'app_id'], rows: spaces }));
      await client.query(await rolePasswordStatement('app_service', 'service-password'));
      return inserted;
    });
  } finally {
    await client.end();
  }
}

async function idempotentBootstrap(name) {
  const url = await startPostgres(name);
  await psql(name, schema);
  const counts = async () => {
    const client = new pg.Client(url);
    await client.connect();
    const { rows } = await client.query(
      'SELECT (SELECT count(*) FROM app.accounts)::int AS accounts, (SELECT count(*) FROM app.spaces)::int AS spaces'
    );
    await client.end();
    return rows[0];
  };
  const first = await bootstrap(url);
  const second = await bootstrap(url);
  const concurrent = await Promise.all([bootstrap(url), bootstrap(url)]);
  const afterRuns = await counts();
  check(
    'AC#1 连续两次与同时两个初始化：只有第一次插入，没有重复记录',
    first === 4 &&
      second === 0 &&
      concurrent.every(count => count === 0) &&
      afterRuns.accounts === 3 &&
      afterRuns.spaces === 1,
    `插入 ${first}/${second}/${concurrent.join('+')}，账号 ${afterRuns.accounts}、工作台 ${afterRuns.spaces}`
  );
  await psql(name, "UPDATE app.accounts SET role = 'reviewer' WHERE email = 'viewer@example.local'");
  await bootstrap(url);
  const { stdout } = await psql(name, "SELECT role FROM app.accounts WHERE email = 'viewer@example.local'");
  check('AC#1 修改已预置的数据后重跑，修改被保留', stdout.includes('reviewer'));
  const service = new pg.Client(url.replace('postgres:postgres@', 'app_service:service-password@'));
  const login = await service.connect().then(
    () => service.query('SELECT current_user').then(({ rows }) => rows[0].current_user === 'app_service'),
    () => false
  );
  await service.end().catch(() => undefined);
  check('AC#1 服务角色以 SCRAM 校验值设的口令登录', login);
  return url;
}

async function isolatedStack(label, migration) {
  const name = `${id}-${label}`;
  let url;
  let volumes = [];
  const result = await runIsolatedStack({
    up: async () => {
      url = await startPostgres(name);
      volumes = await volumesOf(name);
    },
    down: async () => {
      await docker('rm', '-f', '-v', name);
    },
    steps: [
      { name: 'install', required: true, run: async () => void (await psql(name, migration)) },
      {
        name: 'accept',
        run: async () => {
          const client = new pg.Client(url);
          await client.connect();
          await client.query('SELECT count(*) FROM app.orders');
          await client.end();
        }
      }
    ]
  });
  return { result, clean: await gone(name, volumes), volumes };
}

const shared = `${id}-shared`;
try {
  const sharedUrl = await idempotentBootstrap(shared);
  const ok = await isolatedStack('ok', 'CREATE SCHEMA app; CREATE TABLE app.orders (id int PRIMARY KEY);');
  check('AC#2 成功路径：起栈 → 装迁移 → 验收通过', ok.result.ok, ok.result.failures.join('; '));
  check('AC#2 成功路径跑完即删：容器与匿名卷都不在了', ok.clean, `卷 ${ok.volumes.length} 个`);
  const failed = await isolatedStack('broken', 'CREATE SCHEMA app; CREATE TABLE app.orders (id int PRIMARY KEY');
  check(
    'AC#2 迁移失败路径：报出 install 失败，验收不再执行',
    !failed.result.ok && failed.result.failures.length === 1 && failed.result.failures[0].startsWith('install:')
  );
  check('AC#2 迁移失败路径同样删栈：容器与匿名卷都不在了', failed.clean);
  const client = new pg.Client(sharedUrl);
  await client.connect();
  const { rows } = await client.query("SELECT role FROM app.accounts WHERE email = 'viewer@example.local'");
  await client.end();
  check('AC#2 共享库不受影响', rows[0]?.role === 'reviewer');
} finally {
  await docker('rm', '-f', '-v', shared).catch(() => undefined);
}
const failedChecks = checks.filter(item => !item.pass);
console.info(`${checks.length - failedChecks.length}/${checks.length} checks passed`);
if (failedChecks.length) process.exit(1);
