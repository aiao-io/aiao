/**
 * 把模板改写成可以单独成仓库的样子：带走根文件（T27）、产品根提到仓库根（T31）、断开平台源码（T32）、固定文档链接（T33）。
 *
 * 几步都按规则改，不写死行号，模板变了可以原样重跑。改完该有的样子由 `problems.mjs` 核对。
 */
import { detach } from './detach.mjs';
import { hoist } from './hoist.mjs';
import { pinLinks } from './links.mjs';
import { carry, configureRoot } from './root-config.mjs';

/**
 * @param {import('./rules.mjs').Files} files 产品目录里的文件，路径相对产品根
 * @param {object} options
 * @param {(file: string) => string} options.root 读仓库根的一个文件
 * @param {Map<string, string>} options.outside 留在平台仓库的 Nx 项目：名称 → 目录
 * @param {Map<string, { version: string, spec: string }>} options.packages 平台包：包名 → 版本与安装来源
 * @param {import('./links.mjs').Source} options.source 文档链接固定到的提交
 * @param {Parameters<typeof carry>[2]} [options.carried]
 * @param {Record<string, string[]>} [options.tools]
 * @returns {import('./rules.mjs').Files} 路径相对新仓库的根
 */
export function convert(files, { root, outside, packages, source, carried, tools }) {
  const detached = detach(hoist(carry(files, root, carried)), { outside, packages });
  return pinLinks(configureRoot(detached, { root, packages, tools }), source);
}
