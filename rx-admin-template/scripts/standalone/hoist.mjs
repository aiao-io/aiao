/**
 * 把产品根提到仓库根（拆分计划 T31）：去掉路径里的产品目录名，爬到仓库根的相对路径少爬一层，几处按目录名写的代码逐个改。
 *
 * 指向平台源码的引用这一步不碰，由 `detach.mjs`（T32）去掉。文档由 `documents.mjs` 与 `links.mjs`（T33）改；部署证据是当时的记录，不改。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { applyRules, editJson, replaceEach } from './rules.mjs';

/** 产品目录名，相对现在的仓库根。 */
export const product = 'rx-admin-template';
/**
 * 搬走之后才成立的文件，内容放在 `added/` 的同一位置，多一个 `.txt` 后缀：它在这里加载不了、链接也不通，不能让按后缀找文件的检查找到。
 *
 * @param {string} file
 */
export const addedText = file => readFileSync(path.join(import.meta.dirname, 'added', `${file}.txt`), 'utf8');
const added = ['deploy/scripts/git-state.spec.mjs'];
/** 只在本仓库有用、不带走的脚本与清单。 */
export const leftBehind = /^scripts\/(?:standalone\/|boundary\/[\w-]+\.json$)/;
/** 越界检查与改写脚本写着改之前与改之后的路径，不当成路径改。 */
const checks = /^scripts\/(?:standalone|boundary)\/|^scripts\/check-boundary\b/;
/** 文字记录：需求、文档、部署证据，与商城旧版安装文件的来源（它写着文件在旧提交里的路径）。 */
const documents = /^requirements\/|^deploy\/evidence\/|^packages\/shop-server\/tests\/fixtures\/shop-releases\/|\.md$/;
/** 要改的文件：不是文档，也不是检查自己。 */
const sources = { test: file => !documents.test(file) && !checks.test(file), toString: () => '模板的源码与配置' };
/** 从仓库根带走的，与各处的构建产物：相对路径指向它们时少爬一层。 */
const besideProduct = /^(?:node_modules|dist|coverage|tools|tsconfig\.base\.json|eslint\.config\.mjs)(?:\/|$)/;

/** 仓库根路径里的产品目录名。引号里以 `/目录/` 开头的绝对路径是用例自己的夹具。 */
export const productPrefix = new RegExp(`(?<!['"\`]/\\w+/)${product}/(?=[\\w.*{$])`, 'g');

/** @param {string} text */
export const stripPrefix = text => text.replace(productPrefix, '');

/**
 * 正好爬到旧仓库根的相对路径少爬一层。Markdown 链接（前面是 `(`）不算：那是用例里的文档夹具。
 *
 * @param {string} text
 * @param {string} file 相对产品根
 */
export function climbLess(text, file) {
  const toRoot = file.split('/').length;
  return text.replace(
    /(?<![\w./(])((?:\.\.\/)*\.\.)(\/[\w@$*{-][^\s'"`),;]*)?(?![\w./])/g,
    (written, climb, rest = '') => {
      const levels = climb.split('/').length;
      if (levels !== toRoot || (rest && !besideProduct.test(rest.slice(1)))) return written;
      return `${
        Array(levels - 1)
          .fill('..')
          .join('/') || '.'
      }${rest}`;
    }
  );
}

/** 产品根的项目提上去之后，仓库根的工作流、说明与只管格式的配置也算它自己的文件：不排除的话，只改工作流就会选中全部应用。 */
const repositoryFiles = [
  '.github/**/*',
  '*.md',
  'vendor/README.md',
  'LICENSE',
  'scripts/ci/**/*',
  '.prettierrc',
  '.prettierignore',
  '.editorconfig',
  '.gitattributes'
];

const hoistProductProject = project => ({
  ...project,
  namedInputs: {
    ...project.namedInputs,
    production: [...project.namedInputs.production, ...repositoryFiles.map(file => `!{projectRoot}/${file}`)]
  }
});

const gitState = `/**
 * 当前提交，与仓库里有没有未提交的改动（只读的 git 命令）。平台包装的是发布的版本，由锁文件决定，不用另外查。
 *
 * @param {string} [cwd] 仓库里的任一目录，默认本仓库
 */
export async function gitState(cwd) {
  const commit = (await run('git', ['rev-parse', 'HEAD'], { capture: true, cwd })).trim();
  const changes = await run('git', ['status', '--porcelain'], { capture: true, cwd });
  return { commit, dirty: changes.trim().length > 0 };
}
`;
const gitStateSource = /\/\*\*(?:(?!\*\/)[\s\S])*\*\/\nexport async function gitState\(\) \{\n[\s\S]*?\n\}\n/;

/** 只剩导入那一处的名字，从导入里去掉。 */
const dropUnusedImport = (text, name) =>
  text.match(new RegExp(`\\b${name}\\b`, 'g'))?.length === 1 ?
    text.replace(new RegExp(`,\\s*${name}\\b|\\b${name}\\b,\\s*`), '')
  : text;

/** @type {import('./rules.mjs').Rule[]} */
const rules = [
  { reason: '从仓库根写的路径去掉产品目录名', files: sources, edit: stripPrefix },
  { reason: '爬到仓库根的相对路径少爬一层', files: sources, edit: climbLess },
  {
    reason: '产品根的命令在仓库根运行',
    files: /(?:^|\/)project\.json$/,
    edit: text => text.replaceAll(`"cwd": "${product}"`, '"cwd": "."')
  },
  {
    reason: '仓库根的工作流、说明与格式配置不触发应用的检查',
    files: ['project.json'],
    edit: editJson(hoistProductProject)
  },
  {
    reason: '产品根就是仓库根',
    files: ['deploy/scripts/lib/paths.mjs'],
    edit: replaceEach([[`path.join(workspaceRoot, '${product}')`, 'workspaceRoot']])
  },
  {
    reason: '按目录名查 git 状态，提上去之后什么都查不到也不报错',
    files: ['deploy/scripts/lib/stack.mjs'],
    edit: text =>
      ['workspaceRoot', 'collaborationRoot'].reduce(dropUnusedImport, replaceEach([[gitStateSource, gitState]])(text))
  }
];

/**
 * @param {import('./rules.mjs').Files} files 产品目录里的文件，路径相对产品根；从仓库根带走的一起给
 * @returns {import('./rules.mjs').Files}
 */
export function hoist(files) {
  const hoisted = applyRules(files, rules);
  for (const file of added) hoisted.set(file, addedText(file));
  return hoisted;
}
