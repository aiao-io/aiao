import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line @nx/enforce-module-boundaries -- 根脚本不是包；锚点的算法与需求门禁用同一份
import { headingSlug, maskCode } from '../../../scripts/audit/requirements-consistency.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => readFileSync(`${packageRoot}${file}`, 'utf8');
/** 一份文档里全部链接的地址，代码里的不算。 */
const links = (file: string) => [...maskCode(read(file)).matchAll(/\]\(([^()\s]+)\)/g)].map(([, target]) => target!);
const headings = (text: string) => [...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map(([, title]) => title!);

/** 模板搬走之前的提交：文档指向模板的链接都固定在这里，模板搬走之后照样打得开。 */
const pinned = '1196d0fb';
const github = /^https:\/\/github\.com\/aiao-io\/aiao\/(blob|tree)\/([^/#]+)\/([^#]+)(?:#(.+))?$/;

interface TemplateLink {
  readonly view: string;
  readonly commit: string;
  readonly file: string;
  readonly anchor?: string;
}

const templateLinks = links('README.md').flatMap((link): TemplateLink[] => {
  const [, view = '', commit = '', file = '', anchor] = github.exec(link) ?? [];
  return file.split('/')[0] === 'rx-admin-template' ? [{ view, commit, file, anchor }] : [];
});

const git = (args: string[], input?: string) =>
  execFileSync('git', args, { cwd: packageRoot, encoding: 'utf8', input });
/** CI 的单测任务只检出最新一次提交，取不到更早的。 */
const pinnedIsLocal = spawnSync('git', ['cat-file', '-e', `${pinned}^{commit}`], { cwd: packageRoot }).status === 0;

/** 提交里一份文档的全部标题锚点。 */
const slugsAt = (target: string) => headings(git(['show', target])).map(headingSlug);

/** 在固定的提交里打不开的链接，每条写明原因：路径不在、文件与目录写反了、没有那个标题。 */
function brokenLinks(targets: readonly TemplateLink[]): string[] {
  const paths = targets.map(({ commit, file }) => `${commit}:${file.replace(/\/$/, '')}`);
  const types = git(['cat-file', '--batch-check=%(objecttype)'], `${paths.join('\n')}\n`).split('\n');
  return targets.flatMap(({ view, anchor }, index) => {
    const target = paths[index]!;
    if (types[index] !== view) return [`${target}：链接写的是 ${view}，查到的是 ${types[index]}`];
    if (!anchor || slugsAt(target).includes(decodeURIComponent(anchor))) return [];
    return [`${target}：没有标题 #${anchor}`];
  });
}

describe('README 指向模板的链接（US-605 AC#6）', () => {
  it('没有指向模板目录的相对链接', () => {
    const relative = links('README.md').filter(link => !/^(?:[a-z]+:|#)/.test(link));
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
});

describe('协作契约（US-605 AC#6）', () => {
  const contract = read('docs/contract.md');

  it('按次序写着 C01～C14 各一节', () => {
    const numbers = headings(contract).flatMap(title => /^C\d\d(?=：)/.exec(title)?.[0] ?? []);
    expect(numbers).toEqual(Array.from({ length: 14 }, (_, index) => `C${String(index + 1).padStart(2, '0')}`));
  });

  it('只写规则：没有故事、Epic 与决策的编号，出处只经 README 的「编号说明」查', () => {
    expect(contract.match(/\b(?:US|EPIC|D)-\d+/g)).toBeNull();
    expect([...new Set(links('docs/contract.md'))]).toEqual(['../README.md#编号说明']);
    expect(headings(read('README.md'))).toContain('编号说明');
  });
});
