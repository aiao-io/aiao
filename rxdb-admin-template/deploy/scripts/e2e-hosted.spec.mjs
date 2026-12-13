import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkHostedRelease, summarizeHostedReport, verifyHostedRun } from './e2e-hosted.mjs';

const release = 'r20261207-130000-6fd4442';
const supabase = 'https://staging.example.test';
const frameworks = ['react', 'angular', 'vue'];
const sites = Object.fromEntries(frameworks.map(name => [name, `https://${name}.staging.example.test`]));

async function releaseFixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'admin-hosted-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const page = name => `<title>${name}</title>`;
  for (const name of frameworks) {
    await mkdir(path.join(directory, name));
    await writeFile(path.join(directory, name, 'index.html'), page(name));
  }
  const target = { release, supabase, sites, directory };
  const deployed =
    ({ home = page, id = release, project = supabase } = {}) =>
    async input => {
      const url = new URL(input);
      const name = url.hostname.split('.')[0];
      if (url.pathname === '/') return new Response(home(name));
      if (url.pathname.endsWith('/config')) return Response.json({ supabaseUrl: project });
      return Response.json({ release: id, status: 'ok' });
    };
  return { target, deployed, page };
}

test('三端首页与本次上传的产物一致，并通过改写访问同一托管项目与发布', async t => {
  const { target, deployed, page } = await releaseFixture(t);
  const result = await checkHostedRelease(target, deployed());
  assert.deepEqual(
    result,
    Object.fromEntries(frameworks.map(name => [name, createHash('sha256').update(page(name)).digest('hex')]))
  );
});

test('任一端旧产物、旧函数或另一 Supabase 项目都会阻断发布复验', async t => {
  const { target, deployed, page } = await releaseFixture(t);
  await assert.rejects(
    checkHostedRelease(target, deployed({ home: name => (name === 'vue' ? 'old' : page(name)) })),
    /vue.*首页/
  );
  await assert.rejects(checkHostedRelease(target, deployed({ id: 'wrong-release' })), /健康检查/);
  await assert.rejects(
    checkHostedRelease(target, deployed({ project: 'https://other.example.test' })),
    /Supabase 项目/
  );
});

const projectResult = (projectName, status = 'expected', actual = 'passed', expectedStatus = 'passed') => ({
  projectName,
  status,
  expectedStatus,
  results: [{ status: actual }]
});
const browserResults = () => frameworks.map(name => projectResult(name));
const rlsResult = () => projectResult('rls');
function report(browser = browserResults(), rls = [rlsResult()], errors = []) {
  return {
    errors,
    suites: [
      { file: 'shell/pull.spec.ts', suites: [{ title: '浏览器', specs: [{ title: '拉取', tests: browser }] }] },
      { file: 'deployed-rls.spec.ts', specs: [{ title: 'RLS', tests: rls }] }
    ]
  };
}

test('三端同一组用例与 RLS 都实际通过才算通过', () => {
  assert.deepEqual(summarizeHostedReport(report()), {
    passed: true,
    projects: Object.fromEntries([...frameworks, 'rls'].map(name => [name, { passed: 1, other: 0 }]))
  });
});

test('阻断空报告、缺端、缺 RLS、跳过、重试才通过、预期失败与全局错误', () => {
  const cases = [
    {},
    report(browserResults().slice(0, 2)),
    report(browserResults(), []),
    report(browserResults(), [projectResult('rls', 'skipped', 'skipped')]),
    report([projectResult('react', 'flaky'), ...browserResults().slice(1)]),
    report(browserResults(), [projectResult('rls', 'expected', 'failed', 'failed')]),
    report(browserResults(), [rlsResult()], [{ message: 'runner error' }])
  ];
  for (const item of cases) assert.equal(summarizeHostedReport(item).passed, false);
});

test('任意三端用例集合有差异时，即使每个项目均有通过也失败', () => {
  const item = report();
  item.suites[0].suites[0].specs.push({ title: '少一端', tests: browserResults().slice(0, 2) });
  assert.equal(summarizeHostedReport(item).passed, false);
});

test('发布核对通过才启动测试，完成后记录发布与各项目结果', async t => {
  const { target, deployed } = await releaseFixture(t);
  const file = path.join(target.directory, 'report.json');
  let calls = 0;
  const run = async output => {
    calls++;
    await writeFile(output, JSON.stringify(report()));
  };
  await assert.rejects(verifyHostedRun(target, file, run, deployed({ id: 'old' })), /健康检查/);
  assert.equal(calls, 0);
  const result = await verifyHostedRun(target, file, run, deployed());
  assert.equal(calls, 1);
  assert.equal(result.release, release);
  assert.equal(result.passed, true);
  assert.equal(result.releaseVerified, true);
});

test('即便测试报告全绿，运行中切换发布或测试进程失败也不可通过', async t => {
  const { target, deployed } = await releaseFixture(t);
  const fixture = path.join(target.directory, 'report.json');
  let online = deployed();
  const fetcher = (...args) => online(...args);
  const changed = await verifyHostedRun(
    target,
    fixture,
    async file => {
      await writeFile(file, JSON.stringify(report()));
      online = deployed({ id: 'rolled-back' });
    },
    fetcher
  );
  assert.equal(changed.passed, false);
  assert.equal(changed.releaseVerified, false);
  assert.equal(changed.testProcessSucceeded, true);
  const failed = await verifyHostedRun(
    target,
    fixture,
    async file => {
      await writeFile(file, JSON.stringify(report()));
      throw new Error('test process exit status 1');
    },
    deployed()
  );
  assert.equal(failed.passed, false);
  assert.equal(failed.testProcessSucceeded, false);
  assert.equal(failed.releaseVerified, true);
});
