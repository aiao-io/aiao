import { createClient } from '@supabase/supabase-js';
import { execFile, spawn } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { parseSchemaManifest } from '../dist/server/schema.js';
import { containerNetwork, startEdgeFunction } from '../dist/server/server/edge-fixture.js';
import { insertLegacyAudit, legacyAuditCleanup } from '../dist/server/server/legacy-audit-fixture.js';
import { rewriteAsLegacyMerge } from '../dist/server/server/legacy-shape-fixture.js';
import { applyMigrations, readMigrations } from '../dist/server/server/migrate.js';
import { CollaborationRepository } from '../dist/server/server/repository.js';
import { servicePasswordStatement, serviceRole } from '../dist/server/server/service-role.js';
import { collaborationService } from '../dist/server/server/start.js';
import { fixtureService } from './e2e-fixtures.mjs';

/**
 * 三端协作 E2E 的测试服务，拓扑与生产一致：命令入口直接连本机隔离 Supabase 栈自己的 PostgreSQL（与 Auth、PostgREST、
 * Realtime 同一个库），浏览器经 PostgREST 读只读投影、经 Realtime 收私有频道的广播与在线状态，命令经命令入口写入。
 * - 命令入口有两种运行模式，由 `ADMIN_E2E_COMMANDS` 显式选择（ADMIN-US-220）：
 *   - `node`（默认）：本进程里的 Node 协作服务；
 *   - `edge`：本机 `supabase/edge-runtime` 容器里的 Edge Function（esbuild 产物，限额同线上），加入隔离栈的 docker 网络直连数据库，
 *     经隔离栈的网关向 Auth 确认邮箱；这时没有任何 Node 协作服务在运行，本进程只托管三端静态页面与测试夹具。
 *   两种模式下入口都以协作专用数据库角色连库（口令每轮随机，由迁移所有者在迁移之后设置），身份按隔离栈的 HS256 共享密钥本地验签。
 * - 迁移、初始化工作区（部署期的初始化步骤）与结束时的清理以迁移所有者（postgres）执行；夹具里的邀请也经命令入口发出。
 * - 隔离栈的数据库端口没有发布到宿主机（docker/docker-compose.ci.yml 共用，不改），这里在本机开一个 TCP 端口，
 *   每个连接经 `docker exec -i <db> nc 127.0.0.1 5432` 原样转发字节：只是传输，不改写任何 SQL。
 * - 每个用例的团队 ID 都是随机 UUID，数据按团队隔离；结束时删除本轮建的全部团队的行与测试账号（夹具见 `e2e-fixtures.mjs`，
 *   与对已部署目标跑的 `deployed-fixtures.mjs` 共用）。
 */
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
function localSupabaseUrl(raw) {
  const url = new URL(raw);
  const port = Number(url.port);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== 'localhost' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new Error(`Supabase CI URL 必须是 localhost 的 HTTP 地址，实际为 ${raw}`);
  return url.origin;
}
const compose = await readFile(path.join(root, 'docker/docker-compose.ci.yml'), 'utf8');
const key = name => {
  const value = compose
    .match(new RegExp(`${name}:\\s*([^\\n]+)`))?.[1]
    .trim()
    .replace(/^['"]|['"]$/g, '');
  if (!value) throw new Error(`Missing fixture ${name}`);
  return value;
};
const supabaseUrl = localSupabaseUrl(
  (await exec('bash', [path.join(root, 'docker/supabase-ci-url.sh')])).stdout.trim()
);
const supabaseKey = key('SUPABASE_ANON_KEY');
const auth = createClient(supabaseUrl, key('SUPABASE_SERVICE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false }
});
const stackId =
  process.env['SUPABASE_CI_ID'] ?? createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 10);
const stackDatabase = `rxdb-supabase-db-${stackId}`;
const stackGateway = `rxdb-supabase-kong-${stackId}`;
const mode = process.env['ADMIN_E2E_COMMANDS'] ?? 'node';
if (mode !== 'node' && mode !== 'edge') throw new Error(`ADMIN_E2E_COMMANDS must be node or edge, got ${mode}`);
/**
 * 本机端口：三端产物、夹具、命令入口与验证页依次占用起始端口之后的六个（默认 8306～8311）。另起一组端口
 * （`ADMIN_E2E_PORT_BASE`，与 `playwright.config.ts` 同一个变量）可以与另一次运行并行，各连自己的一次性栈。
 */
const portBase = Number(process.env['ADMIN_E2E_PORT_BASE'] ?? '8306');
if (!Number.isInteger(portBase)) throw new Error('ADMIN_E2E_PORT_BASE must be an integer port');
const ports = {
  react: portBase,
  angular: portBase + 1,
  vue: portBase + 2,
  fixtures: portBase + 3,
  commands: portBase + 4,
  validation: portBase + 5
};
/**
 * 三端托管的产物，三端都用用例构建（`rxdb-admin-template-{react,angular,vue}:build-e2e`）：多一份由用例按需打开的夹具（登记进工作台的
 * 自定义页面与所需权限的声明，ADMIN-US-242 AC#6），夹具没打开时与正式产物相同。Angular 的产物是 `@angular/build` 的
 * `outputPath` 下的 `browser` 子目录。
 */
const frontendDirectories = {
  react: path.join(root, 'dist/apps/rxdb-admin-template-react-e2e'),
  angular: path.join(root, 'dist/apps/rxdb-admin-template-angular-e2e/browser'),
  vue: path.join(root, 'dist/apps/rxdb-admin-template-vue-e2e')
};
/** ADMIN-US-226 的验证项目（`ADMIN_E2E_VALIDATION=1`）：另开验证页端口托管测试专用页（`dist/validation-page`），不进三端产物。 */
const validation = process.env['ADMIN_E2E_VALIDATION'] === '1';
const origins = [ports.react, ports.angular, ports.vue, ...(validation ? [ports.validation] : [])]
  .map(port => `http://127.0.0.1:${port}`)
  .join(',');
// 产品的数据模式清单：每个测试工作区初始化时登记为第一个数据模式版本，与正式初始化相同
const schema = parseSchemaManifest(
  JSON.parse(await readFile(path.join(root, 'rxdb-admin-template/schema/collaboration-schema.json'), 'utf8'))
);
/**
 * 本机端口到隔离栈数据库的字节转发：每个连接一条 `docker exec -i … nc`，连接结束随之退出。
 * 转发进程各自成组（detached）：Playwright 停服务时向整个进程组发信号，转发进程若同组会先于清理被杀；
 * 本进程退出时它们的标准输入随之关闭，`nc` 收到 EOF 即断开。
 */
function databaseRelay() {
  const relay = net.createServer(socket => {
    const tunnel = spawn('docker', ['exec', '-i', stackDatabase, 'nc', '127.0.0.1', '5432'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: true
    });
    socket.pipe(tunnel.stdin);
    tunnel.stdout.pipe(socket);
    socket.on('error', () => tunnel.stdin.end());
    tunnel.stdin.on('error', () => socket.destroy());
    tunnel.on('exit', () => socket.destroy());
  });
  return new Promise(resolve => relay.listen(0, '127.0.0.1', () => resolve(relay)));
}
/** 隔离栈库的连接串：迁移所有者的口令来自共用的 compose 文件，专用角色的口令每轮随机，都在运行时拼出，不在源码里写死。 */
function databaseUrl(host, port, user, password) {
  const url = new URL(`postgres://${host}:${port}/postgres`);
  url.username = user;
  url.password = password;
  return url.href;
}
/** 以隔离栈的 HS256 共享密钥签一个已登录用户的 access token：夹具经命令入口发邀请时用（与 GoTrue 签发的令牌同形）。 */
function accessToken(account) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: account.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: account.email,
    exp: Math.floor(Date.now() / 1000) + 600
  })}`;
  return `${input}.${createHmac('sha256', key('JWT_SECRET')).update(input).digest('base64url')}`;
}
/** 迁移会通知 PostgREST 重新加载结构缓存；等新的只读投影出现在缓存里再开始用例。 */
async function waitForProjections() {
  const deadline = Date.now() + 30000;
  for (;;) {
    // CI 状态文件只提供本机动态端口，已限制为 localhost 的 HTTP URL。
    // codeql[js/file-access-to-http]
    const response = await fetch(new URL('/rest/v1/admin_workspaces?select=team_id&limit=1', supabaseUrl), {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
    });
    const body = await response.json();
    if (body?.code !== 'PGRST205' && body?.code !== 'PGRST202') return;
    if (Date.now() > deadline) throw new Error(`PostgREST never exposed the projections: ${JSON.stringify(body)}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

