// ADMIN-US-226 V6：直接推送的复合命令放得进 Edge Function 吗（`nx run admin-collaboration:benchmark-direct-push`）。
// 沿用 `edge-resource-benchmark.mjs` 的工作区与测量通道（1 万条共享记录、1000 个提交；每个请求由新建的 worker 处理，cpuMs 是该
// worker 的 cpu_time_used，含冷启动、建连与认证；限额与线上相同：CPU 软限 1 秒、硬限 2 秒，内存 256 MB），函数产物换成测量专用
// 入口（`scripts/direct-push/entry.ts`，只在这里打包）：一个请求里按契约 C06 补充第 1 条的顺序完成分支登记、上传、变更请求、
// 请求审核、合并预览（含检查）与合并。改动 100、1000、5000、10000 条，每档两组：每条改一个字段；每条改全部可编辑字段（文本字段
// 写满 200 字，名称加后缀保持唯一）。另测不含上传的「合并已推送的分支」10000 条一档。结果写到 BENCH_OUT（可选）。
// 走平台的命令（ADMIN-US-290 阶段 E2）在这里先翻成平台的请求，与浏览器一样不计入 worker 的 CPU；请求审核、合并预览与合并要用前几步的结果
// 才翻得出来，由测量入口翻译（都是几百字节的命令）。
import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { diffRecords } from '../dist/server/changes.js';
import { adminReplyOf, entryRequestOf } from '../dist/server/server/command-driver.js';
import { CollaborationRepository } from '../dist/server/server/repository.js';
import {
  channel,
  command,
  namespaces,
  seed,
  seedWorkspace,
  startDatabase,
  taskCommit
} from './edge-resource-benchmark.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const bulkSizes = (process.env['BENCH_EDGE_BULK'] ?? '100,1000,5000,10000').split(',').map(Number);
/** 单个请求体的上限（协作包 `requestBodyLimit`）：超过的组归 ADMIN-US-229 的超限预检与分批，不计入判定。 */
const requestBodyLimit = 4 * 1024 * 1024;
const text200 = label => `${label}·${'满'.repeat(200)}`.slice(0, 200);

