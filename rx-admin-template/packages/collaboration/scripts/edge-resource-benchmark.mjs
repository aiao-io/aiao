// Edge Function 资源余量的实测（ADMIN-US-220 AC#3，`nx run admin-collaboration:benchmark-edge`）：
// 在 10000 条共享记录、1000 个提交的工作区上，经本机 supabase/edge-runtime 里的 Edge Function 执行最重的批量上传、候选生成与合并，
// 记录每个请求所在 worker 用掉的 CPU 时间与内存，再收紧限额重跑最重的请求，测出余量。
// - 工作区用同一镜像的临时 PostgreSQL；种子数据（共享记录与 1000 个提交）以迁移所有者经仓储直接写入，不计入测量。
// - 被测请求全部经 HTTP 打 Edge Function（协作专用数据库角色直连数据库），主服务开测量模式（EDGE_FRESH_WORKER=1）：每个请求由新建的
//   worker 处理、响应后立即回收，事件 worker 打印该 worker 的关闭事件，其中 cpu_time_used 是这个 worker 一共用掉的 CPU 毫秒数——
//   包括冷启动（产物求值）、建立数据库连接与 SCRAM 认证和这个请求本身，因此是单个请求的上界；另测一个最轻的命令作冷启动基线。
// - 限额与线上相同：每个请求 CPU 软限 1 秒、硬限 2 秒，内存 256 MB；余量另以收紧的限额重跑最重的请求来验证
//   （BENCH_EDGE_MEMORY_LIMITS 与 BENCH_EDGE_CPU_LIMITS，逗号分隔，默认 64,32 MB 与 1000,500 ms）。
// - 改动条数：BENCH_EDGE_BULK（默认 100,1000,5000,10000）。提交是平台 working-tree 的交换记录（ADMIN-US-221），单元带 unitId、
//   transactionId 与 origin：改动 5000 条的上传约 1.12 MiB，改动全部 10000 条约 2.26 MiB（请求上限 4 MiB），
//   另测一次带 100 个提交（单次上限）的上传；BENCH_EDGE_ROUNDS（默认 1）是每档重复的轮数。结果写到 BENCH_OUT（可选）。
// - 一键合并到主干（ADMIN-US-262 步骤四）：改动最多的一档用正式命令 `merge_branch` 再测一次（分支登记与上传各自先发、不计入），
//   门槛沿用 ADMIN-US-226 V6：CPU ≤ 1500 毫秒、内存 ≤ 128 MB，结果在报告的 `oneClickMerge` 里。
// - 阶段 E2（ADMIN-US-290，D-46 复测判据 C24）起十二种上移命令经平台入口：浏览器同一份客户端映射与平台客户端（`platform-route.mjs`），
//   请求落在同一个 Edge Function 的 `teams/:团队/apps/:应用/...`，一个命令一个请求（要变更请求的修订号时另读一次平台，也占一个 worker，
//   不计入样本）；Admin 专属命令（`task` 等）照旧走 `workspaces/:团队/:应用/commands`。种子同样经平台入口（进程内）。
// - 送审与带审核中变更请求的上传（ADMIN-US-262「Edge 预算」）：改动最多的一档，送审（`submit`，一次生成合并预览）与在这条审核中的
//   分支上再上传一个同样大小的版本（上传加同一事务里重新生成预览，D-19）各测一次，门槛同上，结果在报告的 `review` 里。
import { execFile } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { diffRecords } from '../dist/server/changes.js';
import { uuidv7, withFingerprint } from '../dist/server/commit.js';
import { namespaceOf, parseSchemaManifest } from '../dist/server/schema.js';
import { startEdgeFunction } from '../dist/server/server/edge-fixture.js';
import { installAdmin } from '../dist/server/server/install.js';
import { installRealtime } from '../dist/server/server/realtime-fixture.js';
import { CollaborationRepository } from '../dist/server/server/repository.js';
import { servicePasswordStatement, serviceRole } from '../dist/server/server/service-role.js';
import { isPlatformCommand, liftedRequest, platformRepository, pullOf } from './platform-route.mjs';

