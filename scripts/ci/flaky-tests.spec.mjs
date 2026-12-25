import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { failureReason, renderJob, renderRun, summarizeJob } from './flaky-tests.mjs';

const root = mkdtempSync(join(tmpdir(), 'flaky-tests-'));
after(() => rmSync(root, { recursive: true, force: true }));

const spec = (title, attempts, extra = {}) => ({
  file: 'apps/dev-rx-react-e2e/src/todo.spec.ts',
  line: 12,
  title,
  projectName: 'chromium',
  attempts,
  ...extra
});
const failed = (reason, at = 'todo.spec.ts:20') => ({ reason, at });
const report = (round, tests, project = 'dev-rx-react-e2e') => ({ round, project, tests });
const job = (reports, extra = {}) =>
  summarizeJob({
    key: 'dev-rx-react-e2e-e2e',
    label: 'react',
    projects: ['dev-rx-react-e2e'],
    outcome: 'success',
    rounds: 1,
    reports,
    ...extra
  });

test('失败原因取第一行，去掉终端颜色，截短', () => {
  assert.equal(failureReason('\u001b[31mError: 顺序不对\u001b[39m\n\n期望 1'), 'Error: 顺序不对');
  assert.equal(failureReason('\n\n  TimeoutError: 等太久  \nat x'), 'TimeoutError: 等太久');
  assert.equal(failureReason(undefined), '没有写明原因');
  const long = failureReason(`Error: ${'长'.repeat(500)}`);
  assert.equal([...long].length, 160);
  assert.match(long, /…$/);
});

test('失败原因里的口令、令牌与连接串一律盖住', () => {
  // 现拼，免得密钥扫描把样例当成真的
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJzYW1wbGUifQ', 'c2lnbmF0dXJl'].join('.');
  const secrets = {
    'postgres://admin:s3cret@db:5432/app 连不上': 's3cret',
    [`401 ${jwt}`]: jwt.slice(0, 20),
    'authorization: Bearer abc.def-123': 'abc.def-123',
    '{"password":"hunter2","email":"a@b.c"}': 'hunter2',
    'password=hunter2 rejected': 'hunter2',
    'apikey: "local-key"': 'local-key',
    'ACCESS_TOKEN=tok123': 'tok123',
    'GET http://127.0.0.1/rest?token=tok123&x=1': 'tok123',
    sb_secret_example1234: 'example1234',
    ghp_example1234: 'example1234',
    'key 0f3c9a7b21d84e6f90ab12cd34ef56a7b8': '0f3c9a7b21d84e6f'
  };
  for (const [message, secret] of Object.entries(secrets)) {
    assert.equal(failureReason(message).includes(secret), false, failureReason(message));
  }
  // 截短之前先盖住：令牌跨过截断处时不能留下半截
  assert.equal(failureReason(`${'x '.repeat(70)}${jwt}`).includes('eyJ'), false);
});

test('盖住的只是密钥：普通报错、网址路径与请求标识照留', () => {
  for (const message of [
    'Role fixture failed: 502 An invalid response was received from the upstream server',
    'Error: expect(locator).toBeVisible() failed',
    'page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:8200/entities/list',
    'request 7c9e6679-7425-40de-944b-e07fc1f90ae7 failed'
  ]) {
    assert.equal(failureReason(message), message);
  }
});

test('只列最后通过、前面失败过的用例，写明第几次通过', () => {
  const { flaky, missing } = job([
    report(1, [
      spec('一直通过', [null]),
      spec('第二次通过', [failed('Error: 甲'), null]),
      spec('一直失败', [failed('Error: 乙'), failed('Error: 乙'), failed('Error: 乙')]),
      spec('串行组里跟着重跑', [null, null])
    ])
  ]);
  assert.deepEqual(missing, []);
  assert.deepEqual(
    flaky.map(({ title, passedOn, passedRound, failures }) => ({ title, passedOn, passedRound, failures })),
    [
      {
        title: '第二次通过',
        passedOn: 2,
        passedRound: 1,
        failures: [{ attempts: [1], reason: 'Error: 甲', at: 'todo.spec.ts:20' }]
      }
    ]
  );
});

