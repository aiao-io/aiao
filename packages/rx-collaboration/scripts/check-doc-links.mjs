// 核对 README 里固定在某次提交的仓库链接：路径在不在、文件与目录有没有写反、标题锚点有没有。
// 模板搬走之后，这些内容只留在 git 历史里，所以从链接写的那次提交读，不看工作区；要在有完整历史的检出里跑，CI 由 setup job 跑它。
// 用法：node packages/rx-collaboration/scripts/check-doc-links.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { headingSlugs, maskCode } from '../../../scripts/audit/requirements-consistency.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const github = /^https:\/\/github\.com\/aiao-io\/aiao\/(blob|tree)\/([^/#]+)\/([^#]+)(?:#(.+))?$/;
const git = (args, input) =>
  execFileSync('git', args, { cwd: packageRoot, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });

/**
 * 一份文档里全部链接的地址，代码里的不算。
 *
 * @param {string} text
 * @returns {string[]}
 */
export const linksOf = text => [...maskCode(text).matchAll(/\]\(([^()\s]+)\)/g)].map(match => match[1]);

/**
 * 一份文档里写明了提交的仓库链接。
 *
 * @param {string} text
 * @returns {{ view: string, commit: string, file: string, anchor: string | undefined }[]}
 */
export const commitLinks = text =>
  linksOf(text)
    .map(link => github.exec(link))
    .filter(match => match !== null)
    .map(([, view, commit, file, anchor]) => ({ view, commit, file, anchor }));

/**
 * 打不开的链接，每条写明原因。
 *
 * @param {{ view: string, commit: string, file: string, anchor?: string }[]} links
 * @returns {string[]}
 */
export function brokenLinks(links) {
  const targets = links.map(({ commit, file }) => `${commit}:${file.replace(/\/$/, '')}`);
  const lines = git(['cat-file', '--batch-check=%(objecttype)'], targets.map(target => `${target}\n`).join(''));
  const types = lines.split('\n').map(line => line.split(' ').at(-1));
  return links.flatMap(({ view, anchor }, index) => {
    const target = targets[index];
    if (types[index] !== view) return [`${target}：链接写的是 ${view}，查到的是 ${types[index]}`];
    if (!anchor || headingSlugs(git(['show', target])).has(decodeURIComponent(anchor))) return [];
    return [`${target}：没有标题 #${anchor}`];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const links = commitLinks(readFileSync(`${packageRoot}README.md`, 'utf8'));
  const broken = brokenLinks(links);
  if (broken.length > 0) console.error(`README 里打不开的仓库链接：\n${broken.join('\n')}`);
  else console.log(`README 里 ${links.length} 处固定在某次提交的仓库链接都打得开`);
  process.exitCode = broken.length > 0 ? 1 : 0;
}