const run = promisify(execFile);
const image = 'supabase/postgres:17.6.1.136';
const recordCount = Number(process.env['BENCH_RECORDS'] ?? 10000);
const commitCount = Number(process.env['BENCH_COMMITS'] ?? 1000);
const bulkSizes = (process.env['BENCH_EDGE_BULK'] ?? '100,1000,5000,10000').split(',').map(Number);
const memoryLimits = (process.env['BENCH_EDGE_MEMORY_LIMITS'] ?? '64,32').split(',').map(Number);
const cpuLimits = (process.env['BENCH_EDGE_CPU_LIMITS'] ?? '1000,500').split(',').map(Number);
/** 线上限额下每档改动条数重复的轮数：报告取各请求的中位数与最大值。 */
const roundCount = Number(process.env['BENCH_EDGE_ROUNDS'] ?? 1);
const changedPerCommit = 5;
const batchSize = 50;

const schema = parseSchemaManifest(
  JSON.parse(await readFile(new URL('../../../schema/collaboration-schema.json', import.meta.url), 'utf8'))
);
export const namespaces = namespaceOf(schema);
export const admin = { id: randomUUID(), email: 'edge-bench@example.test', verified: true };
export const seed = {
  teamId: randomUUID(),
  appId: 'assets',
  name: 'Edge 资源测量',
  bootstrapKey: randomUUID(),
  admin,
  schema
};
const secret = `bench-${randomUUID()}-${randomUUID()}`;
export const command = data => ({ operationId: randomUUID(), ...data });
/**
 * 一个任务提交（平台 working-tree 的交换记录，ADMIN-US-221）：普通提交，唯一的父是 `parent`，全部单元共用提交 ID、
 * 不属于任何事务、来源 local，内容指纹由平台函数计算（经 `withFingerprint`，与客户端形成提交的做法相同）。
 */
export function taskCommit(parent, message, changes) {
  const commitId = uuidv7();
  return withFingerprint({
    commitId,
    parentIds: [parent],
    kind: 'normal',
    message,
    authorId: admin.id,
    createdAt: new Date().toISOString(),
    units: changes.map(change => ({ ...change, unitId: commitId, transactionId: null, origin: 'local' }))
  });
}

/** 资产样例（与容量基准相同）：一成分类、七成资产、两成维护记录。 */
export function initialRecords() {
  const records = {};
  const categories = Math.max(1, Math.round(recordCount * 0.1));
  const assets = Math.max(1, Math.round(recordCount * 0.7));
  for (let i = 0; i < categories; i++)
    records[`c${i}`] = { entity: 'AssetCategory', fields: { name: `分类 ${i}`, description: '基准分类说明文本' } };
  for (let i = 0; i < assets; i++)
    records[`a${i}`] = {
      entity: 'Asset',
      fields: {
        name: `资产 ${i}`,
        status: '在用',
        purchasePrice: 1000 + i,
        purchaseDate: '2026-01-01',
        categoryId: `c${i % categories}`
      }
    };
  for (let i = 0; i < recordCount - categories - assets; i++)
    records[`e${i}`] = {
      entity: 'AssetEvent',
      fields: { summary: `维护 ${i}`, cost: 10 + i, happenedAt: '2026-02-01', assetId: `a${i % assets}` }
    };
  return records;
}
/** 改动 `count` 条记录：资产改价格、维护记录改费用、分类改说明，按标识顺序取前 `count` 条，每条只改一个字段。 */
function bulkEdit(shared, count, round) {
  const records = structuredClone(shared);
  for (const id of Object.keys(records).sort().slice(0, count)) {
    const fields = records[id].fields;
    if (records[id].entity === 'Asset') fields.purchasePrice = Number(fields.purchasePrice) + round;
    else if (records[id].entity === 'AssetEvent') fields.cost = Number(fields.cost) + round;
    else fields.description = `基准分类说明文本 ${count}-${round}`;
  }
  return records;
}
export function token(who) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: who.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: who.email,
    exp: Math.floor(Date.now() / 1000) + 3600
  })}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}
export const connection = (host, port, user, password) => {
  const url = new URL(`postgres://${host}:${port}/postgres`);
  url.username = user;
  url.password = password;
  return url.href;
};

/**
 * 起数据库容器并经安装清单安装（ADMIN-US-281 AC#13：平台的日志同步 SQL 在前、产品迁移在后）。容器与连接池一建好就登记进 cleanups：
 * 后续步骤（装 Realtime、安装）失败时也能清理，不泄漏容器与网络。`members` 是另要登记进认证服务用户表（邮箱已验证）的账号：
 * 平台的接受邀请命令只认邮箱已验证的登录用户（ADMIN-US-290 阶段 M 起成员经平台的邀请与接受 RPC 加入），管理员总是登记。
 */
