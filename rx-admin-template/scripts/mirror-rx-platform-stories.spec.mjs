import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { platformStories } from './mirror-rx-platform-stories.mjs';

const story = (id, title = '示例') => `---\nid: ${id}\ntitle: ${title}\nstatus: Backlog\n---\n\n# 用户故事\n`;

/** 一个临时的平台仓库：`files` 是 `requirements/stories/` 下的文件，写完提交一次。 */
async function platform(t, files) {
  const checkout = await mkdtemp(path.join(tmpdir(), 'platform-stories-'));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(checkout, 'requirements/stories', file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('add', '.');
  const identity = ['user.name=t', 'user.email=t@localhost', 'commit.gpgsign=false'].flatMap(value => ['-c', value]);
  git(...identity, 'commit', '--quiet', '--no-verify', '-m', 'stories');
  return { checkout, commit: git('rev-parse', 'HEAD') };
}

test('按提交列出平台故事的编号、标题、路径与固定地址；同目录的附件与模板不列', async t => {
  const { checkout, commit } = await platform(t, {
    'domain/US-526-workbench.md': story('US-526', '工作台: 管理端'),
    'adapter/US-201-sqlite.md': story('US-201', "'SQLite 适配器'"),
    'domain/US-526-evidence.md': '# 验证记录\n',
    'story.template.md': story('US-XXX')
  });
  // 没提交的改动不算
  await writeFile(path.join(checkout, 'requirements/stories/domain/US-999-draft.md'), story('US-999'));
  const url = file => `https://github.com/aiao-io/aiao/blob/${commit}/requirements/stories/${file}`;
  assert.deepEqual(platformStories(checkout, 'HEAD'), [
    {
      id: 'US-201',
      title: 'SQLite 适配器',
      path: 'requirements/stories/adapter/US-201-sqlite.md',
      url: url('adapter/US-201-sqlite.md')
    },
    {
      id: 'US-526',
      title: '工作台: 管理端',
      path: 'requirements/stories/domain/US-526-workbench.md',
      url: url('domain/US-526-workbench.md')
    }
  ]);
});

test('编号与文件名不符、缺标题、两条故事同一个编号时报错，不生成半份清单', async t => {
  const wrong = await platform(t, { 'a/US-201-x.md': story('US-202') });
  assert.throws(() => platformStories(wrong.checkout, 'HEAD'), /US-201-x\.md/);
  const untitled = await platform(t, { 'a/US-201-x.md': '---\nid: US-201\n---\n' });
  assert.throws(() => platformStories(untitled.checkout, 'HEAD'), /US-201-x\.md/);
  const twice = await platform(t, { 'a/US-201-x.md': story('US-201'), 'b/US-201-y.md': story('US-201') });
  assert.throws(() => platformStories(twice.checkout, 'HEAD'), /US-201-x\.md.*US-201-y\.md/);
});

// 平台仓库不在旁边时没法重新生成来比对，手改或合并冲突改坏的清单只有这里拦得住
test('提交进来的清单：编号与文件名一致且不重复，每条的地址都固定在同一个提交', async () => {
  const file = path.join(import.meta.dirname, '../requirements/external/rx-platform-stories.json');
  const stories = JSON.parse(await readFile(file, 'utf8'));
  const [commit] = /[0-9a-f]{40}/.exec(stories[0].url);
  for (const { id, path: target, url } of stories) {
    assert.equal(id, path.posix.basename(target).slice(0, 'US-000'.length));
    assert.equal(url, `https://github.com/aiao-io/aiao/blob/${commit}/${target}`);
  }
  const ids = stories.map(({ id }) => id);
  assert.deepEqual(
    ids.filter((id, index) => ids.indexOf(id) !== index),
    []
  );
});