test('整组重跑才通过的也算：次数跨遍累计，同样的原因合并', () => {
  const same = failed('Error: 顺序不对');
  const { flaky } = job(
    [report(2, [spec('拖动', [null])]), report(1, [spec('拖动', [same, same, failed('Error: 超时')])])],
    { rounds: 2 }
  );
  assert.equal(flaky.length, 1);
  assert.equal(flaky[0].passedOn, 4);
  assert.equal(flaky[0].passedRound, 2);
  assert.deepEqual(
    flaky[0].failures.map(({ attempts, reason }) => [attempts, reason]),
    [
      [[1, 2], 'Error: 顺序不对'],
      [[3], 'Error: 超时']
    ]
  );
});

test('同名用例按项目与哪一端分开算', () => {
  const { flaky } = job([
    report(1, [spec('登录', [failed('Error: 甲'), null]), spec('登录', [null], { projectName: 'react-en' })]),
    report(1, [spec('登录', [null])], 'dev-rx-vue-e2e')
  ]);
  assert.deepEqual(
    flaky.map(entry => [entry.project, entry.projectName]),
    [['dev-rx-react-e2e', 'chromium']]
  );
});

test('没有报告的项目写明是哪一种：缓存、没跑到、跑了没写出来', () => {
  const projects = ['a-e2e', 'b-e2e'];
  const reports = [report(1, [spec('通过', [null])], 'a-e2e')];
  const missing = outcome => job(reports, { projects, outcome }).missing;
  assert.match(missing('success')[0], /^b-e2e：.*缓存/);
  assert.match(missing('skipped')[0], /^b-e2e：.*跑用例之前/);
  assert.match(missing('failure')[0], /^b-e2e：.*没有写出报告/);
  assert.match(job([report(1, [])], { outcome: 'failure' }).missing[0], /^dev-rx-react-e2e：.*一条用例都没跑到/);
});

test('任务摘要：没什么可说时不写，有就列表；竖线、反引号与尖括号不破坏表格', () => {
  assert.equal(renderJob(job([report(1, [spec('通过', [null])])])), '');
  const markdown = renderJob(job([report(1, [spec('a | b <i>c</i>', [failed('Error: `x` | <b>'), null])])]));
  assert.match(markdown, /^### 靠重试才通过的用例：1 条$/m);
  const row = markdown.split('\n').find(line => line.includes('todo.spec.ts:12'));
  assert.equal(row.replaceAll('\\|', '').split('|').length, 6, row);
  assert.match(row, /a \\\| b &lt;i&gt;c&lt;\/i&gt;/);
  assert.match(row, /第 2 次/);
  assert.match(row, /第 1 次：`Error: 'x' \\\| <b>`（todo\.spec\.ts:20）/);
});

test('任务摘要：整组重跑过就写明跑了几遍，哪怕没有靠重试通过的用例', () => {
  const always = failed('Error: 甲');
  const red = job([report(1, [spec('红', [always])]), report(2, [spec('红', [always])])], {
    rounds: 2,
    outcome: 'failure'
  });
  assert.match(renderJob(red), /整组跑了 2 遍/);
  assert.match(renderJob(red), /没有靠重试通过的用例/);
});

test('整轮汇总：总是写一句，列出每个任务的用例和没有统计的任务', () => {
  const matrix = [
    { key: 'dev-rx-react-e2e-e2e', label: 'react' },
    { key: 'light', label: 'light: board, http' }
  ];
  const clean = matrix.map(({ key, label }) => ({ key, label, rounds: 1, flaky: [], missing: [] }));
  assert.match(renderRun(matrix, clean), /没有靠重试通过的用例。2 个 e2e 任务都有统计。/);

  const flaky = job([report(1, [spec('第二次通过', [failed('Error: 甲'), null])])]);
  const markdown = renderRun(matrix, [flaky]);
  assert.match(markdown, /靠重试才通过的用例：1 条/);
  assert.match(markdown, /\| react \|/);
  assert.match(markdown, /light: board, http：没有统计/);
});

test('命令行：任务端读按遍存放的报告，写摘要与给整轮用的文件；整轮端合起来', () => {
  const reports = join(root, 'reports');
  const write = (round, name, content) => {
    mkdirSync(join(reports, `round-${round}`), { recursive: true });
    writeFileSync(join(reports, `round-${round}`, name), content);
  };
  const failure = failed('Error: 甲');
  write(1, 'a-e2e-10.json', JSON.stringify({ project: 'a-e2e', tests: [spec('拖动', [failure, failure, failure])] }));
  write(2, 'a-e2e-11.json', JSON.stringify({ project: 'a-e2e', tests: [spec('拖动', [null])] }));
  write(1, 'b-e2e-12.json', '{"project":"b-e2e","te');
  const summary = join(root, 'job.md');
  const run = args =>
    spawnSync(process.execPath, [fileURLToPath(new URL('./flaky-tests.mjs', import.meta.url)), ...args], {
      encoding: 'utf8',
      env: { ...process.env, E2E_MATRIX: JSON.stringify({ include: [{ key: 'light', label: 'light: a, b' }] }) }
    });
  const collected = join(root, 'collected');
  const jobRun = run([
    'job',
    '--key=light',
    '--label=light: a, b',
    '--projects=a-e2e,b-e2e',
    '--outcome=success',
    `--reports=${reports}`,
    `--out=${join(collected, 'light.json')}`,
    `--summary=${summary}`
  ]);
  assert.equal(jobRun.status, 0, jobRun.stderr);
  const markdown = readFileSync(summary, 'utf8');
  assert.match(markdown, /第 4 次（整组第 2 遍）/);
  assert.match(markdown, /b-e2e：.*读不出来/);

  const total = join(root, 'run.md');
  const totalRun = run(['run', `--dir=${collected}`, `--summary=${total}`]);
  assert.equal(totalRun.status, 0, totalRun.stderr);
  assert.match(readFileSync(total, 'utf8'), /\| light: a, b \|/);

  const empty = join(root, 'empty.md');
  assert.equal(run(['run', `--dir=${join(root, 'nothing')}`, `--summary=${empty}`]).status, 0);
  assert.match(readFileSync(empty, 'utf8'), /light: a, b：没有统计/);
  assert.equal(run(['别的']).status, 1);
});

test('检出目录在符号链接下时照样执行，不会什么都没做却算成功', () => {
  const link = join(root, 'linked');
  symlinkSync(fileURLToPath(new URL('.', import.meta.url)), link);
  assert.equal(spawnSync(process.execPath, [join(link, 'flaky-tests.mjs'), '别的']).status, 1);
});

const workflow = readFileSync(new URL('../../.github/workflows/ci-template.yml', import.meta.url), 'utf8');
const jobBlock = name => workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))[1];
const steps = name => jobBlock(name).split(/^ {6}- /m);
const step = (name, marker) => {
  const found = steps(name).find(block => block.startsWith(`name: ${marker}\n`));
  assert.ok(found, `${name} 里没有「${marker}」`);
  return found;
};

