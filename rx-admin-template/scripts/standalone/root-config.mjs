/**
 * 新仓库的根配置：从本仓库根带走的文件，加上精简过的 `package.json`、`nx.json`、`tsconfig` 与 pnpm 配置。
 *
 * 版本都取自本仓库根，不另写一份；独立安装检查与切到 tgz（拆分计划 T27、T32）用的是同一组。
 */
import { product } from './hoist.mjs';
import { applyRules, editJson } from './rules.mjs';

/**
 * 从仓库根带走的文件。仓库根上别的文件去哪里，写在 `scripts/ci/template-root-files.mjs`。
 *
 * @type {{ file: string, reason: string, edit?: (text: string) => string }[]}
 */
export const carriedFiles = [
  { file: '.editorconfig', reason: '编辑器的缩进与换行' },
  {
    file: '.gitattributes',
    reason: '换行与二进制文件，加上 vendor/ 里的协作包',
    edit: text => `${text}*.tgz binary\n`
  },
  { file: '.gitignore', reason: '构建产物、环境文件与本地生成物' },
  { file: '.nvmrc', reason: 'Node 版本' },
  { file: '.nxignore', reason: '示例环境文件入库，改它要重跑产品根的单测' },
  { file: '.prettierignore', reason: '格式检查跳过的文件' },
  { file: '.prettierrc', reason: '格式' },
  { file: 'LICENSE', reason: '许可证' },
  {
    file: 'eslint.config.mjs',
    reason: '各项目的 ESLint 配置都从它展开',
    edit: text => text.replace(/^ *\/\/ 三端对拍 spec [\s\S]*?(?=^ *\],$)/m, '')
  },
  { file: 'patches/typescript@6.0.3.patch', reason: 'pnpm 对 TypeScript 的补丁' },
  { file: 'pnpm-lock.yaml', reason: '第三方依赖装出和本仓库一样的版本，写出仓库之后再按模板的依赖裁掉多余的' },
  { file: 'tools/eslint/react-flat-config.mjs', reason: 'React 应用的 ESLint 规则' },
  { file: 'vitest.config.mts', reason: '@nx/vitest 按它找各项目的单测' }
];

/** 照着仓库根的同名文件改写的配置。 */
export const rootConfigFiles = [
  'package.json',
  'nx.json',
  'tsconfig.base.json',
  'tsconfig.json',
  'pnpm-workspace.yaml'
];

/** 根 `package.json` 里要有的工具：各项目自己没有声明，现在靠仓库根装到。用途 → 包名。 */
export const toolGroups = {
  'Nx 与它的插件': [
    'nx',
    '@nx/angular',
    '@nx/devkit',
    '@nx/eslint',
    '@nx/eslint-plugin',
    '@nx/js',
    '@nx/playwright',
    '@nx/react',
    '@nx/vite',
    '@nx/vitest',
    '@nx/web',
    '@angular-devkit/core',
    '@swc-node/register',
    '@swc/core',
    '@swc/helpers'
  ],
  'TypeScript 与类型': ['typescript', 'tslib', 'vue-tsc', '@types/node', '@types/react', '@types/react-dom'],
  构建: [
    '@angular/build',
    '@angular/cli',
    '@angular/compiler',
    '@angular/compiler-cli',
    '@tailwindcss/postcss',
    '@tailwindcss/vite',
    '@vitejs/plugin-react',
    '@vitejs/plugin-vue',
    'esbuild',
    'postcss',
    'tailwindcss',
    'vite'
  ],
  框架与平台包的对等依赖: [
    '@angular/cdk',
    '@angular/common',
    '@angular/core',
    '@angular/forms',
    '@angular/platform-browser',
    '@angular/router',
    '@electric-sql/pglite',
    '@subframe7536/sqlite-wasm',
    '@visactor/vtable',
    '@visactor/vtable-editors',
    'ngxtension',
    'react',
    'react-dom',
    'react-router-dom',
    'rxjs',
    'vue'
  ],
  测试: [
    '@analogjs/vite-plugin-angular',
    '@axe-core/playwright',
    '@playwright/test',
    '@testing-library/react',
    '@vitest/coverage-v8',
    '@vue/test-utils',
    'happy-dom',
    'playwright',
    'vitest'
  ],
  代码规范与格式: [
    '@eslint/compat',
    '@typescript-eslint/parser',
    '@typescript-eslint/utils',
    '@vue/eslint-config-prettier',
    'angular-eslint',
    'eslint',
    'eslint-config-prettier',
    'eslint-plugin-import-x',
    'eslint-plugin-react-hooks',
    'eslint-plugin-vue',
    'jsonc-eslint-parser',
    'prettier',
    'prettier-plugin-organize-attributes',
    'prettier-plugin-organize-imports',
    'prettier-plugin-sort-json',
    'prettier-plugin-tailwindcss',
    'typescript-eslint'
  ]
};

const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const sorted = object => Object.fromEntries(Object.entries(object).sort(([left], [right]) => (left < right ? -1 : 1)));

function toolVersions(root, groups) {
  const { dependencies, devDependencies } = JSON.parse(root('package.json'));
  const versions = { ...dependencies, ...devDependencies };
  const names = Object.values(groups).flat();
  const missing = names.filter(name => versions[name] === undefined);
  if (missing.length) throw new Error(`仓库根的 package.json 里没有这些工具：${missing.join('、')}`);
  return Object.fromEntries(names.map(name => [name, versions[name]]));
}

