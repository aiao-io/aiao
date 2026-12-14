import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  agreedRelease,
  frameworkParity,
  parseRunArgs,
  releaseAssociation,
  runProblems,
  smokeOutcome,
  summarizeReport
} from './lib/e2e-run.mjs';

/** 对部署地址跑 e2e 的纯逻辑（ADMIN-US-270 AC#5、AC#6、AC#10 的本地口径）：参数、报告汇总、发布核对与通过判定。 */
const release = 'r20261213-125328-8458ed3';
const other = 'r20261213-130115-8458ed3';
const frameworks = ['react', 'angular', 'vue'];

/** 一份 Playwright JSON 报告：`tests` 是同一条用例在各项目上的结果，`stats` 是报告的统计。 */
function report(tests, stats = {}) {
  return {
    stats,
    suites: [
      {
        title: 'collaboration.spec.ts',
        file: 'collaboration.spec.ts',
        specs: [],
        suites: [{ title: '协作', specs: [{ title: '推送与合并', tests }] }]
      }
    ]
  };
}
const outcome = (projectName, status = 'expected') => ({ projectName, status });

/** 运行前后各处读数都指向同一个发布的观测。 */
function observation(id = release, change = {}) {
  return {
    current: id,
    functions: id,
    health: { status: 200, release: id },
    sites: Object.fromEntries(frameworks.map(name => [name, { index: true, release: id }])),
    ...change
  };
}

/** 一条干净的运行记录（e2e-deployed 写进 acceptance.jsonl 的字段）。 */
function record(change = {}) {
  return {
    kind: 'e2e',
    expected: 55,
    unexpected: 0,
    skipped: 0,
    flaky: 0,
    cleanup: null,
    parity: [],
    releaseBefore: release,
    releaseAfter: release,
    releaseVerified: true,
    ...change
  };
}

describe('参数', () => {
  it('CI 第 5 步的命令：多个 --project 写成 --project=<名>，用例文件原样跟在后面，Playwright 不会把文件当成项目名', () => {
    const parsed = parseRunArgs([
      '--project',
      'react',
      '--project',
      'angular',
      '--project',
      'vue',
      '--project',
      'rls',
      'e2e/collaboration.spec.ts',
      'e2e/deployed-rls.spec.ts'
    ]);
    assert.deepEqual(parsed, {
      otpSeconds: null,
      args: [
        '--project=react',
        '--project=angular',
        '--project=vue',
        '--project=rls',
        'e2e/collaboration.spec.ts',
        'e2e/deployed-rls.spec.ts'
      ],
      projects: ['react', 'angular', 'vue', 'rls'],
      kind: 'e2e'
    });
  });

  it('--project=<名> 与其他 Playwright 参数原样转交', () => {
    const parsed = parseRunArgs(['--project=vue', '--grep', 'Presence', 'e2e/collaboration.spec.ts']);
    assert.deepEqual(parsed.args, ['--project=vue', '--grep', 'Presence', 'e2e/collaboration.spec.ts']);
    assert.deepEqual(parsed.projects, ['vue']);
  });

  it('--otp <秒>：只跑三端的 otp 项目，其余参数照转', () => {
    assert.deepEqual(parseRunArgs(['--otp', '20']), {
      otpSeconds: 20,
      args: ['--project=otp-react', '--project=otp-angular', '--project=otp-vue'],
      projects: ['otp-react', 'otp-angular', 'otp-vue'],
      kind: 'otp'
    });
    assert.deepEqual(parseRunArgs(['--grep', 'x', '--otp', '5']).args, [
      '--project=otp-react',
      '--project=otp-angular',
      '--project=otp-vue',
      '--grep',
      'x'
    ]);
  });

  it('回滚演练的冒烟项目记为 smoke', () => {
    const parsed = parseRunArgs(['--project', 'smoke-react', '--project', 'smoke-angular', '--project', 'smoke-vue']);
    assert.equal(parsed.kind, 'smoke');
    assert.deepEqual(parsed.projects, ['smoke-react', 'smoke-angular', 'smoke-vue']);
  });

  it('--otp 不是正整数、--project 缺项目名时报错', () => {
    for (const argv of [['--otp'], ['--otp', '0'], ['--otp', 'abc'], ['--otp', '1.5']])
      assert.throws(() => parseRunArgs(argv), /--otp 需要一个正整数秒数/);
    for (const argv of [['--project'], ['--project', '--grep', 'x'], ['--project=']])
      assert.throws(() => parseRunArgs(argv), /--project 后面要跟一个项目名/);
  });
});