const servers = [];
let relay;
let owner;
let service;
let edge;
/** 测试夹具（建账号、工作区与邀请，签验证码，结束时清理）。 */
let fixtures;
/** 命令入口的地址：Node 模式是本进程的协作服务，Edge 模式是函数地址；三端静态服务器把 /collaboration-api 转发到这里。 */
let commandBase;
async function stop() {
  await Promise.allSettled(
    servers.map(
      server =>
        new Promise(resolve => {
          server.close(resolve);
          server.closeAllConnections();
        })
    )
  );
  await fixtures?.removeRows(owner);
  await service?.pool.end().catch(() => undefined);
  await edge?.stop().catch(() => undefined);
  await owner?.end().catch(() => undefined);
  await new Promise(resolve => (relay ? relay.close(resolve) : resolve()));
  // 删测试账号最慢（一轮上百个），放在最后：函数容器与连接都已释放，宽限期用尽也不会留下它们
  await fixtures?.removeUsers();
}
process.once('SIGTERM', () => {
  void stop().finally(() => process.exit());
});
process.once('SIGINT', () => {
  void stop().finally(() => process.exit());
});
try {
  relay = await databaseRelay();
  const relayPort = relay.address().port;
  owner = new pg.Pool({
    connectionString: databaseUrl('127.0.0.1', relayPort, 'postgres', key('POSTGRES_PASSWORD')),
    max: 4
  });
  // 连接池里空闲连接的断开（例如停服务时）只记一行，不让进程在清理之前崩溃
  owner.on('error', error => console.error(`Idle database connection closed: ${error.message}`));
  await applyMigrations(owner);
  // 部署步骤：给协作专用角色设一个本轮随机的口令并允许登录，命令入口只用这个角色连库
  const servicePassword = randomUUID();
  await owner.query(await servicePasswordStatement(servicePassword));
  await waitForProjections();
  if (mode === 'edge') {
    edge = await startEdgeFunction({
      network: await containerNetwork(stackDatabase),
      env: {
        // 函数经隔离栈的网关（docker 网络内）向 Auth 确认邮箱；浏览器拿到的公开地址仍是宿主机上的网关端口
        SUPABASE_URL: `http://${stackGateway}:8000`,
        ADMIN_PUBLIC_SUPABASE_URL: supabaseUrl,
        SUPABASE_ANON_KEY: supabaseKey,
        ADMIN_JWT_SECRET: key('JWT_SECRET'),
        ADMIN_DATABASE_URL: databaseUrl(stackDatabase, 5432, serviceRole, servicePassword),
        ADMIN_ALLOWED_ORIGINS: origins
      }
    });
    commandBase = edge.url;
  } else {
    service = collaborationService(
      {
        SUPABASE_URL: supabaseUrl,
        SUPABASE_ANON_KEY: supabaseKey,
        SUPABASE_JWT_SECRET: key('JWT_SECRET'),
        ADMIN_DATABASE_URL: databaseUrl('127.0.0.1', relayPort, serviceRole, servicePassword),
        ADMIN_ALLOWED_ORIGINS: origins
      }
      // 内部错误由默认的上报器脱敏后写标准错误（ADMIN_ERROR <JSON>），进测试日志
    );
    servers.push(service.server);
    await listen(service.server, ports.commands);
    commandBase = `http://127.0.0.1:${ports.commands}`;
  }
  fixtures = fixtureService({
    auth,
    repository: new CollaborationRepository(owner),
    commandBase,
    schema,
    supabaseUrl,
    supabaseKey,
    accessToken: async account => accessToken(account),
    legacyMerge: (workspace, commitId, source) => rewriteAsLegacyMerge(owner, workspace, commitId, source),
    legacyAudit: async (workspace, events) => {
      const migration = (await readMigrations()).find(item => item.name === '202612060259_audit_log.sql');
      if (!migration) throw new Error('Missing audit migration');
      await insertLegacyAudit(owner, workspace, events, legacyAuditCleanup(migration.sql));
    }
  });
  // 测试夹具：建账号与工作区、签发验证码；两种模式都由本进程提供，命令入口不在这里
  const fixtureServer = createServer((request, response) => fixtures.handle(request, response));
  servers.push(fixtureServer);
  await listen(fixtureServer, ports.fixtures);
  for (const [framework, port] of [
    ['react', ports.react],
    ['angular', ports.angular],
    ['vue', ports.vue]
  ]) {
    const directory = frontendDirectories[framework];
    const server = createServer((request, response) => {
      void serve(request, response, directory);
    });
    servers.push(server);
    await listen(server, port);
  }
  if (validation) {
    const directory = path.join(root, 'rxdb-admin-template/packages/collaboration/dist/validation-page');
    const server = createServer((request, response) => void serve(request, response, directory));
    servers.push(server);
    await listen(server, ports.validation);
  }
  console.info(`Collaboration browser fixtures ready (commands: ${mode} at ${commandBase})`);
} catch (error) {
  console.error(error.message);
  await stop();
  process.exitCode = 1;
}
function listen(server, port) {
  return new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
}
async function serve(request, response, directory) {
  try {
    if (request.url.startsWith('/collaboration-api')) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const upstream = await fetch(`${commandBase}${request.url}`, {
        method: request.method,
        headers: Object.fromEntries(
          Object.entries(request.headers).filter(([key]) => !['host', 'connection', 'content-length'].includes(key))
        ),
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.concat(chunks)
      });
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
        ...(upstream.headers.has('retry-after') ? { 'retry-after': upstream.headers.get('retry-after') } : {})
      });
      response.end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(directory, `.${pathname}`);
    if (!file.startsWith(directory + path.sep) && file !== directory) {
      response.writeHead(403).end();
      return;
    }
    const filename = path.extname(file) ? file : path.join(directory, 'index.html');
    const body = await readFile(filename);
    const mime = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.json': 'application/json',
      '.wasm': 'application/wasm',
      '.svg': 'image/svg+xml'
    };
    response.writeHead(200, {
      'content-type': mime[path.extname(filename)] ?? 'application/octet-stream',
      'cache-control': 'no-store'
    });
    response.end(body);
  } catch {
    response.writeHead(500).end('Fixture request failed');
  }
}
