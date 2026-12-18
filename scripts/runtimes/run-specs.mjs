/**
 * 跨运行时跑同一组用例（epic-018 的服务端公共包）：把给定的 vitest 用例原样打成一个自包含 ESM 产物
 * （`vitest` 换成 `vitest-shim.mjs`），再分别在 Node、Deno 与 Workers（workerd）里执行，要求每个运行时都全部通过、
 * 且执行的用例名单完全一致。
 *
 * @remarks
 * 运行时（`--runtimes=` 逗号分隔，缺省 `node,edge-runtime,workerd`）：
 * - `node`：子进程里导入产物；
 * - `deno`：本机 Deno CLI 的 `deno test`（可执行文件取 `DENO_BIN`，未设置时用 PATH 里的 deno；找不到即失败，不跳过）；
 * - `edge-runtime`：Supabase Edge Runtime（docker 镜像 `supabase/edge-runtime:v1.74.0`，内置 Deno 2.1.4，与 Edge Function 线上同版本）；
 * - `workerd`：wrangler 的 `unstable_startWorker`（本地 workerd，`nodejs_compat`）。
 * 点名的运行时不可用时直接失败，不改用别的运行时。产物写在包目录的 `test-output/runtimes`（不进仓库）。
 *
 * @example
 * ```bash
 * node ../../scripts/runtimes/run-specs.mjs --runtimes=node,edge-runtime,workerd src/verifier.spec.ts
 * ```
 */
import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const edgeRuntimeImage = 'supabase/edge-runtime:v1.74.0';
/** workerd 的兼容日期：固定，避免随 wrangler 升级悄悄改变运行时语义。 */
const workerdCompatibilityDate = '2026-12-01';

/** 产物里依次执行全部登记用例、收集结果的代码；三种运行时的驱动共用。 */
const runner = [
  'export async function runAll() {',
  '  const results = [];',
  '  for (const { name, fn } of globalThis.__aiaoRuntimeTests) {',
  '    try { await fn(); results.push({ name, ok: true }); }',
  '    catch (error) { results.push({ name, ok: false, error: String(error?.stack ?? error) }); }',
  '  }',
  '  return results;',
  '}',
  ''
].join('\n');

function parseArgs(argv) {
  const runtimes = (
    argv.find(arg => arg.startsWith('--runtimes='))?.slice('--runtimes='.length) ?? 'node,edge-runtime,workerd'
  )
    .split(',')
    .filter(Boolean);
  const specs = argv.filter(arg => !arg.startsWith('--'));
  if (!specs.length) throw new Error('run-specs: 至少给一个用例文件');
  return { runtimes, specs: specs.map(spec => path.resolve(spec)) };
}

async function bundle(specs, output) {
  const entry = path.join(output, 'entry.mjs');
  await writeFile(entry, specs.map(spec => `import ${JSON.stringify(spec)};`).join('\n') + '\n' + runner);
  const outfile = path.join(output, 'specs.js');
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    tsconfigRaw: {},
    alias: { vitest: path.join(here, 'vitest-shim.mjs') },
    external: ['node:*'],
    mainFields: ['module', 'main'],
    // 包的 `sideEffects: false` 会让 esbuild 丢掉只为登记用例而导入的用例文件：这里不按副作用标注摇树
    ignoreAnnotations: true,
    logLevel: 'warning'
  });
  return outfile;
}

async function inNode(specsFile, output) {
  const driver = path.join(output, 'node-driver.mjs');
  await writeFile(
    driver,
    `import { runAll } from ${JSON.stringify(pathToFileURL(specsFile).href)};\n` +
      // AbortSignal.timeout 的计时器不占住 Node 的事件循环：跑用例期间挂一个计时器，免得等超时的用例被当成进程已空闲而退出
      'const alive = setInterval(() => undefined, 1000);\n' +
      'process.stdout.write(JSON.stringify(await runAll()));\n' +
      'clearInterval(alive);\n'
  );
  const { stdout } = await run(process.execPath, [driver], { cwd: output, maxBuffer: 16 * 1024 * 1024 });
  return { version: `node ${process.version}`, results: JSON.parse(stdout) };
}

