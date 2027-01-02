/**
 * 平台包从哪里装。协作包不发布到 npm，tgz 放进新仓库的 `vendor/` 一起提交（拆分计划 T32）：换一份就是一次看得见的提交，会触发检查。其余平台包
 * 在预演里从仓库旁边的 `platform/` 装，发布之后换成 npm 上的正式版。
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { aiaoRepository } from '../requirements-consistency.mjs';

/**
 * @typedef {object} Manifest `pnpm pack:platform` 写的 `manifest.json`
 * @property {string} commit 打包所在的提交
 * @property {Record<string, { version: string, file: string, sha256: string }>} packages 包名 → 版本与 tgz
 */

const collaboration = '@aiao/rx-collaboration';

/**
 * @param {Manifest} manifest
 * @returns {Map<string, { version: string, spec: string }>} 包名 → 版本与安装来源，来源相对新仓库的根
 */
export const platformPackages = ({ packages }) =>
  new Map(
    Object.entries(packages).map(([name, { version, file }]) => [
      name,
      { version, spec: `file:${name === collaboration ? 'vendor' : '../platform'}/${file}` }
    ])
  );

const readme = ({ file, commit, sha256 }) => `# 以文件安装的包

协作包 \`${collaboration}\` 不发布到 npm，由平台仓库 [aiao-io/aiao](${aiaoRepository}) 打成 tgz 放在这里，从哪个文件装写在根目录 \`pnpm-workspace.yaml\` 的 \`overrides\` 里。

| 文件 | 来源提交 | sha256 |
| --- | --- | --- |
| \`${file}\` | [\`${commit.slice(0, 8)}\`](${aiaoRepository}/tree/${commit}/packages/rx-collaboration) | \`${sha256}\` |

换新版时在平台仓库运行 \`pnpm pack:platform --out=<空目录>\`，放入新文件、删掉旧的，改 \`overrides\` 与各 \`package.json\` 里的版本号，运行 \`pnpm install\` 重新生成锁文件，再照那个目录里的 \`manifest.json\` 更新上表。不要覆盖同名文件：锁文件记着它的完整性。
`;

/**
 * 放进新仓库的协作包，连同它的登记。
 *
 * @param {string} directory `pnpm pack:platform` 的输出目录
 * @param {Manifest} manifest
 * @returns {Promise<import('./rules.mjs').Files>} 路径相对新仓库的根
 * @throws 文件和清单里的 sha256 对不上
 */
export async function vendoredFiles(directory, { commit, packages }) {
  const { file, sha256 } = packages[collaboration];
  const tarball = await readFile(path.join(directory, file));
  const actual = createHash('sha256').update(tarball).digest('hex');
  if (actual !== sha256) throw new Error(`${file} 的 sha256 是 ${actual}，manifest.json 里写的是 ${sha256}`);
  return new Map([
    [`vendor/${file}`, tarball],
    ['vendor/README.md', readme({ file, commit, sha256 })]
  ]);
}