describe('报告汇总', () => {
  it('统计取自报告的 stats，失败与跳过的用例按「项目 › 标题」列出（含嵌套套件）', () => {
    const summary = summarizeReport(
      report([outcome('react'), outcome('angular', 'unexpected'), outcome('vue', 'skipped')], {
        expected: 1,
        unexpected: 1,
        skipped: 1,
        flaky: 0,
        duration: 1234.6
      })
    );
    assert.deepEqual(summary, {
      expected: 1,
      unexpected: 1,
      skipped: 1,
      flaky: 0,
      durationMs: 1235,
      failures: ['angular › 推送与合并'],
      skippedTests: ['vue › 推送与合并']
    });
  });

  it('报告没有 stats 与套件时各项为 0', () => {
    assert.deepEqual(summarizeReport({}), {
      expected: 0,
      unexpected: 0,
      skipped: 0,
      flaky: 0,
      durationMs: 0,
      failures: [],
      skippedTests: []
    });
  });
});

describe('在线发布的核对', () => {
  it('current、函数链接、函数健康检查与三端（首页、经改写访问的函数）都是同一个发布', () => {
    assert.deepEqual(agreedRelease(observation()), { release, problems: [] });
  });

  it('current 没有指向发布时不再往下比', () => {
    assert.deepEqual(agreedRelease(observation(release, { current: null })), {
      release: null,
      problems: ['current 链接没有指向任何发布']
    });
  });

  it('任何一处不是 current 指向的发布都不算一致，并写明是哪一处', () => {
    const cases = [
      [{ functions: other }, /函数链接指向 r20261213-130115/],
      [{ functions: null }, /函数链接指向 无/],
      [{ health: { status: 200, release: other } }, /函数健康检查报告的发布是 r20261213-130115.*HTTP 200/],
      [
        { health: { status: null, release: null, error: 'fetch failed' } },
        /函数健康检查报告的发布是 无（fetch failed）/
      ],
      [{ sites: { ...observation().sites, vue: { index: false, release } } }, /vue 送出的首页不是发布/],
      [{ sites: { ...observation().sites, angular: { index: true, release: other } } }, /angular 经改写访问的函数/],
      [
        { sites: { ...observation().sites, react: { index: false, release: null, error: 'HTTP 502' } } },
        /react 读取失败：HTTP 502/
      ],
      [{ sites: { react: { index: true, release }, angular: { index: true, release } } }, /vue 没有读数/]
    ];
    for (const [change, message] of cases) {
      const result = agreedRelease(observation(release, change));
      assert.equal(result.release, null, JSON.stringify(change));
      assert.match(result.problems.join('；'), message);
    }
  });

  it('运行前后都一致且是同一个发布才算核对过', () => {
    const ok = agreedRelease(observation());
    assert.deepEqual(releaseAssociation(ok, ok), {
      releaseBefore: release,
      releaseAfter: release,
      releaseVerified: true,
      releaseProblems: []
    });
    const switched = agreedRelease(observation(other));
    assert.equal(releaseAssociation(ok, switched).releaseVerified, false);
    const broken = agreedRelease(observation(release, { functions: other }));
    const association = releaseAssociation(ok, broken);
    assert.equal(association.releaseVerified, false);
    assert.equal(association.releaseAfter, null);
    assert.match(association.releaseProblems[0], /^运行后：函数链接指向/);
    const none = { release: null, problems: ['current 链接没有指向任何发布'] };
    assert.equal(releaseAssociation(none, none).releaseVerified, false);
    assert.equal(
      releaseAssociation({ release: '', problems: [] }, { release: '', problems: [] }).releaseVerified,
      false
    );
  });
});

