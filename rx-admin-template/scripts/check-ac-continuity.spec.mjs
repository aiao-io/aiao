import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkAcContinuity, LEGACY_STORIES } from './check-ac-continuity.mjs';

/** 一条故事文件：frontmatter 与 AC 表（`rows` 是每行的预期结果）。 */
function story(id, status, rows) {
  const body = rows.map((expected, index) => `| ${index + 1} | 前置 | 操作 | ${expected} | ✅ |`).join('\n');
  return `---\nid: ${id}\ntitle: 示例\nstatus: ${status}\n---\n\n# ${id}\n\n## 验收标准\n\n| # | 前置条件 | 操作 | 预期结果 | 状态 |\n| --- | --- | --- | --- | --- |\n${body}\n\n## 技术笔记\n`;
}

/**
 * 夹具：30 条旧故事各一条 AC（ADMIN-US-201 两条），两条新故事（ADMIN-US-232 Backlog、ADMIN-US-233 Done），
 * 一份全栈用例文件、一个带 test 目标的 Nx 项目，以及一份全部「保留」的对照表。
 */
async function fixture(t) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'ac-continuity-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const root = path.join(workspace, 'rx-admin-template');
  const stories = path.join(root, 'requirements/stories');
  await mkdir(stories, { recursive: true });
  for (const id of LEGACY_STORIES)
    await writeFile(
      path.join(stories, `${id}.md`),
      story(id, 'Done', id === 'ADMIN-US-201' ? ['旧行为一', '旧行为二'] : ['旧行为'])
    );
  await writeFile(
    path.join(stories, 'ADMIN-US-232.md'),
    story('ADMIN-US-232', 'Backlog', ['需要处理的条目出现在同步中心里', '会话过期时同步组显示会话已过期'])
  );
  await writeFile(path.join(stories, 'ADMIN-US-233.md'), story('ADMIN-US-233', 'Done', ['降权后入口随授权快照收起']));
  await mkdir(path.join(root, 'apps/fullstack-e2e/e2e'), { recursive: true });
  await writeFile(
    path.join(root, 'apps/fullstack-e2e/e2e/shell.spec.ts'),
    "test('真实身份与原子合并', async () => {});\ntest.skip('被跳过的用例', async () => {});\n"
  );
  await mkdir(path.join(workspace, 'packages/rx-collaboration'), { recursive: true });
  await writeFile(
    path.join(workspace, 'packages/rx-collaboration/project.json'),
    JSON.stringify({ name: 'rx-collaboration', targets: { test: {} } })
  );
  const evidence = '`case:apps/fullstack-e2e/e2e/shell.spec.ts::真实身份与原子合并` <br> `nx:rx-collaboration:test`';
  const rows = id =>
    (id === 'ADMIN-US-201' ? [1, 2] : [1]).map(ac => `| ${ac} | 保留 | — | 行为不变 | ${evidence} |`).join('\n');
  const table = LEGACY_STORIES.map(
    id =>
      `## ${id} 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n${rows(id)}\n`
  ).join('\n');
  const file = path.join(root, 'requirements/ac-continuity.md');
  await writeFile(file, `# 旧 AC 连续性对照表\n\n${table}`);
  /** 把对照表里 ADMIN-US-201 的第 `ac` 行换成 `cells`（处置、去向、说明、证据入口）。 */
  const replaceRow = async (ac, cells) => {
    const text = await readFile(file, 'utf8');
    const old = `| ${ac} | 保留 | — | 行为不变 | ${evidence} |`;
    const index = text.indexOf(old, text.indexOf('## ADMIN-US-201 '));
    await writeFile(file, `${text.slice(0, index)}| ${ac} | ${cells.join(' | ')} |${text.slice(index + old.length)}`);
  };
  return { productRoot: root, file, evidence, replaceRow };
}

test('全部旧 AC 恰有一行、处置合法、证据入口有效时通过，并报出行数', async t => {
  const options = await fixture(t);
  const result = await checkAcContinuity(options);
  assert.deepEqual(result.errors, []);
  assert.equal(result.rows, LEGACY_STORIES.length + 1);
});