test('接线：两种 e2e 步骤都附加报告器，都只跑一遍', () => {
  for (const name of ['Run E2E', 'Run admin fullstack E2E shard']) {
    const block = step('e2e', name);
    assert.match(block, /PW_TEST_REPORTER: \$\{\{ github\.workspace \}\}\/scripts\/ci\/flaky-reporter\.mjs/);
    assert.match(block, /^ {10}E2E_REPORT_DIR: .*\/e2e-reports\/round-1$/m);
    // 失败就判红，不在外面再套一层重跑：那会把用例的毛病盖住，还要多花一整遍的时间
    assert.equal(block.match(/^ +pnpm .*$/gm).length, 1, name);
    assert.doesNotMatch(block, /\|\|\s*(?:pnpm|round)|\b(?:for|while|until)\b.*;\s*do\b/, name);
  }
  assert.match(step('e2e', 'Run E2E'), /^ {10}pnpm "\$\{args\[@\]\}"$/m);
});

test('接线：列出与上传都不影响红绿，整轮汇总放在 gate 最后，不新增任务', () => {
  const list = step('e2e', 'List tests that passed only on retry');
  assert.match(list, /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
  assert.match(list, /\|\|\n\s+printf /);
  for (const [name, marker] of [
    ['e2e', 'Upload retry summary'],
    ['gate', 'Check out the summary script'],
    ['gate', 'Download retry summaries'],
    ['gate', 'List tests that passed only on retry']
  ]) {
    const block = step(name, marker);
    assert.match(block, /^ {8}continue-on-error: true$/m, `${name} › ${marker}`);
    assert.match(block, /!cancelled\(\)/, `${name} › ${marker}`);
  }
  const names = steps('gate').map(block => block.split('\n')[0]);
  assert.equal(names.at(-1), 'name: List tests that passed only on retry');
  assert.match(step('e2e', 'Upload retry summary'), /name: retries-\$\{\{ matrix\.key \}\}/);
  assert.match(step('gate', 'Download retry summaries'), /pattern: retries-\*/);
});