/** 产品根的 `package.json` 就是仓库根的，补上工具、包管理器与 Node 的版本。 */
function packageJson(text, root, groups) {
  const { license, packageManager, engines } = JSON.parse(root('package.json'));
  const manifest = JSON.parse(text);
  const devDependencies = sorted({ ...toolVersions(root, groups), ...manifest.devDependencies });
  return json({ ...manifest, license, packageManager, engines, devDependencies });
}

/** 不连 Nx Cloud，不带平台包的发布与生成器配置，也不带只给别的应用用的目标默认值与例外。 */
function nxJson(text) {
  const { plugins = [], targetDefaults, ...rest } = without(JSON.parse(text), ['nxCloudId', 'release', 'generators']);
  return json({
    ...rest,
    plugins: plugins.map(plugin => without(plugin, ['exclude', '// exclude'])),
    targetDefaults: without(targetDefaults, ['e2e-remote', 'audit-secrets', 'coverage-acceptance'])
  });
}

/** 装好的平台包按包名解析，不映射到源码，也不打开源码条件。 */
const tsconfigBase = editJson(({ compilerOptions, ...rest }) => ({
  ...rest,
  compilerOptions: without(compilerOptions, ['paths', 'customConditions'])
}));

function tsconfig(text) {
  const { references, ...rest } = JSON.parse(text);
  return json({ ...rest, references: references.filter(({ path }) => path.startsWith(`./${product}/`)) });
}

/** YAML 顶层的一段：键 → 连同注释的原文。 */
const yamlSections = text =>
  new Map([...text.matchAll(/^(\w+):.*\n(?:(?:[ #-].*)?\n)*/gm)].map(([section, key]) => [key, section]));
/** 不带走：本仓库的成员目录、小程序的 peer 例外与 git 依赖的取法。 */
const droppedSections = ['packages', 'peerDependencyRules', 'gitShallowHosts'];

/** pnpm 配置。成员目录还按原来的布局写，产品根提上去时一起改。 */
function pnpmWorkspace(text, carried) {
  const sections = yamlSections(text);
  for (const key of droppedSections) sections.delete(key);
  const [title, ...patches] = sections.get('patchedDependencies').split(/(?<=\n)/);
  const carriedPatches = patches.filter(line => carried.has(line.trim().split(': ').at(-1)));
  sections.set('patchedDependencies', [title, ...carriedPatches].join(''));
  sections.set('autoInstallPeers', 'autoInstallPeers: false\n');
  return [`packages:\n  - '${product}/apps/*'\n  - '${product}/packages/*'\n`, ...sections.values()].join('');
}

/**
 * 每个平台包都用 override 指到 tgz。平台包的版本号在 npm 上也有，漏一个就会悄悄从 npm 装到。
 *
 * @param {import('./rules.mjs').Files} files 带着 {@link rootFiles} 的整棵树
 * @param {Map<string, { version: string, spec: string }>} packages 平台包：包名 → 版本与安装来源
 * @returns {import('./rules.mjs').Files}
 */
export function overridePlatform(files, packages) {
  const overrides = [...packages].map(([name, { spec }]) => `  '${name}': ${spec}\n`).join('');
  const edit = text => text.replace(yamlSections(text).get('overrides'), section => section + overrides);
  return applyRules(files, [{ reason: '平台包从 tgz 装', files: ['pnpm-workspace.yaml'], edit }]);
}

/** 从仓库根带走的文件，只在本仓库成立的段落去掉。 */
function carry(files, root, carried) {
  const existing = carried.filter(({ file }) => files.has(file)).map(({ file }) => file);
  if (existing.length) throw new Error(`模板里已经有 ${existing.join('、')}，和仓库根的合成一份，再从带走的清单里去掉`);
  const edits = carried.filter(({ edit }) => edit);
  return applyRules(
    new Map(carried.map(({ file }) => [file, root(file)])),
    edits.map(({ file, reason, edit }) => ({ reason, files: [file], edit }))
  );
}

/**
 * 新仓库根上的文件：从本仓库根带走的，加上照着改写的配置。里面的路径还按原来的布局写，与 `rx-admin-template/` 放在一起是拆分的第一个提交。
 *
 * @param {import('./rules.mjs').Files} files 产品目录里的文件，路径相对产品根
 * @param {object} options
 * @param {(file: string) => string} options.root 读仓库根的一个文件
 * @param {typeof carriedFiles} [options.carried]
 * @param {Record<string, string[]>} [options.tools]
 * @returns {import('./rules.mjs').Files} 路径相对仓库根
 * @throws 产品里已经有同名文件
 */
export function rootFiles(files, { root, carried = carriedFiles, tools = toolGroups }) {
  const taken = carry(files, root, carried);
  return new Map([
    ...taken,
    ['package.json', packageJson(files.get('package.json'), root, tools)],
    ['nx.json', nxJson(root('nx.json'))],
    ['tsconfig.base.json', tsconfigBase(root('tsconfig.base.json'))],
    ['tsconfig.json', tsconfig(root('tsconfig.json'))],
    ['pnpm-workspace.yaml', pnpmWorkspace(root('pnpm-workspace.yaml'), taken)]
  ]);
}