test('AC#1：缺行、多行、处置为空或非法、指向不存在的故事或 AC 时失败，逐条带故事编号与 AC 编号', async t => {
  const options = await fixture(t);
  const text = await readFile(options.file, 'utf8');
  await writeFile(
    options.file,
    text
      .replace(`| 2 | 保留 | — | 行为不变 | ${options.evidence} |`, '')
      .replace(
        `## ADMIN-US-202 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n`,
        `## ADMIN-US-202 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留 | — | 重复 | ${options.evidence} |\n| 3 | 保留 | — | 多余 | ${options.evidence} |\n`
      )
      .replace(
        `## ADMIN-US-203 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留`,
        `## ADMIN-US-203 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | `
      )
      .replace(
        `## ADMIN-US-204 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留 | —`,
        `## ADMIN-US-204 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 接替 | ADMIN-US-299 AC#1「不存在的故事里的短语」`
      )
      .replace(
        `## ADMIN-US-205 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留 | —`,
        `## ADMIN-US-205 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 接替 | ADMIN-US-232 AC#9「需要处理的条目出现」`
      )
      .replace(
        `## ADMIN-US-206 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留`,
        `## ADMIN-US-206 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 搁置`
      )
      .replace(
        `## ADMIN-US-207 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留 | — | 行为不变`,
        `## ADMIN-US-207 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 作废 | — | —`
      )
      .replace(
        `## ADMIN-US-208 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 保留 | —`,
        `## ADMIN-US-208 示例\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n| 1 | 接替 | 由新故事承担`
      )
  );
  const { errors } = await checkAcContinuity(options);
  assert.deepEqual(errors.sort(), [
    'ADMIN-US-201 AC#2: 对照表缺少这一行',
    'ADMIN-US-202 AC#1: 对照表有 2 行，应恰好一行',
    'ADMIN-US-202 AC#3: 旧故事没有这条 AC',
    'ADMIN-US-203 AC#1: 处置必须是保留、接替、作废之一，实际为「」',
    'ADMIN-US-204 AC#1: 去向故事不存在：ADMIN-US-299',
    'ADMIN-US-205 AC#1: 去向 ADMIN-US-232 AC#9 不存在',
    'ADMIN-US-206 AC#1: 处置必须是保留、接替、作废之一，实际为「搁置」',
    'ADMIN-US-207 AC#1: 作废必须写明理由',
    'ADMIN-US-208 AC#1: 接替必须写明新故事、AC 编号与关键短语'
  ]);
});

test('AC#2：去向的 AC 编号前移后关键短语对不上即失败，改到新编号后通过', async t => {
  const options = await fixture(t);
  await options.replaceRow(1, [
    '接替',
    'ADMIN-US-232 AC#1「会话过期时同步组显示」',
    '会话过期的一半',
    options.evidence
  ]);
  const { errors } = await checkAcContinuity(options);
  assert.deepEqual(errors, ['ADMIN-US-201 AC#1: 去向 ADMIN-US-232 AC#1 那一行找不到关键短语「会话过期时同步组显示」']);
  const text = await readFile(options.file, 'utf8');
  await writeFile(options.file, text.replace('ADMIN-US-232 AC#1「', 'ADMIN-US-232 AC#2「'));
  assert.deepEqual((await checkAcContinuity(options)).errors, []);
});

test('关键短语少于 6 个字时失败', async t => {
  const options = await fixture(t);
  await options.replaceRow(1, ['接替', 'ADMIN-US-233 AC#1「降权」', '降权', '']);
  assert.deepEqual((await checkAcContinuity(options)).errors, [
    'ADMIN-US-201 AC#1: 去向 ADMIN-US-233 AC#1 的关键短语至少 6 个字：「降权」'
  ]);
});

