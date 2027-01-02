/**
 * 把模板改写成可以单独成仓库的样子，分成四步：原样导入、产品根提到仓库根（T31）、断开平台源码（T32）、改文档与链接（T33）。
 *
 * 几步都按规则改，不写死行号，模板变了可以原样重跑。改完该有的样子由 `problems.mjs` 核对。
 */
import { aiaoRepository } from '../requirements-consistency.mjs';
import { detach } from './detach.mjs';
import { rewriteDocuments } from './documents.mjs';
import { hoist, product } from './hoist.mjs';
import { pinLinks } from './links.mjs';
import { overridePlatform, rootFiles } from './root-config.mjs';

/**
 * @typedef {object} Step 一步一个提交
 * @property {string} message 提交说明
 * @property {import('./rules.mjs').Files} files 这一步做完的整棵树
 */

/**
 * 产品目录里的文件，路径换成相对仓库根的。
 *
 * @param {import('./rules.mjs').Files} files
 * @returns {import('./rules.mjs').Files}
 */
export const underProduct = files => new Map([...files].map(([file, content]) => [`${product}/${file}`, content]));

/**
 * @param {import('./rules.mjs').Files} files 产品目录里的文件，路径相对产品根
 * @param {object} options
 * @param {(file: string) => string} options.root 读仓库根的一个文件
 * @param {Map<string, string>} options.outside 留在平台仓库的 Nx 项目：名称 → 目录
 * @param {Map<string, { version: string, spec: string }>} options.packages 平台包：包名 → 版本与安装来源
 * @param {import('./rules.mjs').Files} options.vendored 写进树里的协作包与它的登记
 * @param {import('./links.mjs').Source} options.source 来源提交，文档链接也固定到它
 * @param {import('./documents.mjs').Finished} [options.finished]
 * @param {Parameters<typeof rootFiles>[1]['carried']} [options.carried]
 * @param {Record<string, string[]>} [options.tools]
 * @returns {Step[]} 路径相对新仓库的根
 */
export function convertSteps(files, { root, outside, packages, vendored, source, finished, carried, tools }) {
  const atRoot = rootFiles(files, { root, carried, tools });
  const hoisted = hoist(new Map([...files, ...atRoot]));
  const detached = new Map([...overridePlatform(detach(hoisted, { outside, packages }), packages), ...vendored]);
  return [
    {
      message: `导入 ${product}/，配上精简过的根配置\n\n来源：${aiaoRepository}/tree/${source.commit}/${product}`,
      files: new Map([...underProduct(files), ...atRoot])
    },
    { message: '把产品根提到仓库根', files: hoisted },
    { message: '断开平台源码，平台包按包安装', files: detached },
    {
      message: '文档改成新仓库的说法，指向 aiao 的链接固定到来源提交',
      files: pinLinks(rewriteDocuments(detached, finished), source)
    }
  ];
}

/**
 * 四步都做完的样子。
 *
 * @param {import('./rules.mjs').Files} files
 * @param {Parameters<typeof convertSteps>[1]} options
 * @returns {import('./rules.mjs').Files}
 */
export const convert = (files, options) => convertSteps(files, options).at(-1).files;
