/**
 * 文档里指向本仓库的链接换成来源提交的固定地址（拆分计划 T33）：搬走之后旁边没有这些文件，相对链接就断了。
 *
 * 只看 Markdown，代码里的样例不算。部署与计划的证据是当时的记录，那里的 JSON 不动。
 */
import path from 'node:path';
import { maskCode } from '../requirements-consistency.mjs';
import { product } from './hoist.mjs';

const { dirname, join, relative } = path.posix;
const repository = 'https://github.com/aiao-io/aiao';
/** 行内链接、引用式定义（脚注除外）与 HTML 标签，地址在第一个或第二个分组。 */
const linkPatterns = [
  /\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)/dg,
  /^ {0,3}\[(?!\^)[^\]]+\]:\s+(?:<([^>]+)>|(\S+))/dgm,
  /<(?:a|img)\b[^>]*?\b(?:href|src)="([^"]+)"/dg
];
const pinnedPattern = new RegExp(`^${repository}/(blob|tree)/([^/#]+)/([^#]+)`);
const isAddress = link => /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(link);
const isDocument = ([file, content]) => file.endsWith('.md') && typeof content === 'string';

/** 文档里代码之外的链接：地址与它在原文里的位置，按位置排好。 */
function linksIn(text) {
  const visible = maskCode(text);
  return linkPatterns
    .flatMap(pattern => [...visible.matchAll(pattern)])
    .map(({ 1: quoted, 2: plain, indices }) => ({ target: quoted ?? plain, index: (indices[1] ?? indices[2])[0] }))
    .sort((left, right) => left.index - right.index);
}

const splitAnchor = link => {
  const [target, ...anchor] = link.split('#');
  return [decodeURI(target), anchor.length ? `#${anchor.join('#')}` : ''];
};

/**
 * 路径相对副本的根时，是不是副本里的文件或目录。
 *
 * @param {import('./rules.mjs').Files} files
 * @param {string} target
 * @returns {boolean}
 */
export const holds = (files, target) =>
  target === '.' || files.has(target) || [...files.keys()].some(file => file.startsWith(`${target}/`));

/**
 * @typedef {object} Source 链接要固定到的那次提交
 * @property {string} commit
 * @property {(path: string) => 'blob' | 'tree' | undefined} typeOf 提交里有没有这个路径
 */

/** 一条相对链接改成什么；不用改时是 `undefined`。来源提交里也没有的原样留着，由 {@link linkProblems} 报出来。 */
function pinnedLink(link, file, files, { commit, typeOf }) {
  const [target, anchor] = splitAnchor(link);
  const inRepository = join(product, dirname(file), target).replace(/\/$/, '');
  const inProduct = relative(product, inRepository) || '.';
  const leaves = inProduct.startsWith('..');
  if (!leaves && holds(files, inProduct))
    return target.includes(`${product}/`) ? `${relative(dirname(file), inProduct) || '.'}${anchor}` : undefined;
  const type = typeOf(inRepository);
  return type && `${repository}/${type}/${commit}/${encodeURI(inRepository)}${anchor}`;
}

/**
 * 离开产品根、或者指向没有带走的文件的相对链接，换成来源提交的地址。
 *
 * @param {import('./rules.mjs').Files} files 副本里的全部文件
 * @param {Source} source
 * @returns {import('./rules.mjs').Files}
 */
export function pinLinks(files, source) {
  const pinDocument = (file, text) =>
    linksIn(text).reduceRight((current, { target, index }) => {
      const pinned = isAddress(target) ? undefined : pinnedLink(target, file, files, source);
      if (pinned === undefined) return current;
      return `${current.slice(0, index)}${pinned}${current.slice(index + target.length)}`;
    }, text);
  return new Map([...files].map(entry => (isDocument(entry) ? [entry[0], pinDocument(...entry)] : entry)));
}

/** 固定地址的问题：不是提交号，或者来源提交里没有、文件与目录写反。别的提交不在手边，不核对。 */
function pinnedProblem(link, { commit, typeOf }) {
  const [, view, revision, encoded] = pinnedPattern.exec(link) ?? [];
  if (!view) return undefined;
  if (!/^[0-9a-f]{40}$/.test(revision)) return `${link} 写着 ${revision}，要写提交号`;
  if (revision !== commit) return undefined;
  const target = decodeURI(encoded);
  const type = typeOf(target);
  if (!type) return `来源提交里没有 ${target}`;
  return type === view ? undefined : `${target} 是 ${type}，链接写的是 ${view}`;
}

function relativeProblem(link, file, files) {
  const resolved = join(dirname(file), splitAnchor(link)[0]).replace(/\/$/, '');
  if (resolved.startsWith('..')) return `相对链接离开仓库 → ${link}`;
  // requirements/ 里的由需求门禁核对，它认得模板文件里的占位
  if (file.startsWith('requirements/') || holds(files, resolved)) return undefined;
  return `${link} 指向的文件不存在`;
}

/**
 * 核对副本里的链接。
 *
 * @param {import('./rules.mjs').Files} files
 * @param {Source} source
 * @returns {string[]} 逐条的问题
 */
export function linkProblems(files, source) {
  const problemOf = (link, file) =>
    isAddress(link) ? pinnedProblem(link, source) : relativeProblem(link, file, files);
  return [...files].filter(isDocument).flatMap(([file, text]) =>
    linksIn(text)
      .map(({ target }) => problemOf(target, file))
      .filter(Boolean)
      .map(problem => `${file}：${problem}`)
  );
}