test('AC#3：保留的行与接替故事未 Done 的行必须有证据入口；文件、标题或 Nx 目标不存在、用例被跳过时失败', async t => {
  const options = await fixture(t);
  await options.replaceRow(1, ['保留', '—', '行为不变', '']);
  await options.replaceRow(2, [
    '接替',
    'ADMIN-US-232 AC#1「需要处理的条目出现」',
    '整条接替',
    '`case:apps/fullstack-e2e/e2e/missing.spec.ts::不存在` <br> `case:apps/fullstack-e2e/e2e/shell.spec.ts::被跳过的用例` <br> `case:apps/fullstack-e2e/e2e/shell.spec.ts::没有这条` <br> `nx:rx-collaboration:e2e` <br> `file:scripts/none.mjs` <br> `whatever`'
  ]);
  const { errors } = await checkAcContinuity(options);
  assert.deepEqual(errors, [
    'ADMIN-US-201 AC#1: 缺少保留部分的证据入口',
    'ADMIN-US-201 AC#2: 文件不存在：apps/fullstack-e2e/e2e/missing.spec.ts',
    'ADMIN-US-201 AC#2: 用例被跳过或独占：apps/fullstack-e2e/e2e/shell.spec.ts › 被跳过的用例',
    'ADMIN-US-201 AC#2: 找不到用例：apps/fullstack-e2e/e2e/shell.spec.ts › 没有这条',
    'ADMIN-US-201 AC#2: Nx 目标不存在：rx-collaboration:e2e',
    'ADMIN-US-201 AC#2: 文件不存在：scripts/none.mjs',
    'ADMIN-US-201 AC#2: 证据入口写法无效：whatever（应为 case: / file: / nx:）'
  ]);
});

test('接替故事尚未 Done 而没有证据入口时失败；已 Done 的整条接替可以不登记旧入口', async t => {
  const options = await fixture(t);
  await options.replaceRow(1, ['接替', 'ADMIN-US-232 AC#1「需要处理的条目出现」', '整条接替', '']);
  await options.replaceRow(2, ['接替', 'ADMIN-US-233 AC#1「降权后入口随授权」', '整条接替', '']);
  assert.deepEqual((await checkAcContinuity(options)).errors, ['ADMIN-US-201 AC#1: 接替故事尚未 Done，缺少证据入口']);
});

test('AC#4：只被接替一部分的保留行，接替故事 Done 后两组证据都要有；删掉一组即失败并写明缺哪一组', async t => {
  const options = await fixture(t);
  const both = `保留：\`nx:rx-collaboration:test\` 接替：\`case:apps/fullstack-e2e/e2e/shell.spec.ts::真实身份与原子合并\``;
  await options.replaceRow(1, ['保留', 'ADMIN-US-233 AC#1「降权后入口随授权」', '降权的一半由 233 修订', both]);
  assert.deepEqual((await checkAcContinuity(options)).errors, []);
  const text = await readFile(options.file, 'utf8');
  await writeFile(options.file, text.replace(both, '保留：`nx:rx-collaboration:test`'));
  assert.deepEqual((await checkAcContinuity(options)).errors, [
    'ADMIN-US-201 AC#1: 接替部分的故事已 Done，缺少接替部分的证据入口'
  ]);
  await writeFile(
    options.file,
    (await readFile(options.file, 'utf8')).replace(
      '保留：`nx:rx-collaboration:test`',
      '接替：`case:apps/fullstack-e2e/e2e/shell.spec.ts::真实身份与原子合并`'
    )
  );
  assert.deepEqual((await checkAcContinuity(options)).errors, ['ADMIN-US-201 AC#1: 缺少保留部分的证据入口']);
});

test('部分接替的故事尚未 Done 时只要求保留部分的证据入口', async t => {
  const options = await fixture(t);
  await options.replaceRow(1, [
    '保留',
    'ADMIN-US-232 AC#2「会话过期时同步组」',
    '会话过期的一半由 232 接替',
    '`nx:rx-collaboration:test`'
  ]);
  assert.deepEqual((await checkAcContinuity(options)).errors, []);
});

test('对照表出现非旧故事的分区时失败；缺少对照表文件时报错', async t => {
  const options = await fixture(t);
  const text = await readFile(options.file, 'utf8');
  await writeFile(
    options.file,
    `${text}\n## ADMIN-US-232 新故事\n\n| 旧 AC | 处置 | 去向 | 理由或说明 | 证据入口 |\n| --- | --- | --- | --- | --- |\n`
  );
  assert.deepEqual((await checkAcContinuity(options)).errors, ['ADMIN-US-232: 不是已交付的旧故事，不应出现在对照表']);
  await rm(options.file);
  assert.deepEqual((await checkAcContinuity(options)).errors, ['缺少 requirements/ac-continuity.md']);
});

