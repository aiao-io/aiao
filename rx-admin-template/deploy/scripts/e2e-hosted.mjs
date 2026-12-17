/** ADMIN-US-270 AC#6：在同一次托管发布上运行三端和 RLS，用发布产物和线上函数 ID 核对证据。 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compareFrameworks } from '../../packages/collaboration/scripts/framework-parity.mjs';
import { frameworks } from './lib/paths.mjs';
import { request, run } from './lib/process.mjs';
import { releasePattern } from './lib/releases.mjs';

const rlsFile = 'deployed-rls.spec.ts';
const projects = [...frameworks, 'rls'];

function httpsOrigin(value) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    return null;
  return url.origin;
}

async function readOnline(fetcher, site, getPath, mode, label) {
  try {
    const response = await fetcher(new URL(getPath, site), {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store'
    });
    if (response.ok) return await response[mode]();
  } catch {
    // 公开接口的错误正文和 URL 不进验收记录。
  }
  throw new Error(`${label}读取失败`);
}

/** 用已上传的静态产物和线上公开接口核对三端，结果仅含三份首页的 SHA-256。 */
export async function checkHostedRelease({ directory, release, sites, supabase }, fetcher = request) {
  const checks = await Promise.all(
    frameworks.map(async name => {
      const site = sites[name];
      const [expected, index, config, health] = await Promise.all([
        readFile(path.join(directory, name, 'index.html')),
        readOnline(fetcher, site, '/', 'arrayBuffer', `${name} 首页`),
        readOnline(fetcher, site, '/collaboration-api/config', 'json', `${name} 公开配置`),
        readOnline(fetcher, site, '/collaboration-api/health', 'json', `${name} 健康检查`)
      ]);
      if (expected.length === 0 || !expected.equals(Buffer.from(index)))
        throw new Error(`${name} 首页和本次发布的产物不一致`);
      if (httpsOrigin(config?.supabaseUrl) !== supabase) throw new Error(`${name} 指向了其他 Supabase 项目`);
      if (health?.status !== 'ok' || health.release !== release) throw new Error(`${name} 健康检查没有报告本次发布`);
      return [name, createHash('sha256').update(expected).digest('hex')];
    })
  );
  return Object.fromEntries(checks);
}

/** 核对每个项目的实际通过数，拒绝空报告、不完整的三端矩阵与 RLS 缺项。 */
export function summarizeHostedReport(report) {
  const counts = new Map(projects.map(name => [name, { passed: 0, other: 0 }]));
  function visit(suite, file = suite.file) {
    for (const spec of suite.specs ?? []) {
      for (const item of spec.tests ?? []) {
        const count = counts.get(item.projectName);
        if (!count) continue;
        const correctSuite = (item.projectName === 'rls') === (file === rlsFile);
        const passed =
          correctSuite &&
          item.status === 'expected' &&
          item.expectedStatus === 'passed' &&
          item.results?.length === 1 &&
          item.results[0].status === 'passed';
        count[passed ? 'passed' : 'other']++;
      }
    }
    for (const child of suite.suites ?? []) visit(child, file);
  }
  for (const suite of report?.suites ?? []) visit(suite);
  const passed =
    Array.isArray(report?.errors) &&
    report.errors.length === 0 &&
    [...counts.values()].every(row => row.passed > 0 && row.other === 0) &&
    compareFrameworks(report).length === 0;
  return { passed, projects: Object.fromEntries(counts) };
}

function inputs(argv, env) {
  const { values } = parseArgs({
    args: argv,
    options: { release: { type: 'string' }, artifacts: { type: 'string' }, out: { type: 'string' } }
  });
  if (!releasePattern.test(values.release ?? '') || !values.artifacts || !values.out)
    throw new Error('请指定 --release <发布 ID> --artifacts <三端静态产物根目录> --out <证据 JSON>');
  const urls = (env.ADMIN_E2E_WEB_URLS ?? '').split(',').map(httpsOrigin);
  if (urls.length !== frameworks.length || urls.some(url => url === null) || new Set(urls).size !== urls.length)
    throw new Error('ADMIN_E2E_WEB_URLS 需要三个不同的 HTTPS origin，依次为 React、Angular、Vue');
  const supabase = httpsOrigin(env.ADMIN_E2E_SUPABASE_URL);
  if (supabase === null) throw new Error('ADMIN_E2E_SUPABASE_URL 需要 staging 的 HTTPS origin');
  for (const name of ['ADMIN_E2E_ANON_KEY', 'ADMIN_E2E_SERVICE_KEY', 'ADMIN_E2E_OWNER_DATABASE_URL']) {
    if (!env[name]) throw new Error(`缺少 ${name}`);
  }
  const port = Number(env.ADMIN_E2E_FIXTURES_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ADMIN_E2E_FIXTURES_PORT 需要有效的端口');
  return {
    release: values.release,
    directory: path.resolve(values.artifacts),
    out: path.resolve(values.out),
    sites: Object.fromEntries(frameworks.map((name, i) => [name, urls[i]])),
    supabase
  };
}

/** 先校验部署，再运行夹具。结束后复核相同发布，记录经过验证的运行统计。 */
export async function verifyHostedRun(target, reportFile, runTests, fetcher = request) {
  const startedAt = new Date().toISOString();
  const before = await checkHostedRelease(target, fetcher);
  const testProcessSucceeded = await runTests(reportFile).then(
    () => true,
    () => false
  );
  const report = await readFile(reportFile, 'utf8')
    .then(JSON.parse)
    .catch(() => null);
  const summary = summarizeHostedReport(report);
  const after = await checkHostedRelease(target, fetcher).catch(() => null);
  const releaseVerified = after !== null && frameworks.every(name => before[name] === after[name]);
  return {
    kind: 'hosted-e2e',
    release: target.release,
    startedAt,
    finishedAt: new Date().toISOString(),
    indexSha256: before,
    testProcessSucceeded,
    releaseVerified,
    projects: summary.projects,
    passed: testProcessSucceeded && releaseVerified && summary.passed
  };
}

async function main() {
  const target = inputs(process.argv.slice(2), process.env);
  const temp = await mkdtemp(path.join(tmpdir(), 'admin-hosted-e2e-'));
  try {
    const report = await verifyHostedRun(target, path.join(temp, 'playwright.json'), reportFile =>
      run(
        'pnpm',
        ['nx', 'run', 'admin-collaboration:e2e-deployed', '--', ...projects.flatMap(name => ['--project', name])],
        {
          capture: true,
          quiet: true,
          env: {
            ...process.env,
            NX_DAEMON: 'false',
            NX_NO_CLOUD: 'true',
            NX_TUI: 'false',
            ADMIN_E2E_OUTPUT_DIR: path.join(temp, 'playwright-results'),
            ADMIN_E2E_REPORT: reportFile,
            ADMIN_E2E_SUPABASE_URL: target.supabase,
            ADMIN_E2E_WEB_URLS: frameworks.map(name => target.sites[name]).join(','),
            ADMIN_E2E_COMMANDS_URL: `${target.supabase}/functions/v1/admin-collaboration`
          }
        }
      )
    );
    await mkdir(path.dirname(target.out), { recursive: true });
    await writeFile(target.out, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    console.info(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
