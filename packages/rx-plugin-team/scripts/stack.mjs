/**
 * 本包的真栈验收（Nx 目标 `rx-plugin-team:test-stack`，US-239、US-321、US-322、US-334、US-335 与 US-341）：起一个与本 checkout 共享测试栈互不相干的
 * 一次性 Supabase 栈（另一个 SUPABASE_CI_ID，见 docker/supabase-ci-identity.sh），不装平台的参考 SQL（SUPABASE_CI_INIT=none），先装
 * 这套 compose 栈自己的基础设施：Realtime 的 _realtime schema（00），以及 PostgREST 配置里暴露的 shop / p2p 两个空 schema；等 Realtime
 * 建好 realtime.messages（频道策略建在它上面）之后，按三组依次装本包的参考 SQL、跑对应的用例（vitest.stack.config.mts 按组取用例）：
 *   1. fresh：什么都不装，跑 src/__tests__/stack/fresh/（US-335 AC#3：在回滚的事务里分别装拆分之前的一套与现在的清单、比较目录；
 *      拆分之前的 02-grants.sql 按 team-sql.mjs 的生成参数渲染到 test-output/stack/pre-split/）；
 *   2. app-owned：装除默认授权文件 08-default-grants.sql 以外的文件（各装两遍，验幂等），跑 src/__tests__/stack/app-owned/
 *      （US-335 AC#1、#2、#4：用例自己装一个应用授权函数）；
 *   3. full：全部文件照装（各装两遍），再装 US-334 的测试应用 src/__tests__/stack/fixtures/extension.sql（扩展在平台事务里读写的表），建命令入口的登录角色 rx_team_api（rx_team_commands 的成员），再把命令入口（提交交换与数据 PR）
 *      以两种形态部署进栈的 docker 网络（US-321、US-322）：src/__tests__/stack/entries/ 下的两个入口用 esbuild 打包，Node 入口跑在
 *      node:26-slim 容器里，Edge Function 入口跑在 supabase/edge-runtime（与线上同版本）里，都经 db:5432 连库；然后跑
 *      src/__tests__/stack/*.stack.spec.ts（US-239、US-321、US-322、US-337、US-341、US-343，US-335 AC#3 的「用例不改断言通过」；US-339 的
 *      preview.stack.spec.ts 走两个入口 `/push` 之下打开了 regenerateOnPush 的命令入口，US-322 后续的那一条用例走 `/active-reviewers`
 *      之下打开了 onlyActiveReviewersBlock 的命令入口）。
 * 一组失败照样跑完后面的组；最后删掉两个入口容器、整栈 down -v。无论成败、收到 SIGINT / SIGTERM 都只清理自己起的容器与栈，不碰别的。
 * 退出码非 0 = 验收失败。命令行参数原样交给每一组的 vitest（按文件名过滤时，没有匹配用例的组不算失败）。
 */
import { build } from 'esbuild';
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { preSplitGrantsSql } from './team-sql.mjs';