export async function startDatabase(network, cleanups, members = []) {
  const container = `admin-edge-bench-db-${randomUUID().slice(0, 8)}`;
  const password = randomUUID();
  await run(
    'docker',
    ['run', '--rm', '-d', '--name', container, '--network', network, '--network-alias', 'db'].concat([
      '-e',
      `POSTGRES_PASSWORD=${password}`,
      '-p',
      '127.0.0.1::5432',
      image
    ])
  );
  cleanups.unshift(() => run('docker', ['rm', '-f', container]));
  const { stdout } = await run('docker', ['port', container, '5432/tcp']);
  const port = Number(stdout.trim().split('\n')[0].split(':').at(-1));
  const owner = new pg.Pool({ connectionString: connection('127.0.0.1', port, 'postgres', password), max: 4 });
  // 后端断开空闲连接时池会发出 'error'：没有监听就成了未捕获异常，整个基准进程连同已测的结果一起崩掉
  owner.on('error', error => console.error(`Idle database connection closed: ${error.message}`));
  cleanups.unshift(() => owner.end());
  for (let attempt = 0; ; attempt++) {
    try {
      await owner.query('SELECT 1');
      break;
    } catch (error) {
      if (attempt > 120) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  const superuser = new pg.Client({ connectionString: connection('127.0.0.1', port, 'supabase_admin', password) });
  await superuser.connect();
  try {
    await installRealtime(superuser);
    // 读取判定要求调用者邮箱已验证（ADMIN-US-280）：裸镜像的 auth.users 没有 GoTrue 维护的验证列，补上并把管理员与要加入的成员登记为已验证
    await superuser.query('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz');
    for (const user of [admin, ...members])
      await superuser.query(
        `INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, now())
         ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, email_confirmed_at = EXCLUDED.email_confirmed_at`,
        [user.id, user.email]
      );
  } finally {
    await superuser.end();
  }
  // 安装在同一个连接上开事务，不能直接传连接池
  const client = await owner.connect();
  try {
    await installAdmin(client);
  } finally {
    client.release();
  }
  const servicePassword = randomUUID();
  await owner.query(await servicePasswordStatement(servicePassword));
  return { owner, service: connection('db', 5432, serviceRole, servicePassword) };
}

/**
 * 种子：免审批策略下从共享分支的根（初始化时写下的 baseline 提交）合并出共享记录，再在一个长任务上上传 `commitCount` 个提交
 * （每个改 5 条记录）。全部经仓储直接写入。
 */
export async function seedWorkspace(repository, owner) {
  const operation = data => repository.operation(admin, seed.teamId, seed.appId, command(data));
  await repository.initialize(seed);
  const root = (
    await owner.query(
      "SELECT commit_id AS id FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND kind = 'baseline'",
      [seed.teamId, seed.appId]
    )
  ).rows[0].id;
  await operation({ type: 'policy', stages: [], expectedVersion: 1 });
  const records = initialRecords();
  const first = taskCommit(root, '共享记录种子', diffRecords({}, records, namespaces));
  await operation({ type: 'task', id: 'seed', name: '种子', expectedHead: root });
  await operation({ type: 'upload', register: null, taskId: 'seed', expectedHead: root, commits: [first] });
  await operation({ type: 'pr', id: 'seed', taskId: 'seed', title: '种子', description: '', target: 'shared' });
  const drafted = await repository.pullRevision(admin, seed.teamId, seed.appId, 'seed');
  const reviewing = await operation({ type: 'pr_state', prId: 'seed', status: 'review', expectedRevision: drafted });
  const { candidateId } = await operation({
    type: 'candidate',
    prId: 'seed',
    expectedRevision: reviewing.revision,
    resolutions: []
  });
  const merged = await operation({
    type: 'merge',
    prId: 'seed',
    candidateId,
    expectedSource: first.commitId,
    expectedTarget: root
  });
  const head = merged.head;
  await operation({ type: 'task', id: 'history', name: '长历史', expectedHead: head });
  let content = records;
  let parent = head;
  const assets = Object.keys(records).filter(id => id.startsWith('a'));
  for (let done = 0; done < commitCount;) {
    const batch = [];
    const expected = parent;
    for (let i = 0; i < Math.min(batchSize, commitCount - done); i++) {
      const next = structuredClone(content);
      for (let k = 0; k < changedPerCommit; k++) {
        const id = assets[((done + i) * changedPerCommit + k) % assets.length];
        next[id].fields.purchasePrice = Number(next[id].fields.purchasePrice) + 1;
      }
      const commit = taskCommit(parent, `历史提交 ${done + i}`, diffRecords(content, next, namespaces));
      batch.push(commit);
      content = next;
      parent = commit.commitId;
    }
    await operation({ type: 'upload', register: null, taskId: 'history', expectedHead: expected, commits: batch });
    done += batch.length;
  }
  return { head, shared: records, historyHead: parent, historyContent: content };
}

/** 等到容器日志里出现第 `count` 个关闭事件，返回它。 */
export async function shutdownEvent(edge, count) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const events = (await edge.logs())
      .split('\n')
      .filter(line => line.startsWith('EDGE_EVENT '))
      .map(line => JSON.parse(line.slice('EDGE_EVENT '.length)))
      .filter(event => event.event_type === 'Shutdown');
    if (events.length >= count) return events[count - 1];
    if (Date.now() > deadline) throw new Error(`No shutdown event #${count} from ${edge.container}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** 一个测量通道：一个开着测量模式的函数容器，按顺序发请求并取每个请求的关闭事件。 */
export async function channel(network, service, runtime = {}, functions = undefined) {
  const edge = await startEdgeFunction({
    network,
    ...(functions ? { functions } : {}),
    events: true,
    env: {
      SUPABASE_URL: 'http://auth.invalid',
      SUPABASE_ANON_KEY: `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"role":"anon"}').toString('base64url')}.x`,
      ADMIN_JWT_SECRET: secret,
      ADMIN_DATABASE_URL: service,
      ADMIN_ALLOWED_ORIGINS: 'http://127.0.0.1'
    },
    // 测量模式下 worker 的墙钟上限缩短到 20 秒：万一回收落空，worker 也会按时关闭并报出关闭事件
    runtime: { EDGE_FRESH_WORKER: '1', EDGE_WALL_CLOCK_LIMIT_MS: '20000', ...runtime }
  });
  let shutdowns = 0;
  const partition = { teamId: seed.teamId, appId: seed.appId };
  /** 取刚发出的那个请求的关闭事件，拼成样本。 */
  const sampled = async (label, status, error, requestBytes, wallMs) => {
    const shutdown = await shutdownEvent(edge, ++shutdowns);
    const memory = shutdown.event.memory_used ?? {};
    const sample = {
      label,
      status,
      error,
      requestBytes,
      wallMs,
      cpuMs: shutdown.event.cpu_time_used,
      reason: shutdown.event.reason,
      memoryTotalMb: Math.round(((memory.total ?? 0) / 1048576) * 10) / 10,
      memoryHeapMb: Math.round(((memory.heap ?? 0) / 1048576) * 10) / 10
    };
    console.info(JSON.stringify(sample));
    return sample;
  };
  return {
    edge,
    async send(label, data, bytes, route = `/workspaces/${seed.teamId}/${seed.appId}/commands`) {
      const wrapped = route.endsWith('/commands') ? command(data) : data;
      // 上移命令经平台入口（阶段 E2）：浏览器同一份客户端映射，一个命令一个请求
      if (route.endsWith('/commands') && isPlatformCommand(wrapped)) {
        const sent = await liftedRequest({ url: edge.url, token: token(admin), partition, command: wrapped });
        const [request] = sent.requests;
        const sample = await sampled(
          label,
          sent.status,
          sent.body.error,
          bytes ?? request.bytes,
          Math.round(sent.wallMs)
        );
        return { sample, result: sent.body };
      }
      const body = JSON.stringify(wrapped);
      const started = performance.now();
      const response = await fetch(`${edge.url}${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token(admin)}`, 'content-type': 'application/json' },
        body
      });
      const result = await response.json().catch(() => ({}));
      const wallMs = Math.round(performance.now() - started);
      const sample = await sampled(label, response.status, result.error, bytes ?? Buffer.byteLength(body), wallMs);
      return { sample, result };
    },
    /** 变更请求此刻的平台修订号（发 `pr_state`、`candidate` 之前读）：占一个 worker，关闭事件取走不计入样本。 */
    async pullRevision(prId) {
      const pull = await pullOf({ url: edge.url, token: token(admin), fetch }, partition, prId);
      await shutdownEvent(edge, ++shutdowns);
      return pull.revision;
    }
  };
}

