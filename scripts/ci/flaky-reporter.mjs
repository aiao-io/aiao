/**
 * scripts/ci/flaky-reporter.mjs
 *
 * Playwright 报告器：每次运行写一份 `<Nx 项目>-<pid>.json` 到 `E2E_REPORT_DIR`，记下每条用例的每次尝试，
 * 由 `flaky-tests.mjs` 汇总出靠重试才通过的用例。失败只留脱敏后的第一行与位置。
 *
 * CI 用环境变量 `PW_TEST_REPORTER` 把它附加到各项目自己的报告器后面，不写进 `playwright.config.ts`：
 * `@nx/playwright/plugin` 会把配置里报告的输出路径记进任务的 outputs，而这里的路径每遍都不同，
 * 会让整组重跑时已经通过的项目命不中 Nx 缓存、跟着再跑一遍。
 * 这个变量没有写进 Playwright 的文档，`flaky-reporter.spec.mjs` 真跑一遍来钉住它。
 *
 * 不用内置的 `json` 报告器：它只认一个固定文件名，同一个 Nx 目标里连着起几次 Playwright 时后一次会盖掉前一次；
 * 它还会写进 `webServer` 的环境变量与用例的全部输出。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { failureReason } from './flaky-tests.mjs';

const workspace = fileURLToPath(new URL('../../', import.meta.url));

/** 没跑（跳过、串行组里排在失败之后）与被打断的不算一次尝试。 */
const ran = ({ status }) => status !== 'skipped' && status !== 'interrupted';

const failureOf = ({ error }) => ({
  reason: failureReason(error?.message ?? error?.value),
  at: error?.location ? `${basename(error.location.file)}:${error.location.line}` : ''
});

const describeTest = test => {
  // titlePath：根、Playwright 项目、文件、各级 describe、用例名
  const [, projectName, , ...titles] = test.titlePath();
  return {
    file: relative(workspace, test.location.file).split(sep).join('/'),
    line: test.location.line,
    title: titles.join(' › '),
    projectName,
    attempts: test.results.filter(ran).map(result => (result.status === test.expectedStatus ? null : failureOf(result)))
  };
};

const requiredEnv = name => {
  if (!process.env[name]) throw new Error(`缺少环境变量 ${name}`);
  return process.env[name];
};

const writeReport = suite => {
  const directory = requiredEnv('E2E_REPORT_DIR');
  const project = requiredEnv('NX_TASK_TARGET_PROJECT');
  const tests = suite
    .allTests()
    .map(describeTest)
    .filter(({ attempts }) => attempts.length);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${project}-${process.pid}.json`), JSON.stringify({ project, tests }));
};

export default class FlakyReporter {
  /** 不往终端写；不声明的话 Playwright 会以为它写了，就不再补默认的终端输出。 */
  printsToStdio() {
    return false;
  }

  onBegin(_config, suite) {
    this.suite = suite;
  }

  /** 报告器抛错时 Playwright 会把整次运行判成失败。这里只是记录，写不出来就打印原因；摘要里会写明没有报告。 */
  onEnd() {
    try {
      writeReport(this.suite);
    } catch (error) {
      console.error(`靠重试通过的用例没有记下来：${error.message}`);
    }
  }
}