test('验收台账里的处置计数从对照表派生：一致时通过，漂移或缺这句时失败', async t => {
  const options = await fixture(t);
  const report = path.join(options.productRoot, 'requirements/verification-report.md');
  const total = LEGACY_STORIES.length + 1;
  const sentence = (kept, partial, succeeded, voided) =>
    `| ADMIN-US-269 | 对照表 | 门禁 | ${kept + succeeded + voided} 行旧 AC 逐行登记（保留 ${kept} 行、其中 ${partial} 行部分接替，接替 ${succeeded} 行，作废 ${voided} 行） |\n`;
  await writeFile(report, `# 验收台账\n\n${sentence(total, 0, 0, 0)}`);
  assert.deepEqual((await checkAcContinuity(options)).errors, []);

  await writeFile(report, `# 验收台账\n\n${sentence(total - 1, 0, 1, 0)}`);
  assert.deepEqual((await checkAcContinuity(options)).errors, [
    `verification-report.md: 对照表的处置计数写「保留 ${total - 1} 行、其中 0 行部分接替，接替 1 行，作废 0 行」，应为「保留 ${total} 行、其中 0 行部分接替，接替 0 行，作废 0 行」`
  ]);

  await writeFile(report, '# 验收台账\n');
  assert.deepEqual((await checkAcContinuity(options)).errors, [
    'verification-report.md: 缺少对照表的处置计数（「保留 N 行、其中 M 行部分接替，接替 X 行，作废 Y 行」）'
  ]);
});

test('AC#5：产品根的 test 目标带上对照表校验，与 requirements-check 同级', async () => {
  const project = JSON.parse(await readFile(path.resolve(import.meta.dirname, '../project.json'), 'utf8'));
  assert.ok(project.targets['ac-continuity-check'], '缺少 ac-continuity-check 目标');
  assert.match(project.targets['ac-continuity-check'].options.command, /check-ac-continuity\.mjs/);
  assert.ok(project.targets.test.dependsOn.includes('ac-continuity-check'));
  assert.ok(project.targets.test.dependsOn.includes('requirements-check'));
});

// ——「用例不被跳过」按语法树判，不按文本：分组、选项、条件跳过与注释里的写法都得认。——

const registered = '被登记的用例';
const skipped = file => `ADMIN-US-201 AC#1: 用例被跳过或独占：apps/fullstack-e2e/e2e/${file} › ${registered}`;
const missing = file => `ADMIN-US-201 AC#1: 找不到用例：apps/fullstack-e2e/e2e/${file} › ${registered}`;

/**
 * 对照表 ADMIN-US-201 AC#1 登记 `file` 里的「被登记的用例」。返回一个函数：把 `source` 写成那份用例文件，返回校验报出的错误
 * （每次重新校验，可以连续换写法）。
 */
async function registerVariant(t, file = 'variant.spec.ts') {
  const options = await fixture(t);
  const target = path.join(options.productRoot, 'apps/fullstack-e2e/e2e', file);
  await options.replaceRow(1, ['保留', '—', '行为不变', `\`case:apps/fullstack-e2e/e2e/${file}::${registered}\``]);
  return async source => {
    await writeFile(target, source);
    return (await checkAcContinuity(options)).errors;
  };
}

test('AC#3：用例放在 describe.skip / describe.fixme / skipIf 等跳过的分组里，同样判被跳过', async t => {
  const errorsOf = await registerVariant(t);
  const wrappers = [
    "describe.skip('组', () => {\n  test('被登记的用例', async () => {});\n});",
    "describe('外层', () => {\n  describe.skip('内层', () => {\n    it('被登记的用例', () => {});\n  });\n});",
    "test.describe.skip('组', () => {\n  test('被登记的用例', async () => {});\n});",
    "test.describe.fixme('组', () => {\n  test('被登记的用例', async () => {});\n});",
    "describe.fixme('组', () => {\n  test('被登记的用例', () => {});\n});",
    "describe.todo('组', () => {\n  test('被登记的用例', () => {});\n});",
    "describe.skipIf(process.platform === 'win32')('组', () => {\n  test('被登记的用例', () => {});\n});",
    "describe.runIf(process.env['DB'])('组', () => {\n  test('被登记的用例', () => {});\n});",
    "describe('组', { skip: true }, () => {\n  test('被登记的用例', () => {});\n});"
  ];
  for (const source of wrappers) assert.deepEqual(await errorsOf(source), [skipped('variant.spec.ts')], source);
});