/** 一轮改动 `count` 条记录：新任务从共享头起步，上传、建 PR、生成候选、合并，四个请求都经 Edge Function。 */
async function bulkRound(measure, state, count, round) {
  const taskId = `bulk-${count}-${round}`;
  const after = bulkEdit(state.shared, count, round);
  const commit = taskCommit(state.head, `批量改动 ${count}`, diffRecords(state.shared, after, namespaces));
  const samples = [];
  const step = async (label, data) => {
    const { sample, result } = await measure.send(label, data);
    if (sample.status !== 200) throw new Error(`${label} failed: ${JSON.stringify(result)}`);
    samples.push(sample);
    return result;
  };
  await step(`task(${count})`, { type: 'task', id: taskId, name: taskId, expectedHead: state.head });
  await step(`upload(${count})`, {
    type: 'upload',
    register: null,
    taskId,
    expectedHead: state.head,
    commits: [commit]
  });
  await step(`pr(${count})`, { type: 'pr', id: taskId, taskId, title: taskId, description: '', target: 'shared' });
  const drafted = await measure.pullRevision(taskId);
  const reviewing = await step(`pr_state(${count})`, {
    type: 'pr_state',
    prId: taskId,
    status: 'review',
    expectedRevision: drafted
  });
  const { candidateId } = await step(`candidate(${count})`, {
    type: 'candidate',
    prId: taskId,
    expectedRevision: reviewing.revision,
    resolutions: []
  });
  const merged = await step(`merge(${count})`, {
    type: 'merge',
    prId: taskId,
    candidateId,
    expectedSource: commit.commitId,
    expectedTarget: state.head
  });
  state.head = merged.head;
  state.shared = after;
  return samples;
}