async function inDeno(specsFile, output) {
  const deno = process.env['DENO_BIN'] || 'deno';
  const driver = path.join(output, 'deno-driver.mjs');
  await writeFile(
    driver,
    "import { runAll } from './specs.js';\n" +
      "Deno.test('runtime cases', async () => { console.log('__RESULTS__' + JSON.stringify(await runAll())); });\n"
  );
  // 不读仓库里的任何配置：Deno 会沿目录向上找 package.json / deno.json 并据此解析，这里只跑自包含的产物
  const { stdout } = await run(deno, ['test', '--no-config', '--quiet', '--allow-all', driver], {
    cwd: output,
    env: { ...process.env, NO_COLOR: '1' },
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024
  }).catch(error => {
    throw new Error(`deno test 无法运行（${deno}）：${error.message}`);
  });
  const line = stdout.split('\n').find(text => text.includes('__RESULTS__'));
  const { stdout: version } = await run(deno, ['--version']);
  return { version: version.split('\n')[0], results: JSON.parse(line.slice(line.indexOf('__RESULTS__') + 11)) };
}

async function healthy(origin) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${origin}/health`).catch(() => undefined);
    if (response?.ok) return;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`Edge Runtime 在 60 秒内没有就绪：${origin}`);
}

async function inEdgeRuntime(specsFile, output) {
  const main = path.join(output, 'edge-main');
  await mkdir(main, { recursive: true });
  await copyFile(specsFile, path.join(main, 'specs.js'));
  await writeFile(
    path.join(main, 'index.ts'),
    [
      "import { runAll } from './specs.js';",
      'Deno.serve(async request => {',
      "  if (new URL(request.url).pathname === '/health') return new Response('ok');",
      '  return Response.json({ deno: Deno.version.deno, results: await runAll() });',
      '});',
      ''
    ].join('\n')
  );
  const container = `aiao-runtime-specs-${process.pid}`;
  await run('docker', [
    'run',
    '-d',
    '--rm',
    '--name',
    container,
    '-p',
    '127.0.0.1::9000',
    '-v',
    `${main}:/home/deno/main:ro`,
    edgeRuntimeImage,
    'start',
    '--main-service',
    '/home/deno/main'
  ]);
  try {
    const { stdout } = await run('docker', ['port', container, '9000/tcp']);
    const origin = `http://127.0.0.1:${stdout.trim().split('\n')[0].split(':').at(-1)}`;
    await healthy(origin);
    const report = await (await fetch(`${origin}/run`)).json();
    return { version: `supabase edge-runtime v1.74.0 (deno ${report.deno})`, results: report.results };
  } finally {
    await run('docker', ['rm', '-f', container]).catch(() => undefined);
  }
}

async function inWorkerd(specsFile, output) {
  const worker = path.join(output, 'worker.mjs');
  await writeFile(
    worker,
    "import { runAll } from './specs.js';\n" +
      'export default { async fetch() { return Response.json({ agent: navigator.userAgent, results: await runAll() }); } };\n'
  );
  process.env['WRANGLER_SEND_METRICS'] = 'false';
  const { unstable_startWorker } = await import('wrangler');
  const instance = await unstable_startWorker({
    entrypoint: worker,
    compatibilityDate: workerdCompatibilityDate,
    compatibilityFlags: ['nodejs_compat'],
    // wrangler 把驱动与用例产物再打成一个模块（不打包时只上传入口文件，导入的产物找不到）
    build: { bundle: true },
    dev: { server: { hostname: '127.0.0.1', port: 0 }, inspector: false, logLevel: 'error' }
  });
  try {
    const report = await (await instance.fetch('http://runtime.test/')).json();
    return { version: `workerd (${report.agent}, compat ${workerdCompatibilityDate})`, results: report.results };
  } finally {
    await instance.dispose();
  }
}

const runtimes = { node: inNode, deno: inDeno, 'edge-runtime': inEdgeRuntime, workerd: inWorkerd };

const { runtimes: selected, specs } = parseArgs(process.argv.slice(2));
const unknown = selected.filter(name => !(name in runtimes));
if (unknown.length) throw new Error(`run-specs: 未知运行时 ${unknown.join(', ')}`);
const output = path.join(process.cwd(), 'test-output', 'runtimes');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const specsFile = await bundle(specs, output);

let failed = false;
let expected;
for (const name of selected) {
  const { version, results } = await runtimes[name](specsFile, output);
  const failures = results.filter(result => !result.ok);
  console.info(`${name} — ${version}: ${results.length - failures.length}/${results.length} passed`);
  for (const result of failures) console.error(`  ✗ ${result.name}\n    ${result.error}`);
  const names = JSON.stringify(results.map(result => result.name));
  expected ??= names;
  if (names !== expected) {
    console.error(`  ✗ ${name} 执行的用例名单与 ${selected[0]} 不一致`);
    failed = true;
  }
  if (failures.length || !results.length) failed = true;
}
if (failed) process.exit(1);