test('AC#3：{ skip: true } 一类选项、skipIf / runIf 包装与 fixme / todo 同样判被跳过', async t => {
  const errorsOf = await registerVariant(t);
  const variants = [
    "test('被登记的用例', { skip: true }, async () => {});",
    "test('被登记的用例', { skip: '没有数据库' }, async () => {});",
    "test('被登记的用例', { retry: 2, skip }, async () => {});",
    "test('被登记的用例', async () => {}, { skip: true });",
    "it('被登记的用例', { todo: true }, () => {});",
    "test.skipIf(process.platform === 'win32')('被登记的用例', async () => {});",
    "it.skipIf(false)('被登记的用例', () => {});",
    "test.runIf(process.env['DB'])('被登记的用例', async () => {});",
    "test.fixme('被登记的用例', async () => {});",
    "test.todo('被登记的用例');",
    "it.skip('被登记的用例', () => {});"
  ];
  for (const source of variants) assert.deepEqual(await errorsOf(source), [skipped('variant.spec.ts')], source);
});

test('AC#3：文件里有 .only 时，登记的用例不管自己有没有标，都不会运行，判独占', async t => {
  const errorsOf = await registerVariant(t);
  const variants = [
    "test.only('被登记的用例', async () => {});",
    "test.only('另一条', async () => {});\ntest('被登记的用例', async () => {});",
    "describe.only('组', () => {\n  test('被登记的用例', () => {});\n});",
    "test('被登记的用例', { only: true }, () => {});"
  ];
  for (const source of variants) assert.deepEqual(await errorsOf(source), [skipped('variant.spec.ts')], source);
});

test('AC#3：没有跳过的写法照常通过：普通分组、运行期的条件跳过、skip: false、别处被跳过的分组、注释里的 describe.skip', async t => {
  const errorsOf = await registerVariant(t);
  const variants = [
    "test('被登记的用例', async () => {});",
    "describe('外层', () => {\n  test.describe('内层', () => {\n    test('被登记的用例', async () => {});\n  });\n});",
    "test('被登记的用例', { skip: false }, async () => {});",
    "test('被登记的用例', { timeout: 5_000, tag: '@bilingual' }, async () => {});",
    // 运行期按环境决定是否执行：登记的入口靠 Nx 目标另行承载（如 rollback-drill 的冒烟），不是静态能判定的跳过
    "test('被登记的用例', async () => {\n  test.skip(!process.env['ADMIN_E2E_SMOKE_TEAM'], '只在回滚演练里运行');\n});",
    "describe.skip('别的组', () => {\n  test('别的用例', () => {});\n});\ntest('被登记的用例', () => {});",
    "// describe.skip('组', () => {\nconst note = 'describe.skip(';\ntest('被登记的用例', () => {});",
    "function register() {\n  test('被登记的用例', () => {});\n}\nregister();"
  ];
  for (const source of variants) assert.deepEqual(await errorsOf(source), [], source);
});

test('AC#3：只在注释或字符串里出现的 test(…) 不算用例，判找不到', async t => {
  const errorsOf = await registerVariant(t);
  const variants = [
    "// test('被登记的用例', async () => {});",
    "/* test('被登记的用例', () => {}); */",
    'const note = "test(\'被登记的用例\'";',
    "page.getByRole('button', { name: '被登记的用例' });"
  ];
  for (const source of variants) assert.deepEqual(await errorsOf(source), [missing('variant.spec.ts')], source);
});

test('AC#3：node:test 的 .mjs 用例文件按同样的规则判', async t => {
  const errorsOf = await registerVariant(t, 'variant.spec.mjs');
  const header = "import { describe, it } from 'node:test';\n";
  assert.deepEqual(await errorsOf(`${header}it('被登记的用例', () => {});`), []);
  assert.deepEqual(
    await errorsOf(`${header}describe('组', { skip: true }, () => {\n  it('被登记的用例', () => {});\n});`),
    [skipped('variant.spec.mjs')]
  );
  assert.deepEqual(await errorsOf(`${header}it('被登记的用例', { skip: true }, () => {});`), [
    skipped('variant.spec.mjs')
  ]);
});