/** ADMIN-US-226 V6 的门槛（ADMIN-US-262 的一键合并、送审与带审核中变更请求的上传三档沿用）：每个请求的 CPU 毫秒数与内存峰值（MB）。 */
const v6Limits = { cpuMs: 1500, memoryMb: 128 };

/** 按 {@link v6Limits} 判定一个请求：带上门槛与是否通过。 */
const judged = sample => ({
  ...sample,
  limits: v6Limits,
  pass: sample.cpuMs <= v6Limits.cpuMs && sample.memoryTotalMb <= v6Limits.memoryMb
});

/** 发一个请求，非 200 时带上标签与结果报错（ADMIN-US-262 三档共用）。 */
async function required(measure, label, data) {
  const sent = await measure.send(label, data);
  if (sent.sample.status !== 200) throw new Error(`${label} failed: ${JSON.stringify(sent.result)}`);
  return sent;
}

/**
 * 一键合并到主干（ADMIN-US-262 步骤四）的一档：新分支从共享头起步、上传改动 `count` 条的版本（两个请求都不计入），再用正式命令
 * `merge_branch` 在一个请求里建变更请求、生成合并预览、检查并合并——测的就是这一个请求，按 {@link v6Limits} 判定。
 */
async function oneClickMerge(measure, state, count) {
  const taskId = `one-click-${count}`;
  const after = bulkEdit(state.shared, count, 200);
  const commit = taskCommit(state.head, `一键合并 ${count}`, diffRecords(state.shared, after, namespaces));
  await required(measure, `task(one-click ${count})`, {
    type: 'task',
    id: taskId,
    name: taskId,
    expectedHead: state.head
  });
  await required(measure, `upload(one-click ${count})`, {
    type: 'upload',
    register: null,
    taskId,
    expectedHead: state.head,
    commits: [commit]
  });
  const { sample, result } = await required(measure, `merge_branch(${count})`, {
    type: 'merge_branch',
    taskId,
    title: taskId,
    description: '',
    expectedSource: commit.commitId
  });
  state.head = result.head;
  state.shared = after;
  return judged(sample);
}

