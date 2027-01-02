/** 装好之后的断言：平台包都来自 tgz、每个只有一份，没有解析结果指回本仓库。 */
import { glob, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

const platformScope = '@aiao/';

/** 锁文件 `packages` 一段的键（`包名@版本`）。pnpm 自己的那份写在前面，用 `---` 隔开，取最后一份。 */
function lockedPackages(text) {
  const [, section] = /^packages:\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(text.split(/^---$/m).at(-1)) ?? [];
  return [...(section ?? '').matchAll(/^ {2}(?:'([^']+)'|([^'\s].*)):$/gm)].map(([, quoted, plain]) => quoted ?? plain);
}

/**
 * 核对副本的锁文件。
 *
 * @param {string} text 副本的 `pnpm-lock.yaml`
 * @param {object} options
 * @param {Map<string, { version: string, spec: string }>} options.packages 平台包：包名 → 版本与安装来源
 * @param {string} options.root 本仓库的 `pnpm-lock.yaml`
 * @returns {string[]}
 */
export function lockProblems(text, { packages, root }) {
  const tarballs = new Set([...packages].map(([name, { spec }]) => `${name}@${spec}`));
  const known = new Set(lockedPackages(root));
  const { platform = [], other = [] } = Object.groupBy(lockedPackages(text), key =>
    key.startsWith(platformScope) ? 'platform' : 'other'
  );
  if (platform.length === 0) return ['pnpm-lock.yaml：没有平台包，什么都没有核对到'];
  return [
    ...platform.filter(key => !tarballs.has(key)).map(key => `pnpm-lock.yaml：${key} 不是平台打出来的那一份`),
    ...other.filter(key => !known.has(key)).map(key => `pnpm-lock.yaml：${key} 在本仓库的锁文件里没有`)
  ];
}

const list = async pattern => (await Array.fromAsync(glob(pattern))).sort();

/** 平台包在 pnpm 的存放目录里各有几份；对等依赖不同时，同一个包会装成几份。 */
async function duplicateProblems(root) {
  const names = (await readdir(path.join(root, 'node_modules/.pnpm')))
    .map(entry => /^@aiao\+([^@]+)@/.exec(entry)?.[1])
    .filter(name => name !== undefined);
  return [...Map.groupBy(names, name => name)]
    .filter(([, copies]) => copies.length > 1)
    .map(([name, copies]) => `${platformScope}${name} 装了 ${copies.length} 份，类与全局状态各是各的`);
}

/**
 * 核对副本里装好的包。
 *
 * @param {string} root 副本的真实路径
 * @returns {Promise<string[]>}
 */
export async function installedProblems(root) {
  const modules = '{.,apps/*,packages/*,node_modules/.pnpm,node_modules/.pnpm/*}/node_modules';
  const entries = await list(path.join(root, modules, '{*,@*/*}'));
  const resolved = await Promise.all(entries.map(async entry => ({ entry, target: await realpath(entry) })));
  const outside = resolved.filter(({ target }) => !target.startsWith(`${root}${path.sep}`));
  return [
    ...(await duplicateProblems(root)),
    ...outside.map(({ entry, target }) => `${path.relative(root, entry)} 指到副本外面：${target}`)
  ];
}

/** 一个应用用到的平台包里，给应用引入的样式有哪些没有引入。 */
async function missingStyles(root, app) {
  const { dependencies } = JSON.parse(await readFile(path.join(app, 'package.json'), 'utf8'));
  const names = Object.keys(dependencies).filter(name => name.startsWith(platformScope));
  const sheetsOf = async name => {
    const { exports } = JSON.parse(await readFile(path.join(app, 'node_modules', name, 'package.json'), 'utf8'));
    return Object.keys(exports)
      .filter(entry => entry.endsWith('.css'))
      .map(entry => path.posix.join(name, entry));
  };
  const sheets = (await Promise.all(names.map(sheetsOf))).flat();
  const entries = await list(path.join(app, 'src/{main.ts,main.tsx,styles.css}'));
  const imported = (await Promise.all(entries.map(file => readFile(file, 'utf8')))).join('\n');
  const directory = path.relative(root, app);
  return sheets
    .filter(sheet => !imported.includes(`'${sheet}'`))
    .map(sheet => `${directory} 没有引入 ${sheet}：包的构建产物不引用它，界面会错位`);
}

/**
 * 核对有界面的应用都引入了平台包带的样式。在本仓库里组件取源码，自己把样式带进来，少引入一份看不出来。
 *
 * @param {string} root 副本的真实路径
 * @returns {Promise<string[]>}
 */
export async function styleProblems(root) {
  const apps = (await list(path.join(root, 'apps/*/src/styles.css'))).map(file => path.resolve(file, '../..'));
  if (apps.length === 0) return ['没有找到应用的样式入口 src/styles.css，平台包的样式有没有引入没有核对到'];
  return (await Promise.all(apps.map(app => missingStyles(root, app)))).flat();
}

/**
 * 核对类型检查读过的文件：编译器的增量记录里，每个文件都要在副本里。
 *
 * @param {string} root 副本的真实路径
 * @returns {Promise<string[]>}
 */
export async function compiledProblems(root) {
  // 第三方包里也有随包发出的记录，写的是它们作者机器上的路径
  const search = glob('**/*.tsbuildinfo', { cwd: root, exclude: file => file.split('/').at(-1) === 'node_modules' });
  const records = (await Array.fromAsync(search)).sort().map(file => path.join(root, file));
  if (records.length === 0) return ['没有找到 tsbuildinfo，类型检查读了哪些文件没有核对到'];
  const outsideOf = async record => {
    const { fileNames } = JSON.parse(await readFile(record, 'utf8'));
    const outside = fileNames
      .map(name => path.resolve(path.dirname(record), name))
      .filter(file => !file.startsWith(`${root}${path.sep}`));
    return outside.map(file => `${path.relative(root, record)} 读了副本外面的 ${file}`);
  };
  return (await Promise.all(records.map(outsideOf))).flat();
}
