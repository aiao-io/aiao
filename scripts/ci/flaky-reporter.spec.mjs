import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * 真跑一遍仓库里装的 Playwright（不开浏览器）。`PW_TEST_REPORTER` 没写进 Playwright 的文档，
 * 升级后失效时要红在这里，而不是让 CI 的汇总悄悄变成“没有报告”。
 */
const fixture = fileURLToPath(new URL('./__fixtures__/flaky-e2e/', import.meta.url));
const reporter = fileURLToPath(new URL('./flaky-reporter.mjs', import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const root = mkdtempSync(join(tmpdir(), 'flaky-reporter-'));
after(() => rmSync(root, { recursive: true, force: true }));

const play = env =>
  spawnSync(process.execPath, [cli, 'test', '--config', join(fixture, 'playwright.config.mjs')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: '1',
      PW_TEST_REPORTER: reporter,
      E2E_REPORT_DIR: join(root, 'unused'),
      NX_TASK_TARGET_PROJECT: 'dev-rx-react-e2e',
      SAMPLE_OUTPUT_DIR: join(root, 'output'),
      ...env
    }
  });

const runPlaywright = (name, env = {}) => {
  const directory = join(root, name);
  const result = play({ E2E_REPORT_DIR: directory, SAMPLE_OUTPUT_DIR: join(root, `${name}-output`), ...env });
  const files = readdirSync(directory);
  return { result, files, reports: files.map(file => JSON.parse(readFileSync(join(directory, file), 'utf8'))) };
};

test('每次运行写一份报告：每条用例的每次尝试，失败只留脱敏后的第一行', () => {
  const { result, files, reports } = runPlaywright('round-1', { SAMPLE_ROUND: '1' });
  assert.equal(result.status, 1);
  assert.equal(files.length, 1);
  assert.match(files[0], /^dev-rx-react-e2e-\d+\.json$/);
  const [report] = reports;
  assert.equal(report.project, 'dev-rx-react-e2e');
  const file = 'scripts/ci/__fixtures__/flaky-e2e/sample.e2e.mjs';
  const attempts = (title, projectName = 'react') => {
    const found = report.tests.find(entry => entry.title === title && entry.projectName === projectName);
    assert.equal(found?.file, file, title);
    return found.attempts;
  };

  assert.deepEqual(attempts('一次通过'), [null]);
  const mismatch = 'Error: expect(received).toBe(expected) // Object.is equality';
  assert.deepEqual(attempts('第二次通过 @bilingual'), [{ reason: mismatch, at: 'sample.e2e.mjs:9' }, null]);
  assert.deepEqual(attempts('第二次通过 @bilingual', 'react-en'), attempts('第二次通过 @bilingual'));
  const third = attempts('第三次通过');
  assert.equal(third[0].reason, 'Error: 连不上 postgres://***@db:5432/app');
  assert.match(third[1].reason, /Test timeout of 200ms exceeded/);
  assert.equal(third[2], null);
  assert.equal(attempts('第一遍三次都失败').filter(Boolean).length, 3);
  assert.deepEqual(attempts('预期失败'), [null], 'test.fail() 的用例失败才算通过');
  assert.equal(
    report.tests.some(entry => entry.title === '跳过'),
    false
  );
  assert.deepEqual(attempts('串行组 › 前一步'), [null, null]);
  assert.equal(attempts('串行组 › 后一步').length, 2);
  assert.equal(JSON.stringify(report).includes('s3cret'), false);
});

test('加上它不影响原来的终端输出与报告', () => {
  const { result } = runPlaywright('round-2');
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /4 flaky/);
  assert.equal(readdirSync(join(root, 'round-2-output-blob')).length, 1);
});

test('服务起不来、一条用例都没跑到时，照样写报告', () => {
  const { result, reports } = runPlaywright('broken', { BROKEN_SERVER: '1' });
  assert.equal(result.status, 1);
  assert.deepEqual(
    reports.map(report => report.tests),
    [[]]
  );
});

test('报告写不出来时只打印原因，不把通过的用例判红', () => {
  writeFileSync(join(root, 'not-a-directory'), '');
  const unwritable = play({ E2E_REPORT_DIR: join(root, 'not-a-directory', 'round-1') });
  assert.equal(unwritable.status, 0, unwritable.stdout);
  assert.match(unwritable.stderr, /靠重试通过的用例没有记下来：.*(ENOTDIR|EEXIST)/);

  const unnamed = play({ NX_TASK_TARGET_PROJECT: '' });
  assert.equal(unnamed.status, 0, unnamed.stdout);
  assert.match(unnamed.stderr, /靠重试通过的用例没有记下来：.*NX_TASK_TARGET_PROJECT/);
});