/**
 * 送审与带审核中变更请求的上传（ADMIN-US-262「Edge 预算」）：新分支从共享头起步、上传改动 `count` 条的版本（不计入），送审
 * （`submit`：建变更请求并一次生成合并预览）；再在这条审核中的分支上上传一个同样改动 `count` 条的版本（上传与重新生成预览在
 * 同一事务里，D-19）。测的是送审与第二次上传这两个请求，各按 {@link v6Limits} 判定；主干不动。
 */
async function reviewTiers(measure, state, count) {
  const taskId = `submitted-${count}`;
  const first = bulkEdit(state.shared, count, 300);
  const commit = taskCommit(state.head, `送审 ${count}`, diffRecords(state.shared, first, namespaces));
  await required(measure, `task(submit ${count})`, {
    type: 'task',
    id: taskId,
    name: taskId,
    expectedHead: state.head
  });
  await required(measure, `upload(submit ${count})`, {
    type: 'upload',
    register: null,
    taskId,
    expectedHead: state.head,
    commits: [commit]
  });
  const submitted = await required(measure, `submit(${count})`, {
    type: 'submit',
    id: taskId,
    taskId,
    title: taskId,
    description: '',
    expectedSource: commit.commitId
  });
  const second = bulkEdit(first, count, 301);
  const next = taskCommit(commit.commitId, `审核中再推送 ${count}`, diffRecords(first, second, namespaces));
  const uploaded = await required(measure, `upload-in-review(${count})`, {
    type: 'upload',
    register: null,
    taskId,
    expectedHead: commit.commitId,
    commits: [next]
  });
  return { submit: judged(submitted.sample), uploadInReview: judged(uploaded.sample) };
}

/** 一次带 100 个提交（单次上限）的上传：接在长任务后面，每个提交改 5 条记录。 */
async function hundredCommits(measure, state) {
  const commits = [];
  let content = state.historyContent;
  let parent = state.historyHead;
  const assets = Object.keys(content).filter(id => id.startsWith('a'));
  for (let i = 0; i < 100; i++) {
    const next = structuredClone(content);
    for (let k = 0; k < changedPerCommit; k++) {
      const id = assets[(i * changedPerCommit + k + 7) % assets.length];
      next[id].fields.purchasePrice = Number(next[id].fields.purchasePrice) + 3;
    }
    commits.push(taskCommit(parent, `百个提交 ${i}`, diffRecords(content, next, namespaces)));
    content = next;
    parent = commits.at(-1).commitId;
  }
  const { sample } = await measure.send('upload(100 commits)', {
    type: 'upload',
    register: null,
    taskId: 'history',
    expectedHead: state.historyHead,
    commits
  });
  state.historyHead = parent;
  state.historyContent = content;
  return sample;
}