const run = promisify(execFile);
const packageRoot = path.join(import.meta.dirname, '..');
const repoRoot = path.join(packageRoot, '..', '..');
const dockerDir = path.join(repoRoot, 'docker');
const id = `us239-team-${process.pid}`;
const env = { ...process.env, SUPABASE_CI_ID: id, SUPABASE_CI_INIT: 'none' };
const project = `rx-supabase-${id}`;
const dbContainer = `rx-supabase-db-${id}`;
/** 与 teamMigrationFiles 同序；最后一个是平台默认的授权函数（teamDefaultGrantsFile），应用独占授权函数时不装。 */
const files = [
  '01-teams.sql',
  '02-members-scopes.sql',
  '03-invitations.sql',
  '04-members.sql',
  '05-realtime.sql',
  '06-commits.sql',
  '07-pulls.sql',
  '08-default-grants.sql'
];
const defaultGrants = '08-default-grants.sql';
const output = path.join(packageRoot, 'test-output', 'stack');
const preSplitGrants = path.join(output, 'pre-split', '02-grants.sql');
const entryContainers = { node: `rx-team-commands-node-${process.pid}`, edge: `rx-team-commands-edge-${process.pid}` };
const edgeRuntimeImage = 'supabase/edge-runtime:v1.74.0';
const nodeImage = 'node:26-slim';
/** 命令入口登录角色的口令：只在这个一次性栈里用，栈删掉就没了。 */
const apiPassword = `rx-team-api-${process.pid}`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
/** 以某个数据库角色在栈的 db 容器里执行一段 SQL（经 stdin）。 */
async function psql(user, sql) {
  const child = spawn(
    'docker',
    ['exec', '-i', dbContainer, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres'],
    {
      stdio: ['pipe', 'pipe', 'pipe']
    }
  );
  let output = '';
  child.stdout.on('data', chunk => (output += chunk));
  child.stderr.on('data', chunk => (output += chunk));
  child.stdin.end(sql);
  const code = await new Promise(resolve => child.on('close', resolve));
  if (code !== 0) throw new Error(`psql as ${user} failed:\n${output}`);
  return output;
}

/**
 * 把一个入口连同 `./server`、所需的 `@aiao/*` 与 `pg` 打成自包含的 ESM 产物。产物在 Node 与 Deno 上都跑：pg 用到的 require 由
 * banner 补上；给 Deno 的那一份另由注入文件补上 Buffer、process、setImmediate。不读 tsconfig：`@aiao/*` 解析到各包的 dist。
 */
async function bundle(entry, outfile, forDeno) {
  await build({
    entryPoints: [path.join(packageRoot, 'src', '__tests__', 'stack', 'entries', entry)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    tsconfigRaw: {},
    external: ['pg-native', 'pg-cloudflare'],
    define: forDeno ? { global: 'globalThis' } : {},
    inject: forDeno ? [path.join(packageRoot, 'scripts', 'edge-globals.mjs')] : [],
    banner: {
      js: "import { createRequire as __teamRequire } from 'node:module';\nconst require = __teamRequire(import.meta.url);"
    },
    logLevel: 'warning'
  });
}

/** 容器发布到 127.0.0.1 的端口。 */
async function publishedPort(container, port) {
  const { stdout } = await run('docker', ['port', container, `${port}/tcp`]);
  return Number(stdout.trim().split('\n')[0].split(':').at(-1));
}

/** 等命令入口能应答（预检 204），最多 90 秒。 */
async function ready(base, container) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/teams/probe/apps/probe/commits`, { method: 'OPTIONS' }).catch(
      () => undefined
    );
    if (response?.status === 204) return;
    await sleep(500);
  }
  const { stdout, stderr } = await run('docker', ['logs', container]).catch(error => ({
    stdout: '',
    stderr: error.message
  }));
  throw new Error(`命令入口 ${container} 在 90 秒内没有就绪：\n${stdout}${stderr}`);
}

/** 起两个命令入口容器，交出各自的地址。 */
async function startCommandEntries(jwtSecret) {
  await mkdir(path.join(output, 'node'), { recursive: true });
  await mkdir(path.join(output, 'edge'), { recursive: true });
  await bundle('node-entry.ts', path.join(output, 'node', 'commands.mjs'), false);
  await bundle('edge-entry.ts', path.join(output, 'edge', 'commands.js'), true);
  await writeFile(path.join(output, 'edge', 'index.ts'), "import './commands.js';\n");
  const { stdout } = await run('docker', [
    'inspect',
    dbContainer,
    '--format',
    '{{range $name, $value := .NetworkSettings.Networks}}{{$name}}\n{{end}}'
  ]);
  const network = stdout.trim().split('\n')[0];
  const variables = [
    ['RX_TEAM_JWT_SECRET', jwtSecret],
    ['RX_TEAM_ALLOWED_ORIGINS', ''],
    ['RX_TEAM_DATABASE_URL', `postgres://rx_team_api:${apiPassword}@db:5432/postgres`],
    ['PORT', '8088']
  ].flatMap(([name, value]) => ['-e', `${name}=${value}`]);
  const common = ['run', '-d', '--rm', '--network', network, ...variables];
  await run('docker', [
    ...common,
    '--name',
    entryContainers.node,
    '-p',
    '127.0.0.1::8088',
    '-v',
    `${path.join(output, 'node')}:/app:ro`,
    nodeImage,
    'node',
    '/app/commands.mjs'
  ]);
  await run('docker', [
    ...common,
    '--name',
    entryContainers.edge,
    '-p',
    '127.0.0.1::9000',
    '-v',
    `${path.join(output, 'edge')}:/home/deno/main:ro`,
    edgeRuntimeImage,
    'start',
    '--main-service',
    '/home/deno/main'
  ]);
  const node = `http://127.0.0.1:${await publishedPort(entryContainers.node, 8088)}`;
  const edge = `http://127.0.0.1:${await publishedPort(entryContainers.edge, 9000)}/rx-team-commits`;
  await ready(node, entryContainers.node);
  await ready(edge, entryContainers.edge);
  return { node, edge };
}

let tornDown = false;
async function down() {
  if (tornDown) return;
  tornDown = true;
  for (const container of Object.values(entryContainers))
    await run('docker', ['rm', '-f', container]).catch(() => undefined);
  await run(path.join(dockerDir, 'supabase-ci-down.sh'), [], { env }).catch(error => {
    console.error(`⚠️ 一次性栈没清理掉：${id}`, error.message);
  });
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    void down().then(() => process.exit(130));
  });

