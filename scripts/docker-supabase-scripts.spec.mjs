import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';

// docker/ 下的 Supabase 栈脚本用假的 docker / curl 驱动：假命令只记下每次调用的 cwd 与参数，
// 不起任何容器。断言的是「初始化发给了哪套 Compose 栈」这类调用身份，与真实 Docker 无关。

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const DOCKER_FILES = [
  'init-db.sh',
  'start.sh',
  'reset.sh',
  'supabase-ci-up.sh',
  'supabase-ci-down.sh',
  'supabase-ci-url.sh',
  'supabase-ci-compose.sh',
  'supabase-ci-identity.sh',
  'supabase-ci-isolation-regression.sh',
  'docker-compose.ci.yml',
  'docker-compose.ci-studio.yml'
];

const FAKE_DOCKER = String.raw`#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const publicUrl = process.env.SUPABASE_CI_PUBLIC_URL ?? null;
appendFileSync(process.env.FAKE_DOCKER_LOG, JSON.stringify({ cwd: process.cwd(), args, publicUrl }) + '\n');
const missing = (process.env.FAKE_DOCKER_MISSING || '').split(',').filter(Boolean);
const valueAfter = flag => args[args.indexOf(flag) + 1];
const isHealthInspect = args[0] === 'inspect' && String(valueAfter('-f')).includes('.State.Health.Status');
if (isHealthInspect) {
  const sequence = (process.env.FAKE_KONG_HEALTH || 'healthy').split(',');
  const earlier = readFileSync(process.env.FAKE_DOCKER_LOG, 'utf8')
    .split('\n')
    .filter(line => line.includes('.State.Health.Status')).length;
  process.stdout.write(sequence[Math.min(earlier, sequence.length) - 1] + '\n');
  process.exit(0);
}
// init-db.sh 加载生产权限脚本前探测 Realtime 的 schema（psql -tAc）：默认已就绪，FAKE_REALTIME_READY=false 时一直没建好
if (args[0] === 'compose' && args.includes('psql') && args.includes('-tAc')) {
  process.stdout.write((process.env.FAKE_REALTIME_READY === 'false' ? 'f' : 't') + '\n');
  process.exit(0);
}
if (args[0] === 'compose' && args.includes('port')) {
  let hash = 7;
  for (const char of valueAfter('-p') || 'default') hash = (hash * 31 + char.charCodeAt(0)) % 10000;
  process.stdout.write('0.0.0.0:' + (50000 + hash) + '\n');
} else if (args[0] === 'ps') {
  process.stdout.write('f00d supabase/postgres "postgres" Up supabase-db\n');
} else if (args[0] === 'inspect') {
  const name = args[args.length - 1];
  if (missing.includes(name)) {
    process.stdout.write('\n');
    process.stderr.write('Error: No such object: ' + name + '\n');
    process.exit(1);
  }
  process.stdout.write(valueAfter('-f').includes('.State.Status') ? 'running\n' : 'id-' + name + '\n');
}
`;

const FAKE_CURL = `#!/usr/bin/env node
if (process.argv.includes('-w')) process.stdout.write('200');
`;

/** 调用方环境里可能残留的栈身份变量，一律去掉，免得测到开发机的配置。 */
const INHERITED_IDENTITY = [
  'SUPABASE_CI_ID',
  'SUPABASE_CI_PROJECT_NAME',
  'SUPABASE_CI_STATE_DIR',
  'SUPABASE_PUBLIC_URL',
  'COMPOSE_PROJECT_NAME',
  'COMPOSE_FILE'
];