describe('三端比对', () => {
  const all = ['react', 'angular', 'vue', 'rls'];
  it('三端项目都跑了才比对：一致时为空数组', () => {
    assert.deepEqual(frameworkParity(report([outcome('react'), outcome('angular'), outcome('vue')]), all), []);
  });

  it('某一端跳过或缺少用例即有差异', () => {
    const skipped = frameworkParity(report([outcome('react'), outcome('angular'), outcome('vue', 'skipped')]), all);
    assert.match(skipped.join('\n'), /vue 跳过了用例/);
    const missing = frameworkParity(report([outcome('react'), outcome('angular')]), all);
    assert.match(missing.join('\n'), /vue/);
  });

  it('只跑了部分项目（RLS、otp、冒烟或单独一端）时不比对', () => {
    for (const projects of [['rls'], ['otp-react', 'otp-angular', 'otp-vue'], ['react'], ['smoke-react']])
      assert.equal(frameworkParity(report([outcome('react')]), projects), null);
  });

  it('没有指定项目（全部项目都跑）时照常比对', () => {
    assert.deepEqual(frameworkParity(report([outcome('react'), outcome('angular'), outcome('vue')]), []), []);
  });
});

describe('一次运行算不算通过', () => {
  it('全部通过、没有跳过、发布核对过、三端一致：没有问题', () => {
    assert.deepEqual(runProblems(record()), []);
  });

  it('用例全部自行跳过时不算通过（以前只看失败数，会当成通过）', () => {
    const problems = runProblems(record({ expected: 0, skipped: 3 }));
    assert.deepEqual(problems, ['跳过 3 例（用例自行跳过不算通过）', '没有一例通过']);
  });

  it('有一例跳过、一例都没跑、有失败、发布没核对过、三端不一致、清理失败，各自是一条问题', () => {
    assert.deepEqual(runProblems(record({ skipped: 1 })), ['跳过 1 例（用例自行跳过不算通过）']);
    assert.deepEqual(runProblems(record({ expected: 0 })), ['没有一例通过']);
    assert.deepEqual(runProblems(record({ expected: undefined })), ['没有一例通过']);
    assert.deepEqual(runProblems(record({ unexpected: 2 })), ['失败 2 例']);
    assert.deepEqual(runProblems(record({ releaseAfter: null, releaseVerified: false })), [
      `运行前后在线的发布没有核对一致（运行前 ${release}，运行后 无）`
    ]);
    assert.deepEqual(runProblems(record({ parity: ['vue 跳过了用例：x', 'vue 缺少用例：y'] })), ['三端不一致 2 处']);
    assert.deepEqual(runProblems(record({ cleanup: { removed: 2, failures: ['a', 'b'] } })), [
      '清理 AC#4 用例账号失败 2 个'
    ]);
    assert.deepEqual(runProblems(record({ cleanup: { removed: 3, failures: [] }, parity: null })), []);
  });
});

describe('回滚演练的冒烟', () => {
  const smoke = change => record({ kind: 'smoke', expected: 3, parity: null, ...change });

  it('进程正常退出、这次只追加了一条冒烟记录、它通过且跑在回滚目标上：passed', () => {
    assert.equal(smokeOutcome({ error: null, runs: [smoke()], release }), 'passed');
  });

  it('进程正常退出但用例全部跳过：不算通过', () => {
    assert.equal(
      smokeOutcome({ error: null, runs: [smoke({ expected: 0, skipped: 3 })], release }),
      'failed: 跳过 3 例（用例自行跳过不算通过）；没有一例通过'
    );
  });

  it('没有冒烟记录、跑在别的发布上或进程失败：不算通过', () => {
    assert.equal(smokeOutcome({ error: null, runs: [], release }), 'failed: 这次冒烟应追加 1 条运行记录，实际 0 条');
    assert.equal(
      smokeOutcome({ error: null, runs: [smoke(), smoke()], release }),
      'failed: 这次冒烟应追加 1 条运行记录，实际 2 条'
    );
    assert.equal(
      smokeOutcome({ error: null, runs: [record({ expected: 3, parity: null })], release }),
      'failed: 这次冒烟应追加 1 条运行记录，实际 0 条'
    );
    assert.equal(
      smokeOutcome({ error: null, runs: [smoke({ releaseBefore: other, releaseAfter: other })], release }),
      `failed: 冒烟跑在发布 ${other} 上，应是 ${release}`
    );
    assert.equal(
      smokeOutcome({ error: new Error('node e2e-deployed.mjs 退出码 1'), runs: [smoke({ unexpected: 1 })], release }),
      'failed: 冒烟进程失败：node e2e-deployed.mjs 退出码 1；失败 1 例'
    );
  });
});