/** 测量专用的函数目录：与部署产物同一套打包选项，入口换成 `scripts/direct-push/entry.ts`。 */
async function measurementFunctions() {
  const root = await mkdtemp(path.join(tmpdir(), 'admin-direct-push-'));
  const functionRoot = path.join(root, 'admin-collaboration');
  await mkdir(path.join(functionRoot, 'dist'), { recursive: true });
  await build({
    entryPoints: [path.join(here, 'direct-push/entry.ts')],
    outfile: path.join(functionRoot, 'dist/collaboration.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    tsconfigRaw: {},
    external: ['pg-native', 'pg-cloudflare'],
    define: { global: 'globalThis' },
    inject: [path.join(here, 'edge-globals.mjs')],
    banner: {
      js: "import { createRequire as __collaborationRequire } from 'node:module';\nconst require = __collaborationRequire(import.meta.url);"
    },
    minify: true,
    legalComments: 'none',
    logLevel: 'warning'
  });
  await writeFile(path.join(functionRoot, 'index.ts'), "import './dist/collaboration.js';\n");
  return root;
}

/** 每条改一个字段：资产改价格、维护记录改费用、分类改说明（与 ADMIN-US-220 的基准相同）。 */
function oneField(shared, count, round) {
  const records = structuredClone(shared);
  for (const id of Object.keys(records).sort().slice(0, count)) {
    const fields = records[id].fields;
    if (records[id].entity === 'Asset') fields.purchasePrice = Number(fields.purchasePrice) + round;
    else if (records[id].entity === 'AssetEvent') fields.cost = Number(fields.cost) + round;
    else fields.description = `基准分类说明文本 ${count}-${round}`;
  }
  return records;
}

/** 每条改全部可编辑字段：文本字段写满 200 字，名称加后缀保持唯一，数字、日期与关联也都换一个值。 */
function allFields(shared, count, round) {
  const records = structuredClone(shared);
  const categories = Object.keys(records).filter(id => records[id].entity === 'AssetCategory');
  const assets = Object.keys(records).filter(id => records[id].entity === 'Asset');
  for (const [index, id] of Object.keys(records).sort().slice(0, count).entries()) {
    const row = records[id];
    const fields = row.fields;
    const suffix = ` #${round}-${index}`;
    if (row.entity === 'Asset') {
      fields.name = `${String(fields.name).split(' #')[0]}${suffix}`;
      fields.status = text200(`状态${suffix}`);
      fields.purchasePrice = Number(fields.purchasePrice) + round;
      fields.purchaseDate = `2026-03-${String((round % 27) + 1).padStart(2, '0')}`;
      fields.categoryId = categories[(categories.indexOf(fields.categoryId) + 1) % categories.length];
    } else if (row.entity === 'AssetEvent') {
      fields.summary = text200(`维护${suffix}`);
      fields.cost = Number(fields.cost) + round;
      fields.happenedAt = `2026-04-${String((round % 27) + 1).padStart(2, '0')}`;
      fields.assetId = assets[(assets.indexOf(fields.assetId) + 1) % assets.length];
    } else {
      fields.name = `${String(fields.name).split(' #')[0]}${suffix}`;
      fields.description = text200(`说明${suffix}`);
    }
  }
  return records;
}

/** 要用前几步的结果（平台的修订号、合并预览的标识）才翻得出来的命令。 */
const chained = ['pr_state', 'candidate', 'merge'];
/** 这一组命令里没有别处的平台状态可读：要读就是把命令放错了位置。 */
const noReads = {
  pull: pullId => Promise.reject(new Error(`unexpected read of pull ${pullId}`)),
  workbench: () => Promise.reject(new Error('unexpected read of the workbench'))
};
/** 测量入口的一步：先翻好的请求，或留给入口翻译的命令。 */
const stepOf = async sent =>
  chained.includes(sent.type) ?
    { command: sent }
  : { type: sent.type, request: await entryRequestOf(seed, sent, noReads) };

/** 一个复合请求：经测量专用入口在同一个请求里执行一组命令；返回测量样本、发出的各步与每一步的结果（命令入口的写法）。 */
async function composite(measure, label, commands) {
  const sent = commands.map(command);
  const steps = await Promise.all(sent.map(stepOf));
  const payload = { teamId: seed.teamId, appId: seed.appId, steps };
  const { sample, result } = await measure.post(label, '/bench/direct-push', payload);
  const replies = Array.isArray(result) ? result.map((reply, index) => adminReplyOf(sent[index], reply)) : [];
  const statuses = Array.isArray(result) ? replies.map(step => step.status) : [sample.status];
  return { sample: { ...sample, steps: statuses }, steps, result: replies };
}

/** 直接推送一档：从主干头登记分支、上传一个改了 `count` 条的版本、建变更请求、请求审核、生成合并预览并合并。 */
async function directPush(measure, state, count, mode, round) {
  const after = (mode === 'one-field' ? oneField : allFields)(state.shared, count, round);
  const commit = taskCommit(state.head, `直接推送 ${count} ${mode}`, diffRecords(state.shared, after, namespaces));
  const taskId = `push-${count}-${mode}-${round}`;
  const { sample, steps, result } = await composite(measure, `direct-push(${count}, ${mode})`, [
    { type: 'task', id: taskId, name: taskId, expectedHead: state.head },
    { type: 'upload', register: null, taskId, expectedHead: state.head, commits: [commit] },
    { type: 'pr', id: taskId, taskId, title: taskId, description: '', target: 'shared' },
    { type: 'pr_state', prId: taskId, status: 'review', expectedRevision: 0 },
    { type: 'candidate', prId: taskId, expectedRevision: 1, resolutions: [] },
    {
      type: 'merge',
      prId: taskId,
      candidateId: '$candidate',
      expectedSource: commit.commitId,
      expectedTarget: state.head
    }
  ]);
  // 单独推送这一批时的请求体大小：平台推送接口收到的那一份
  const uploadBytes = Buffer.byteLength(JSON.stringify(steps[1].request.body));
  const merged = result.length === 6 && result.every(step => step.status === 200);
  if (merged) {
    state.head = result[5].body.head;
    state.shared = after;
  }
  return { ...sample, count, mode, uploadBytes, overLimit: uploadBytes > requestBodyLimit, merged };
}

/** 「合并已推送的分支」：分支登记与上传各自先发（不计入），测量的请求里只有变更请求、请求审核、合并预览与合并。 */
async function mergePushed(measure, state, count, round) {
  const after = oneField(state.shared, count, round);
  const commit = taskCommit(state.head, `已推送 ${count}`, diffRecords(state.shared, after, namespaces));
  const taskId = `pushed-${count}-${round}`;
  await measure.send(`task(pushed ${count})`, { type: 'task', id: taskId, name: taskId, expectedHead: state.head });
  await measure.send(`upload(pushed ${count})`, {
    type: 'upload',
    register: null,
    taskId,
    expectedHead: state.head,
    commits: [commit]
  });
  const { sample, result } = await composite(measure, `merge-pushed(${count})`, [
    { type: 'pr', id: taskId, taskId, title: taskId, description: '', target: 'shared' },
    { type: 'pr_state', prId: taskId, status: 'review', expectedRevision: 0 },
    { type: 'candidate', prId: taskId, expectedRevision: 1, resolutions: [] },
    {
      type: 'merge',
      prId: taskId,
      candidateId: '$candidate',
      expectedSource: commit.commitId,
      expectedTarget: state.head
    }
  ]);
  const merged = result.length === 4 && result.every(step => step.status === 200);
  if (merged) {
    state.head = result[3].body.head;
    state.shared = after;
  }
  return { ...sample, count, merged };
}

async function main() {
  const network = `admin-direct-push-${Math.random().toString(36).slice(2, 10)}`;
  await run('docker', ['network', 'create', network]);
  const cleanups = [() => run('docker', ['network', 'rm', network])];
  try {
    const functions = await measurementFunctions();
    cleanups.push(() => rm(functions, { recursive: true, force: true }));
    const database = await startDatabase(network, cleanups);
    const repository = new CollaborationRepository(database.owner);
    const seeding = performance.now();
    const state = await seedWorkspace(repository, database.owner);
    console.info(`Seeded the workspace in ${Math.round(performance.now() - seeding)} ms`);
    await database.owner.query('VACUUM ANALYZE');
    const measure = await channel(network, database, {}, functions);
    cleanups.unshift(() => measure.edge.stop());
    const samples = [];
    let round = 1;
    for (const count of bulkSizes)
      for (const mode of ['one-field', 'all-fields'])
        samples.push(await directPush(measure, state, count, mode, round++));
    const pushed = await mergePushed(measure, state, Math.max(...bulkSizes), round++);
    const within = samples.filter(sample => sample.count === 5000 && !sample.overLimit);
    const verdict =
      (
        within.length > 0 &&
        within.every(sample => sample.merged && sample.cpuMs <= 1500 && sample.memoryTotalMb <= 128)
      ) ?
        'pass'
      : 'fail';
    const report = {
      generatedAt: new Date().toISOString(),
      environment: {
        edgeRuntime: 'supabase/edge-runtime:v1.74.0',
        limits: { cpuSoftMs: 1000, cpuHardMs: 2000, memoryMb: 256 }
      },
      method:
        '测量专用入口在同一个请求、同一个 worker 里依次执行各步命令（每步经部署的处理函数，认证、授权与事务与线上相同）；cpuMs 为该 worker 的 cpu_time_used（含冷启动、建连与认证），memory 为关闭时的占用',
      criteria: '5000 条一档里请求体不超过 4 MiB 的各组：CPU ≤ 1500 毫秒、内存 ≤ 128 MB',
      samples,
      mergePushed: pushed,
      verdict
    };
    console.info(JSON.stringify({ verdict }));
    if (process.env['BENCH_OUT']) await writeFile(process.env['BENCH_OUT'], `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    for (const cleanup of cleanups) await cleanup().catch(() => undefined);
  }
}

await main();