async function createHarness(t) {
  const root = await mkdtemp(join(tmpdir(), 'docker-supabase-scripts-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const dockerDir = join(root, 'docker');
  await mkdir(dockerDir, { recursive: true });
  for (const file of DOCKER_FILES) {
    await copyFile(join(repoRoot, 'docker', file), join(dockerDir, file));
    await chmod(join(dockerDir, file), 0o755);
  }
  await cp(join(repoRoot, 'docker', 'sql'), join(dockerDir, 'sql'), { recursive: true });
  // init-db.sh 在 docker/sql 之外还加载三个 demo 自带的 SQL
  for (const demoSql of [
    ['apps', 'dev-rx-p2p', 'supabase', 'p2p-schema.sql'],
    ['apps', 'dev-rx-supabase', 'supabase', 'catalog-demo.sql'],
    ['apps', 'dev-rx-supabase', 'supabase', 'orders-demo.sql']
  ]) {
    const target = join(root, ...demoSql);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(repoRoot, ...demoSql), target);
  }

  const bin = join(root, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  await writeFile(join(bin, 'curl'), FAKE_CURL, { mode: 0o755 });
  const log = join(root, 'docker-calls.jsonl');

  /** 最近一次运行里的 docker 调用；脚本失败时也读得到。 */
  const calls = async () =>
    (await readFile(log, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line));
  const run = async (script, env = {}, args = []) => {
    await writeFile(log, '');
    const childEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_DOCKER_LOG: log, ...env };
    for (const key of INHERITED_IDENTITY) if (!(key in env)) delete childEnv[key];
    const result = await execFileAsync('bash', [join(dockerDir, script), ...args], {
      cwd: root,
      env: childEnv,
      timeout: 60_000
    });
    return { ...result, calls: await calls() };
  };

  return { dockerDir, run, calls };
}

/**
 * 一次 `docker compose` 调用落在哪套栈：`-p` 项目名与 `-f` 配置文件（按调用时的 cwd 解析）；
 * 两者都没给时由 cwd 下的默认配置文件决定，cwd 才算身份的一部分。
 */
function composeCall({ cwd, args }) {
  let project = null;
  const files = [];
  let index = 1;
  while (args[index] === '-p' || args[index] === '-f') {
    if (args[index] === '-p') project = args[index + 1];
    else files.push(resolve(cwd, args[index + 1]));
    index += 2;
  }
  return { stack: { project, files, cwd: files.length > 0 ? null : cwd }, subcommand: args.slice(index) };
}

const composeCalls = calls => calls.filter(call => call.args[0] === 'compose').map(composeCall);
const stackStarted = calls => composeCalls(calls).find(call => call.subcommand[0] === 'up')?.stack;
const initStacks = calls =>
  composeCalls(calls)
    .filter(call => call.subcommand[0] === 'exec' && call.subcommand.includes('psql'))
    .map(call => call.stack);

test('init-db.sh 先探测 Realtime 建好的 schema，之后才加载生产权限脚本', async t => {
  const harness = await createHarness(t);
  const { calls } = await harness.run('init-db.sh');

  const psqlCalls = composeCalls(calls).filter(
    call => call.subcommand[0] === 'exec' && call.subcommand.includes('psql')
  );
  const probe = psqlCalls.findIndex(
    call => call.subcommand.includes('-tAc') && call.subcommand.some(arg => arg.includes('realtime.messages'))
  );
  assert.ok(probe >= 0, 'init-db.sh 应当探测 realtime.messages / realtime.send');
  const fileLoadsAfterProbe = psqlCalls
    .slice(probe + 1)
    .filter(call => !call.subcommand.includes('-tAc') && !call.subcommand.includes('-c'));
  assert.equal(fileLoadsAfterProbe.length, 1, '探测之后只应再加载生产权限脚本这一份 SQL');
});

test('init-db.sh 等不到 Realtime 的 schema 就按超时报错退出，不跳过生产权限脚本', async t => {
  const harness = await createHarness(t);
  await assert.rejects(
    harness.run('init-db.sh', { FAKE_REALTIME_READY: 'false', SUPABASE_REALTIME_WAIT_SECONDS: '1' }),
    error => {
      assert.match(String(error.stderr), /realtime\.messages/);
      return true;
    }
  );
});

test('start.sh 起的默认栈，自动初始化发给同一个 Compose 项目', async t => {
  const harness = await createHarness(t);
  const { calls } = await harness.run('start.sh');

  const started = stackStarted(calls);
  const inits = initStacks(calls);
  assert.ok(started, 'start.sh 应当 docker compose up');
  assert.ok(inits.length > 0, 'start.sh 应当自动执行 init-db.sh');
  for (const stack of inits) assert.deepEqual(stack, started);
});

test('reset.sh 重新初始化的仍是 start.sh 起的默认栈', async t => {
  const harness = await createHarness(t);
  const started = stackStarted((await harness.run('start.sh')).calls);
  const { calls } = await harness.run('reset.sh');

  const inits = initStacks(calls);
  assert.ok(inits.length > 0, 'reset.sh 应当重新执行 init-db.sh');
  for (const stack of inits) assert.deepEqual(stack, started);
});

test('supabase-ci-up.sh 起的隔离栈，初始化仍发给这个隔离项目', async t => {
  const harness = await createHarness(t);
  const { calls } = await harness.run('supabase-ci-up.sh', { SUPABASE_CI_ID: 'spec-isolated' });

  const started = stackStarted(calls);
  assert.equal(started?.project, 'rx-supabase-spec-isolated');
  const inits = initStacks(calls);
  assert.ok(inits.length > 0, 'supabase-ci-up.sh 应当执行 init-db.sh');
  for (const stack of inits) assert.deepEqual(stack, started);
});

test('supabase-ci-compose.sh 发给 test-env 起的同一个隔离项目，叠加 Studio 配置并原样转发参数', async t => {
  const harness = await createHarness(t);
  const env = { SUPABASE_CI_ID: 'spec-isolated' };
  const started = stackStarted((await harness.run('supabase-ci-up.sh', env)).calls);
  const { calls } = await harness.run('supabase-ci-compose.sh', env, ['exec', 'db', 'psql', '-U', 'postgres']);

  const [call, ...others] = composeCalls(calls);
  assert.equal(others.length, 0);
  assert.deepEqual(call.stack, {
    project: started.project,
    files: [...started.files, join(dirname(started.files[0]), 'docker-compose.ci-studio.yml')],
    cwd: null
  });
  assert.deepEqual(call.subcommand, ['exec', 'db', 'psql', '-U', 'postgres']);
});

test('supabase-ci-compose.sh 把 test-env 落盘的 Kong 端口交给 Studio 作浏览器可达的 API 地址', async t => {
  const harness = await createHarness(t);
  const env = { SUPABASE_CI_ID: 'spec-isolated' };
  await harness.run('supabase-ci-up.sh', env);
  const state = parseEnv(await readFile(join(harness.dockerDir, '.supabase-ci-state.spec-isolated.env'), 'utf8'));
  const { calls } = await harness.run('supabase-ci-compose.sh', env, ['up', '-d', '--no-deps', 'studio']);

  assert.equal(calls[0].publicUrl, `http://localhost:${state.SUPABASE_CI_KONG_PORT}`);
});

test('状态文件默认写在脚本旁边；SUPABASE_CI_STATE_DIR 换一个目录，起栈、取地址与删栈都用那里的，脚本旁边不留文件', async t => {
  const harness = await createHarness(t);
  const stateDir = await mkdtemp(join(tmpdir(), 'supabase-ci-state-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const name = '.supabase-ci-state.spec-isolated.env';
  const [beside, elsewhere] = [harness.dockerDir, stateDir].map(directory => join(directory, name));

  const byDefault = { SUPABASE_CI_ID: 'spec-isolated' };
  await harness.run('supabase-ci-up.sh', byDefault);
  assert.ok(existsSync(beside));
  await harness.run('supabase-ci-down.sh', byDefault);
  assert.ok(!existsSync(beside));

  const env = { ...byDefault, SUPABASE_CI_STATE_DIR: stateDir };
  await harness.run('supabase-ci-up.sh', env);
  assert.ok(existsSync(elsewhere));
  assert.ok(!existsSync(beside));
  const { SUPABASE_CI_KONG_PORT: port } = parseEnv(await readFile(elsewhere, 'utf8'));
  const { stdout } = await harness.run('supabase-ci-url.sh', env);
  assert.equal(stdout.trim(), `http://localhost:${port}`);
  await harness.run('supabase-ci-down.sh', env);
  assert.ok(!existsSync(elsewhere));
});

for (const [label, stateDir] of [
  ['相对路径', 'state'],
  ['不存在的目录', '/nonexistent/supabase-ci-state']
]) {
  test(`SUPABASE_CI_STATE_DIR 是${label}时报错，栈还没有起`, async t => {
    const harness = await createHarness(t);
    await assert.rejects(harness.run('supabase-ci-up.sh', { SUPABASE_CI_STATE_DIR: stateDir }), error => {
      assert.match(String(error.stderr), /SUPABASE_CI_STATE_DIR/);
      return true;
    });
    assert.deepEqual(await harness.calls(), []);
  });
}

test('Studio 的 API 地址在配置里也不编造：没有回退值，缺了就让 compose 当场报错', async () => {
  // 经 supabase-ci-compose.sh 的栈 Kong 端口总是动态分配的（supabase-ci-identity.sh 置 SUPABASE_KONG_PORT=0），
  // 回退到默认栈的 54331 永远不对：Studio 的直连请求要么全部失败，要么打到机器上另一套默认栈
  const studio = await readFile(join(repoRoot, 'docker', 'docker-compose.ci-studio.yml'), 'utf8');
  const entry = studio.split('\n').find(line => line.trim().startsWith('SUPABASE_PUBLIC_URL:'));

  // 变量名不用 SUPABASE_PUBLIC_URL：compose 会加载 docker/.env，那里的同名变量是默认栈的地址，缺了也报不出错
  assert.match(entry ?? '', /^\s*SUPABASE_PUBLIC_URL: \$\{SUPABASE_CI_PUBLIC_URL:\?.+\}\s*$/);
  assert.doesNotMatch(studio, /54331/);
});

test('还没起过栈时 supabase-ci-compose.sh 不编造 Studio 的 API 地址', async t => {
  const harness = await createHarness(t);
  const { calls } = await harness.run('supabase-ci-compose.sh', { SUPABASE_CI_ID: 'spec-never-started' }, ['ps']);

  assert.equal(calls[0].publicUrl, null);
});

for (const [label, missing] of [
  ['机器上没有默认栈容器', 'supabase-db,supabase-kong'],
  ['只有默认栈的 db 容器', 'supabase-kong'],
  ['默认栈容器都在', '']
]) {
  test(`隔离回归：${label}时通过且不误判默认容器`, async t => {
    const harness = await createHarness(t);
    const { stdout, calls } = await harness.run('supabase-ci-isolation-regression.sh', {
      FAKE_DOCKER_MISSING: missing
    });

    assert.match(stdout, /isolation regression passed/);
    const reinspected = calls.filter(
      call =>
        call.args[0] === 'inspect' && call.args.includes('{{.Id}}') && missing.split(',').includes(call.args.at(-1))
    );
    assert.equal(reinspected.length, missing ? missing.split(',').length : 0, '缺席的默认容器只在快照时 inspect 一次');
  });
}

const healthInspects = calls =>
  calls.filter(
    call =>
      call.args[0] === 'inspect' && String(call.args[call.args.indexOf('-f') + 1]).includes('.State.Health.Status')
  );

test('supabase-ci-up.sh 等 Kong 通过健康检查才结束，端口先于监听发布时不提前放行', async t => {
  const harness = await createHarness(t);
  const { calls } = await harness.run('supabase-ci-up.sh', {
    SUPABASE_CI_ID: 'spec-kong-wait',
    FAKE_KONG_HEALTH: 'starting,starting,healthy',
    SUPABASE_CI_KONG_POLL_SECONDS: '0'
  });

  const polled = healthInspects(calls);
  assert.equal(polled.length, 3, '前两次 starting 继续等，第三次 healthy 才放行');
  assert.equal(polled.at(-1).args.at(-1), 'rx-supabase-kong-spec-kong-wait', '查的是这套隔离栈自己的 Kong 容器');
});

test('supabase-ci-up.sh 在 Kong 一直不健康时报错退出，不把端口当成可用', async t => {
  const harness = await createHarness(t);
  await assert.rejects(
    harness.run('supabase-ci-up.sh', {
      SUPABASE_CI_ID: 'spec-kong-stuck',
      FAKE_KONG_HEALTH: 'starting',
      SUPABASE_CI_KONG_WAIT_SECONDS: '1',
      SUPABASE_CI_KONG_POLL_SECONDS: '0.2'
    }),
    error => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Kong/);
      assert.match(error.stderr, /starting/);
      return true;
    }
  );
});

// Kong 复用到 PostgREST 的连接，自己空闲 60 秒才丢；PostgREST 空闲 30 秒起就会关。关的那一刻正好有 POST 走这条连接时，Kong 不能重发
// （POST 不是幂等的），浏览器与夹具收到 502「An invalid response was received from the upstream server」。
const kongService = async file => {
  const compose = await readFile(join(repoRoot, file), 'utf8');
  return compose.split(/^(?= {2}[\w-]+:$)/m).find(service => service.startsWith('  kong:\n'));
};

// CI 栈把空闲超时设成 20 秒后，自有 Mac 上仍在 16 秒内断过两次，所以干脆不复用：每个请求新开连接。
test('docker/docker-compose.ci.yml 的 Kong 不复用到上游的连接，POST 不会撞上正在关闭的连接', async () => {
  const kong = await kongService('docker/docker-compose.ci.yml');
  const [, size] = kong.match(/^ {6}KONG_UPSTREAM_KEEPALIVE_POOL_SIZE: (\d+)$/m) ?? [];
  assert.equal(size, '0', 'Kong 仍会复用到上游的连接');
});

const POSTGREST_IDLE_SECONDS = 30;
test('rx-admin-template/deploy/local/docker-compose.yml 的 Kong 先于 PostgREST 丢掉空闲连接', async () => {
  const kong = await kongService('rx-admin-template/deploy/local/docker-compose.yml');
  const [, seconds] = kong.match(/^ {6}KONG_UPSTREAM_KEEPALIVE_IDLE_TIMEOUT: (\d+)$/m) ?? [];
  assert.ok(seconds, 'Kong 没有设空闲超时，沿用默认的 60 秒');
  assert.ok(Number(seconds) > 0, '0 表示永不丢弃');
  assert.ok(Number(seconds) < POSTGREST_IDLE_SECONDS, `${seconds} 秒不早于 PostgREST 的 ${POSTGREST_IDLE_SECONDS} 秒`);
});