/** 按顺序把一组参考 SQL 各装两遍（验幂等）。 */
async function install(names) {
  console.info(`📦 参考 SQL：${names.join('、')}（各装两遍，验幂等）`);
  for (const file of [...names, ...names])
    await psql('postgres', await readFile(path.join(packageRoot, 'sql', file), 'utf8'));
}

/** 跑一组真栈用例，交出 vitest 的退出码。 */
async function runGroup(group, variables) {
  const filters = process.argv.slice(2);
  console.info(`🧪 用例组 ${group}`);
  const vitest = spawn(
    'npx',
    [
      'vitest',
      'run',
      '--config',
      'vitest.stack.config.mts',
      ...(filters.length ? ['--passWithNoTests'] : []),
      ...filters
    ],
    { cwd: packageRoot, stdio: 'inherit', env: { ...process.env, ...variables, TEAM_STACK_GROUP: group } }
  );
  // 被信号杀掉（内存不足、手工停掉）时退出码是 null：这一组没有跑完，按失败算
  return new Promise(resolve => vitest.on('close', code => resolve(code ?? 1)));
}

let exitCode = 1;
try {
  await rm(output, { recursive: true, force: true });
  await mkdir(path.dirname(preSplitGrants), { recursive: true });
  await writeFile(preSplitGrants, preSplitGrantsSql());
  console.info(`🚀 一次性栈 ${id}`);
  await run(path.join(dockerDir, 'supabase-ci-up.sh'), [], { env, maxBuffer: 64 * 1024 * 1024 });
  const state = await readFile(path.join(dockerDir, `.supabase-ci-state.${id}.env`), 'utf8');
  const port = state.match(/SUPABASE_CI_KONG_PORT=(\d+)/)?.[1];
  if (!port) throw new Error('无法读出 Kong 端口');
  const compose = await readFile(path.join(dockerDir, 'docker-compose.ci.yml'), 'utf8');
  const value = key => compose.match(new RegExp(`^\\s+${key}:\\s*(\\S+)`, 'm'))?.[1] ?? '';
  console.info('📦 本栈基础设施：Realtime 的 _realtime 与 PostgREST 暴露的空 schema');
  await psql('supabase_admin', await readFile(path.join(dockerDir, 'sql', '00-realtime-schema.sql'), 'utf8'));
  await psql('postgres', 'CREATE SCHEMA IF NOT EXISTS shop; CREATE SCHEMA IF NOT EXISTS p2p;');
  // 频道策略建在 realtime.messages 上：等 Realtime 服务首次连库建出它
  const deadline = Date.now() + 180_000;
  while (!(await psql('postgres', "SELECT to_regclass('realtime.messages') IS NOT NULL;")).includes('t')) {
    if (Date.now() > deadline) throw new Error('Realtime 在 180 秒内没有建出 realtime.messages');
    await sleep(2000);
  }
  const stack = {
    TEAM_STACK_URL: `http://127.0.0.1:${port}`,
    TEAM_STACK_ANON_KEY: value('SUPABASE_ANON_KEY'),
    TEAM_STACK_SERVICE_KEY: value('SUPABASE_SERVICE_KEY'),
    TEAM_STACK_JWT_SECRET: value('JWT_SECRET'),
    TEAM_STACK_DB_CONTAINER: dbContainer,
    TEAM_STACK_PROJECT: project
  };
  const codes = [];
  codes.push(await runGroup('fresh', { ...stack, TEAM_STACK_PRE_SPLIT_GRANTS: preSplitGrants }));
  await install(files.filter(file => file !== defaultGrants));
  codes.push(await runGroup('app-owned', stack));
  await install(files);
  console.info('📦 US-334 测试应用：src/__tests__/stack/fixtures/extension.sql');
  await psql(
    'postgres',
    await readFile(path.join(packageRoot, 'src', '__tests__', 'stack', 'fixtures', 'extension.sql'), 'utf8')
  );
  await psql('postgres', `CREATE ROLE rx_team_api LOGIN PASSWORD '${apiPassword}' IN ROLE rx_team_commands;`);
  console.info('📦 命令入口：Node（node:26-slim）与 Edge Function（supabase/edge-runtime v1.74）');
  const commands = await startCommandEntries(value('JWT_SECRET'));
  codes.push(
    await runGroup('full', {
      ...stack,
      TEAM_STACK_COMMANDS_NODE: commands.node,
      TEAM_STACK_COMMANDS_EDGE: commands.edge
    })
  );
  exitCode = codes.find(code => code !== 0) ?? 0;
} catch (error) {
  console.error('🔴', error instanceof Error ? error.message : error);
} finally {
  await down();
}
process.exit(exitCode ?? 1);
