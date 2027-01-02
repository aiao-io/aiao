import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { destinations, rootFileProblems } from './template-root-files.mjs';

const root = new URL('../../', import.meta.url);

/** 一份小清单：`tools` 里单独带走一个文件，`scripts` 只列到下一级。 */
const listed = ['LICENSE', 'tools', 'tools/eslint/react.mjs', 'scripts/ci', 'scripts/release-*'].map(path => ({
  path,
  listedIn: 'list.mjs',
  reason: '用例'
}));
const files = [
  'LICENSE',
  'tools/eslint/react.mjs',
  'tools/eslint/vue.mjs',
  'scripts/ci/plan.mjs',
  'scripts/release-check.mjs',
  'scripts/release-downstream/github.mjs'
];

/** 模板目录之外的全部已提交文件。 */
const tracked = () =>
  execFileSync('git', ['ls-files', '-z', '--', '.', ':(exclude)rx-admin-template'], {
    cwd: fileURLToPath(root),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
    .split('\0')
    .filter(Boolean);

test('管理台模板之外的每个已提交文件都写明了模板搬走时的去向，清单里没有过时的路径', () => {
  const problems = rootFileProblems(tracked());
  assert.equal(problems.length, 0, problems.join('\n\n'));
});

test('补丁、ESLint 配置与 CI 脚本里常有模板要用的：新增的逐个点名，不会归进一整个目录里', () => {
  const added = ['patches/vite@8.4.2.patch', 'scripts/ci/template-e2e-shards.mjs', 'tools/eslint/vue-flat-config.mjs'];
  const problems = rootFileProblems([...tracked(), ...added]);
  assert.equal(problems.length, 1, problems.join('\n\n'));
  for (const file of added) assert.ok(problems[0].includes(`'${file}'`), problems[0]);
});

test('新仓库的 CI 要照着写的用例归 T34：集成任务的接线，与改哪些文件会选中哪些任务', () => {
  for (const name of ['integration-job', 'affected-inputs'])
    assert.equal(destinations.find(({ path }) => path === `scripts/ci/${name}.spec.mjs`)?.task, 'T34', name);
});

test('每条都写了原因；留给后面任务写的，任务号在拆分计划里有', async () => {
  const plan = await readFile(
    new URL('rx-admin-template/requirements/plans/standalone-repository-tasks.md', root),
    'utf8'
  );
  for (const { path, reason, task } of destinations) {
    assert.ok(reason, `${path} 没有写原因`);
    assert.ok(!task || plan.includes(`\n**${task} `), `${path} 写的是 ${task}，拆分计划里没有这个任务`);
  }
});

test('写得更深的一条优先，结尾的 * 管同一开头的一批', () => {
  assert.deepEqual(rootFileProblems(files, listed), []);
});

test('多一个没登记的根文件：点名它，写出要加哪一行、加到哪个文件；模板用得到的另有两处', () => {
  const added = ['.npmrc', 'examples/a.ts', 'examples/b/c.ts', 'scripts/new.mjs'];
  const problems = rootFileProblems([...files, ...added], listed);
  assert.equal(problems.length, 1);
  assert.ok(problems[0].includes("{ paths: ['.npmrc', 'examples', 'scripts/new.mjs'], reason: '"), problems[0]);
  assert.match(problems[0], /scripts\/ci\/template-root-files\.mjs 的 notCarried/);
  assert.match(problems[0], /root-config\.mjs 的 carriedFiles/);
  assert.match(problems[0], /CI.*scripts\/ci\/template-root-files\.mjs 的 writtenLater/);
  assert.ok(
    problems[0].includes("{ task: 'T34', paths: ['.npmrc', 'examples', 'scripts/new.mjs'], reason: '"),
    problems[0]
  );
});

test('登记的路径已经没有了，或者里面的文件都另有更深的一条管着：报出它写在哪份清单里', () => {
  const gone = rootFileProblems(
    files.filter(file => file !== 'LICENSE'),
    listed
  );
  assert.deepEqual(gone, ['list.mjs 登记的 LICENSE 已经没有文件归它管，删掉或者换成新的名字']);
  const covered = rootFileProblems(
    files.filter(file => file !== 'tools/eslint/vue.mjs'),
    listed
  );
  assert.deepEqual(covered, ['list.mjs 登记的 tools 已经没有文件归它管，删掉或者换成新的名字']);
});

test('同一个文件有两条管着、又分不出深浅：去向要唯一，同样的两条只报一次', () => {
  const overlapping = [...listed, { path: 'scripts/release-check.mjs', listedIn: 'other.mjs', reason: '用例' }];
  assert.deepEqual(rootFileProblems(files, overlapping), [
    'scripts/release-*（list.mjs）、scripts/release-check.mjs（other.mjs） 都管着 scripts/release-check.mjs，只留一条'
  ]);
  const twice = [...listed, { path: 'scripts/release-*', listedIn: 'other.mjs', reason: '用例' }];
  assert.equal(rootFileProblems(files, twice).length, 1);
});
