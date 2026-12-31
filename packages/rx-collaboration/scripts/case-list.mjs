// 随包的用例清单（入口 `./testing/cases.json`）：平台包有哪些用例文件、用例标题与 Nx 目标。包里没有用例，引用它们作证据的应用拿这份清单核对，
// 换包之后用例改名、删掉或停用了就查得出来。`pack.mjs` 打包时从源码生成；在本仓库里由 Nx 目标 `case-list` 写进 dist/。
import { glob, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { declaredCases } from '../src/declared-cases.testing.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 清单的位置，相对包根。 */
export const caseListFile = 'dist/cases.testing.json';
/** 收哪些包，写 `packages/` 下的目录名：协作包，和只在自己包里测脱敏规则的错误上报。 */
export const listedPackages = Object.freeze(['rx-collaboration', 'error-reporting']);
/** 与 vitest 配置的 `include` 相同，含单独一份配置的集成用例与浏览器用例。 */
const caseFiles = '{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}';

const json = async file => JSON.parse(await readFile(file, 'utf8'));

async function listed(directory) {
  const { name } = await json(path.join(directory, 'package.json'));
  const { name: project, targets } = await json(path.join(directory, 'project.json'));
  const found = await Array.fromAsync(glob(caseFiles, { cwd: directory }));
  const files = {};
  for (const file of found.map(item => item.split(path.sep).join('/')).sort())
    files[file] = declaredCases(file, await readFile(path.join(directory, file), 'utf8'));
  return [name, { project, targets: Object.keys(targets), files }];
}

/**
 * 按包名列出 Nx 项目名、`project.json` 里写明的目标，以及每份用例文件里会运行（`cases`）与不会运行（`excluded`）的用例标题。
 *
 * @param {string} packages 平台包所在的目录
 * @param {readonly string[]} [names] 收哪些包，写目录名
 */
export async function caseList(packages, names = listedPackages) {
  return Object.fromEntries(await Promise.all(names.map(name => listed(path.join(packages, name)))));
}

/** 从本仓库的源码生成清单，写进 `directory` 里它该在的位置。 */
export async function writeCaseList(directory) {
  const target = path.join(directory, caseListFile);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(await caseList(path.dirname(root)), null, 1)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await writeCaseList(root);