async function main() {
  const network = `admin-edge-bench-${randomUUID().slice(0, 8)}`;
  await run('docker', ['network', 'create', network]);
  const cleanups = [() => run('docker', ['network', 'rm', network])];
  try {
    const database = await startDatabase(network, cleanups);
    const repository = platformRepository(new CollaborationRepository(database.owner), database.owner);
    const seeding = performance.now();
    const state = await seedWorkspace(repository, database.owner);
    console.info(
      `Seeded ${recordCount} shared records and ${commitCount} commits in ${Math.round(performance.now() - seeding)} ms`
    );
    await database.owner.query('VACUUM ANALYZE');
    const counts = (
      await database.owner.query(
        `SELECT (SELECT count(*)::int FROM rx_team.records WHERE team_id = $1) AS shared,
                (SELECT count(*)::int FROM rx_team.commits WHERE team_id = $1) AS commits`,
        [seed.teamId]
      )
    ).rows[0];

    // 线上限额：基线（最轻的命令）、各档改动条数的上传 / 候选 / 合并、100 个提交的上传
    const production = await channel(network, database.service);
    cleanups.unshift(() => production.edge.stop());
    const baseline = (
      await production.send('task(baseline)', { type: 'task', id: 'baseline', name: '基线', expectedHead: state.head })
    ).sample;
    const rounds = {};
    for (const count of bulkSizes) {
      rounds[count] = [];
      for (let round = 1; round <= roundCount; round++)
        rounds[count].push(...(await bulkRound(production, state, count, round)));
    }
    const hundred = await hundredCommits(production, state);
    // 一键合并到主干（ADMIN-US-262 步骤四）：改动最多的一档，用正式命令 merge_branch
    const oneClick = await oneClickMerge(production, state, Math.max(...bulkSizes));
    // 送审与带审核中变更请求的上传（ADMIN-US-262「Edge 预算」）：同样是改动最多的一档
    const review = await reviewTiers(production, state, Math.max(...bulkSizes));
    await production.edge.stop();
    // 每个请求（按标签）在各轮里的 CPU 与内存：中位数与最大值
    const summary = {};
    for (const sample of [...Object.values(rounds).flat(), hundred]) (summary[sample.label] ??= []).push(sample);
    const statistics = Object.fromEntries(
      Object.entries(summary).map(([label, samples]) => {
        const cpu = samples.map(sample => sample.cpuMs).sort((a, b) => a - b);
        return [
          label,
          {
            runs: samples.length,
            cpuMedianMs: cpu[Math.floor(cpu.length / 2)],
            cpuMaxMs: cpu.at(-1),
            memoryMaxMb: Math.max(...samples.map(sample => sample.memoryTotalMb)),
            wallMedianMs: samples.map(sample => sample.wallMs).sort((a, b) => a - b)[Math.floor(samples.length / 2)]
          }
        ];
      })
    );

    // 余量：收紧内存与 CPU 限额，重跑改动最多的一档
    const heaviest = Math.max(...bulkSizes);
    const margins = [];
    for (const memoryLimitMb of memoryLimits) {
      const tight = await channel(network, database.service, { EDGE_MEMORY_LIMIT_MB: String(memoryLimitMb) });
      try {
        margins.push({ memoryLimitMb, samples: await bulkRound(tight, state, heaviest, 100 + margins.length) });
      } catch (error) {
        margins.push({ memoryLimitMb, failed: error.message });
      } finally {
        await tight.edge.stop();
      }
    }
    for (const cpuLimitMs of cpuLimits) {
      const tight = await channel(network, database.service, {
        EDGE_CPU_SOFT_LIMIT_MS: String(cpuLimitMs),
        EDGE_CPU_HARD_LIMIT_MS: String(cpuLimitMs)
      });
      try {
        margins.push({ cpuLimitMs, samples: await bulkRound(tight, state, heaviest, 100 + margins.length) });
      } catch (error) {
        margins.push({ cpuLimitMs, failed: error.message });
      } finally {
        await tight.edge.stop();
      }
    }
    const all = [...Object.values(rounds).flat(), hundred];
    const peak = Math.max(...all.map(sample => sample.cpuMs));
    const report = {
      generatedAt: new Date().toISOString(),
      environment: {
        edgeRuntime: 'supabase/edge-runtime:v1.74.0',
        limits: { cpuSoftMs: 1000, cpuHardMs: 2000, memoryMb: 256 },
        postgresImage: image,
        workspace: counts
      },
      method:
        '每个请求由新建的 worker 处理并在响应后回收，cpuMs 是该 worker 的 cpu_time_used（含冷启动、建连与 SCRAM 认证），memory 是关闭时的占用',
      baseline,
      statistics,
      rounds,
      hundredCommits: hundred,
      oneClickMerge: oneClick,
      review,
      peakCpuMs: peak,
      cpuHeadroom: Math.round((2000 / peak) * 100) / 100,
      margins
    };
    console.info(
      JSON.stringify({
        peakCpuMs: peak,
        cpuHeadroom: report.cpuHeadroom,
        oneClickMerge: { cpuMs: oneClick.cpuMs, memoryTotalMb: oneClick.memoryTotalMb, pass: oneClick.pass },
        submit: { cpuMs: review.submit.cpuMs, memoryTotalMb: review.submit.memoryTotalMb, pass: review.submit.pass },
        uploadInReview: {
          cpuMs: review.uploadInReview.cpuMs,
          memoryTotalMb: review.uploadInReview.memoryTotalMb,
          pass: review.uploadInReview.pass
        }
      })
    );
    if (process.env['BENCH_OUT']) await writeFile(process.env['BENCH_OUT'], `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    for (const cleanup of cleanups) await cleanup().catch(() => undefined);
  }
}

// 被直接执行时才跑测量；直接推送的测量（`direct-push-benchmark.mjs`）只取用上面导出的种子、建栈与测量通道
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
