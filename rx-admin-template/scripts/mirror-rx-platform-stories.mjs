/**
 * 生成 `requirements/external/rx-platform-stories.json`：平台仓库 aiao-io/aiao 的故事清单。故事 frontmatter 的 `capabilities` 引用平台故事
 * （`rx:US-XXX`），`check-requirements.mjs` 对着这份清单核对，旁边不用有平台仓库。
 *
 * 清单固定在一个提交上。引用了清单里还没有的平台故事，或者升级 `@aiao/*` 时，重新生成：
 *
 *   node scripts/mirror-rx-platform-stories.mjs <aiao 检出目录> <标签或提交>
 *
 * 提交要已经在 aiao-io/aiao 的 `main` 上，清单里的地址才打得开。只读检出里的 git 对象，不看也不改它的工作区。
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const output = path.join(import.meta.dirname, '../requirements/external/rx-platform-stories.json');

/** 一个字段的原文：平台仓库有标题含 `: ` 的故事，按 YAML 解析会报错。 */
function fieldOf(frontmatter, name) {
  const written = new RegExp(`^${name}:[ \\t]*(\\S.*)$`, 'm').exec(frontmatter)?.[1].trimEnd() ?? '';
  return /^(['"]).*\1$/.test(written) ? written.slice(1, -1) : written;
}

/**
 * 平台仓库在一个提交里的全部故事，按路径排序。
 *
 * @param {string} checkout 平台仓库的检出目录
 * @param {string} ref 标签或提交
 * @returns {{ id: string, title: string, path: string, url: string }[]}
 */
export function platformStories(checkout, ref) {
  const git = (...args) =>
    execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const commit = git('rev-parse', '--verify', `${ref}^{commit}`).trim();
  const storyOf = file => {
    const id = path.posix.basename(file).slice(0, 'US-000'.length);
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(git('show', `${commit}:${file}`))?.[1];
    // 同编号的附件（验证记录、方案对比）没有 frontmatter
    if (frontmatter === undefined) return [];
    const title = fieldOf(frontmatter, 'title');
    if (fieldOf(frontmatter, 'id') !== id || !title)
      throw new Error(`${file}：frontmatter 的 id 与文件名不符，或缺 title`);
    return [{ id, title, path: file, url: `https://github.com/aiao-io/aiao/blob/${commit}/${file}` }];
  };
  const stories = git('ls-tree', '-r', '-z', '--name-only', commit, 'requirements/stories')
    .split('\0')
    .filter(file => /\/US-\d{3}-[^/]+\.md$/.test(file))
    .sort()
    .flatMap(storyOf);
  for (const [id, same] of Map.groupBy(stories, story => story.id))
    if (same.length > 1) throw new Error(`平台故事编号 ${id} 重复：${same.map(story => story.path).join('、')}`);
  return stories;
}

function main([checkout, ref]) {
  if (!checkout || !ref) {
    console.error('用法：node scripts/mirror-rx-platform-stories.mjs <aiao 检出目录> <标签或提交>');
    process.exitCode = 1;
    return;
  }
  const stories = platformStories(checkout, ref);
  writeFileSync(output, `${JSON.stringify(stories, null, 2)}\n`);
  console.log(`${stories.length} 条平台故事写进 ${path.relative(process.cwd(), output)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
