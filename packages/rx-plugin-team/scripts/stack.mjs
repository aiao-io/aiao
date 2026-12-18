/**
 * US-239 的真栈验收（Nx 目标 `rx-plugin-team:test-stack`）：起一个与本 checkout 共享测试栈互不相干的一次性 Supabase 栈
 * （另一个 SUPABASE_CI_ID，见 docker/supabase-ci-identity.sh），不装平台的参考 SQL（SUPABASE_CI_INIT=none），只装：
 *   - 这套 compose 栈自己的基础设施：Realtime 的 _realtime schema（00），以及 PostgREST 配置里暴露的 shop / p2p 两个空 schema；
 *   - 本包的参考 SQL sql/01～05（频道策略要等 Realtime 建好 realtime.messages 之后再装一遍 05）。
 * 然后对它跑 src/__tests__/stack/*.stack.spec.ts（PostgREST 上的成员与邀请命令、Realtime 上的私有频道、撤权事件与在线成员），
 * 最后整栈 down -v。无论成败、收到 SIGINT / SIGTERM 都只清理自己起的栈，不碰别的栈。退出码非 0 = 验收失败。
 */
import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const packageRoot = path.join(import.meta.dirname, '..');
const repoRoot = path.join(packageRoot, '..', '..');
const dockerDir = path.join(repoRoot, 'docker');
const id = `us239-team-${process.pid}`;
const env = { ...process.env, SUPABASE_CI_ID: id, SUPABASE_CI_INIT: 'none' };
const project = `rx-supabase-${id}`;
const dbContainer = `rx-supabase-db-${id}`;
const files = ['01-teams.sql', '02-grants.sql', '03-invitations.sql', '04-members.sql', '05-realtime.sql'];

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

let tornDown = false;
async function down() {
  if (tornDown) return;
  tornDown = true;
  await run(path.join(dockerDir, 'supabase-ci-down.sh'), [], { env }).catch(error => {
    console.error(`⚠️ 一次性栈没清理掉：${id}`, error.message);
  });
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    void down().then(() => process.exit(130));
  });

let exitCode = 1;
try {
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
  console.info(`📦 参考 SQL：${files.join('、')}（各装两遍，验幂等）`);
  for (const file of [...files, ...files])
    await psql('postgres', await readFile(path.join(packageRoot, 'sql', file), 'utf8'));
  const vitest = spawn('npx', ['vitest', 'run', '--config', 'vitest.stack.config.mts'], {
    cwd: packageRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      TEAM_STACK_URL: `http://127.0.0.1:${port}`,
      TEAM_STACK_ANON_KEY: value('SUPABASE_ANON_KEY'),
      TEAM_STACK_SERVICE_KEY: value('SUPABASE_SERVICE_KEY'),
      TEAM_STACK_JWT_SECRET: value('JWT_SECRET'),
      TEAM_STACK_DB_CONTAINER: dbContainer,
      TEAM_STACK_PROJECT: project
    }
  });
  exitCode = await new Promise(resolve => vitest.on('close', resolve));
} catch (error) {
  console.error('🔴', error instanceof Error ? error.message : error);
} finally {
  await down();
}
process.exit(exitCode ?? 1);
