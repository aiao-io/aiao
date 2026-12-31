import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

/**
 * extras job 的接线：setup 查询到的每个文档与产物目标都要并进项目集，也都要在 job 里跑。漏掉一处不会让任何检查变红，那个目标只是再也不跑。
 * 协作包的打包试装（`pack-consumer`）还要发布标签与 chromium。
 */
const workflow = await readFile(new URL('../../.github/workflows/ci-template.yml', import.meta.url), 'utf8');

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = name => {
  const block = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};
const setup = jobBlock('setup');
const extras = jobBlock('extras');

/** extras 里实际跑的目标。 */
const command = extras.match(/run-many -t ([^"]*?)-p "\$PROJECTS"/)?.[1] ?? '';
const running = command.split(/[\s\\]+/).filter(Boolean);

test('extras 跑的每个目标都在 setup 里查询过，并且并进了项目集', () => {
  const queried = setup.match(/TARGETS=\(([\s\S]*?)\)/)[1].split(/\s+/);
  const union = setup.match(/EXTRAS_JSON=\$\(([\s\S]*?)unique'\)/)[1];
  const merged = union.slice(union.lastIndexOf("'")).match(/\$\w/g);
  assert.ok(running.includes('release-consumers') && running.includes('pack-consumer'), running.join(' '));
  for (const target of running) {
    assert.ok(queried.includes(target), `TARGETS 里没有 ${target}`);
    const variable = setup.match(new RegExp(`(\\w+_JSON)=\\$\\(projects_json ${target}\\)`))?.[1];
    assert.ok(variable, `没有取 ${target} 的项目集`);
    const name = union.match(new RegExp(`--argjson (\\w) "\\$${variable}"`))?.[1];
    assert.ok(name, `${variable} 没有传给 EXTRAS_JSON`);
    assert.ok(merged.includes(`$${name}`), `$${name} 没有加进并集`);
  }
});

test('打包之前先取发布标签的全部内容、装好 chromium：协作包拿标签核对用没用没发布的平台能力', () => {
  const steps = [
    './.github/actions/playwright-chromium',
    // 少了 --no-filter 不会变红，只会慢：标签里与 HEAD 不同的文件一个一个临时下载
    "git fetch --no-tags --no-filter --depth=1 origin '+refs/tags/v*:refs/tags/v*'",
    'run-many -t check-doc-code'
  ].map(step => extras.indexOf(step));
  assert.ok(!steps.includes(-1), `缺步骤，各步的位置：${steps}`);
  assert.deepEqual(
    steps,
    steps.toSorted((a, b) => a - b)
  );
});

test('试装真的打包，先构建它要装的平台包', async () => {
  const project = JSON.parse(await readFile(new URL('../../packages/rx-collaboration/project.json', import.meta.url)));
  const target = project.targets['pack-consumer'];
  assert.equal(target.options.command, 'node scripts/audit/collaboration-consumer.mjs');
  assert.deepEqual(target.dependsOn, ['^build']);
});
