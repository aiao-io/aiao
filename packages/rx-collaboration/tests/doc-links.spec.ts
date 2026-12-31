import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { brokenLinks, commitLinks, linksOf } from '../scripts/check-doc-links.mjs';
import { glossary } from '../src/glossary.js';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => readFileSync(`${packageRoot}${file}`, 'utf8');
const headings = (text: string) => [...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map(([, title]) => title!);

/** 模板搬走之前的提交：文档指向模板的链接都固定在这里，模板搬走之后照样打得开。 */
const pinned = '1196d0fb';
const templateLinks = commitLinks(read('README.md')).filter(({ file }) => file.split('/')[0] === 'rx-admin-template');

/** CI 的单测任务只检出最新一次提交，取不到更早的；那里由 setup job 跑 `scripts/check-doc-links.mjs`。 */
const pinnedIsLocal = spawnSync('git', ['cat-file', '-e', `${pinned}^{commit}`], { cwd: packageRoot }).status === 0;

describe('README 指向模板的链接（US-605 AC#6）', () => {
  it('没有指向模板目录的相对链接', () => {
    const relative = linksOf(read('README.md')).filter(link => !/^(?:[a-z]+:|#)/.test(link));
    const inTemplate = relative.filter(link =>
      path.posix.join('packages/rx-collaboration', link).startsWith('rx-admin-template')
    );
    expect(inTemplate).toEqual([]);
    expect(relative).toContain('docs/contract.md');
  });

  it('都固定在模板搬走之前的提交', () => {
    expect(templateLinks.length).toBeGreaterThan(0);
    expect(templateLinks.filter(({ commit }) => commit !== pinned)).toEqual([]);
  });

  it.runIf(pinnedIsLocal)('路径与锚点在那次提交里都有', () => {
    expect(brokenLinks(templateLinks)).toEqual([]);
  });

  it('核对器：打不开的链接逐条写明原因，打得开的与代码里的不报', () => {
    const link = (rest: string) => `[x](https://github.com/aiao-io/aiao/${rest})`;
    const readme = 'HEAD/packages/rx-collaboration/README.md';
    const text = [
      link(`blob/${readme}`),
      link(`blob/${readme}#${encodeURIComponent('运行方式')}`),
      link('tree/HEAD/packages/rx-collaboration/src/'),
      link(`tree/${readme}`),
      link('blob/HEAD/packages/rx-collaboration/src'),
      link('blob/HEAD/packages/rx-collaboration/没有这份.md'),
      link(`blob/${readme}#没有这一节`),
      `\`${link('blob/HEAD/代码里的.md')}\``
    ].join('\n');
    expect(brokenLinks(commitLinks(text))).toEqual([
      'HEAD:packages/rx-collaboration/README.md：链接写的是 tree，查到的是 blob',
      'HEAD:packages/rx-collaboration/src：链接写的是 blob，查到的是 tree',
      'HEAD:packages/rx-collaboration/没有这份.md：链接写的是 blob，查到的是 missing',
      'HEAD:packages/rx-collaboration/README.md：没有标题 #没有这一节'
    ]);
  });
});

describe('协作契约（US-605 AC#6）', () => {
  const contract = read('docs/contract.md');

  it('按次序写着 C01～C14 各一节', () => {
    const numbers = headings(contract).flatMap(title => /^C\d\d(?=：)/.exec(title)?.[0] ?? []);
    expect(numbers).toEqual(Array.from({ length: 14 }, (_, index) => `C${String(index + 1).padStart(2, '0')}`));
  });

  it('只写规则：没有故事、Epic 与决策的编号，出处只经 README 的「编号说明」查', () => {
    expect(contract.match(/\b(?:US|EPIC|D)-\d+/g)).toBeNull();
    expect([...new Set(linksOf(contract))]).toEqual(['../README.md#编号说明']);
    expect(headings(read('README.md'))).toContain('编号说明');
  });

  it('C07 的词汇表列全了停用词检查要拦的旧说法', () => {
    const [, section = ''] = /^### 词汇\n(.*?)^### /ms.exec(contract) ?? [];
    expect(glossary.flatMap(({ zh, retiredZh }) => [zh, ...retiredZh]).filter(word => !section.includes(word))).toEqual(
      []
    );
  });
});
