/**
 * 核对跑起来才用到的路径与配置：按自己的位置找的文件、冒烟托管的目录、测试配置。它们错了，安装、类型检查与构建都不会红，只有用到的那几条
 * 用例会红，而要 Docker 的那几批排在最后，红一次要等十几分钟。
 */
import path from 'node:path';
import { isScanned } from '../check-boundary.mjs';
import { holds } from './links.mjs';

const { dirname, join } = path.posix;
const isCode = ([file, text]) => typeof text === 'string' && /\.(?:[cm]?[jt]s|tsx|vue)$/.test(file) && isScanned(file);
const isPresent = item => item !== undefined;

/** `new URL('<相对路径>', import.meta.url)`，包括带插值的。 */
const ownUrl = /new URL\(\s*(['"`])(\.{1,2}\/[^'"`]*)\1,\s*import\.meta\.url\s*\)/g;
/** 构建、安装与生成出来的，装之前本来就没有。 */
const generated = /(?:^|\/)(?:dist|coverage|node_modules|\.generated)(?:\/|$)/;

/** 写着的相对路径落到哪里；带插值的取到它所在的目录。 */
function landing(file, written) {
  const [fixed, ...interpolated] = written.split('${');
  const known = interpolated.length ? fixed.slice(0, fixed.lastIndexOf('/') + 1) : fixed;
  return join(dirname(file), known).replace(/(?<=.)\/$/, '');
}

const ownUrlProblems = files =>
  [...files].filter(isCode).flatMap(([file, text]) =>
    [...text.matchAll(ownUrl)]
      .map(([, , written]) => ({ written, target: landing(file, written) }))
      .filter(({ target }) => target.startsWith('..') || !(generated.test(target) || holds(files, target)))
      .map(({ written, target }) => `${file}：按自己的位置找 ${written}，落在 ${target}，副本里没有`)
  );

const smoke = 'apps/fullstack-e2e';

/** 冒烟托管的目录，见 `e2e-app.mjs` 的 `sites`。 */
function servedDirectories(files) {
  const file = `${smoke}/e2e-app.mjs`;
  const text = files.get(file) ?? '';
  const [, base] = /\bconst build = name => fileURLToPath\(new URL\(`([^`$]+)\$\{name\}`/.exec(text) ?? [];
  const names = [...text.matchAll(/\bbuild\('([^']+)'\)/g)].map(([, name]) => name);
  if (!base || names.length === 0) throw new Error(`${file}：认不出托管的目录，照现在的写法改 runtime.mjs`);
  return names.map(name => join(smoke, `${base}${name}`));
}

/** 一个构建目标真正写到哪里：命令里的 `--outDir` 相对工作目录，`outputPath` 相对仓库根。 */
function writtenDirectory({ options }) {
  const [, outDir] = /--outDir (\S+)/.exec(options.command) ?? [];
  return outDir ? join(options.cwd, outDir) : options.outputPath;
}

/** 托管的目录都由 `e2e` 的前置任务写出来。 */
function servedProblems(files) {
  const projects = [...files]
    .filter(([file]) => /(?:^|\/)project\.json$/.test(file))
    .map(([, text]) => JSON.parse(text));
  const targetOf = (name, target) => projects.find(project => project.name === name)?.targets[target];
  const { dependsOn } = JSON.parse(files.get(`${smoke}/project.json`)).targets.e2e;
  const written = dependsOn
    .flatMap(({ target, projects: names = [] }) => names.map(name => targetOf(name, target)))
    .filter(isPresent)
    .map(writtenDirectory)
    .filter(isPresent);
  return servedDirectories(files)
    .filter(served => !written.some(directory => `${served}/`.startsWith(`${directory}/`)))
    .map(served => `${smoke}/e2e-app.mjs：托管 ${served}，e2e 的前置任务没有一个写到那里`);
}

/** 每份测试配置都要把平台包交给 Vite。改写规则按样式选文件，只要有一份改到就不报错。 */
const testConfigProblems = files =>
  [...files]
    .filter(([file]) => /(?:^|\/)vitest\.[\w.]*config\.mts$/.test(file))
    .filter(([, text]) => !text.includes(String.raw`inline: [/\/@aiao\//`))
    .map(([file]) => `${file}：没有把平台包交给 Vite 处理，里面不带扩展名的引用 Node 载不了`);

/**
 * @param {import('./rules.mjs').Files} files 改写好的整棵树
 * @returns {string[]} 逐条的问题
 * @throws 托管目录换了写法，认不出来
 */
export const runtimeProblems = files => [
  ...ownUrlProblems(files),
  ...servedProblems(files),
  ...testConfigProblems(files)
];
