/**
 * 断开平台源码（拆分计划 T32）：平台包与协作包改为按包安装，去掉指向它们源码的 `tsconfig` 引用、Nx 依赖与输入、`@aiao/source`
 * 条件和测试别名。在 `hoist.mjs` 之后做，路径已经相对新的仓库根。
 */
import path from 'node:path';
import { addedText, leftBehind } from './hoist.mjs';
import { applyRules, editJson, replaceEach } from './rules.mjs';

/** 打开它，同一个平台包会主入口取构建产物、子入口取源码，装出两份。 */
export const sourceCondition = '@aiao/source';
const collaborationReadme = 'packages/rx-collaboration/README.md';

/** 内容都去掉了的数组，整项不留。`dependsOn` 除外：空的是「没有前置任务」，不写会落回 `targetDefaults` 的 `^build`。 */
const isEmptied = (key, before, after) =>
  key !== 'dependsOn' && Array.isArray(after) && after.length === 0 && before.length > 0;

/** 改一个对象里写着的那几项。 */
const editKeys = (object, edits) =>
  Object.fromEntries(
    Object.entries(object).flatMap(([key, value]) => {
      if (!Object.hasOwn(edits, key)) return [[key, value]];
      const edited = edits[key](value);
      return isEmptied(key, value, edited) ? [] : [[key, edited]];
    })
  );
const editValues = (object, edit) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, edit(value)]));

const withoutSourceCondition = object =>
  editKeys(object, { conditions: conditions => conditions.filter(condition => condition !== sourceCondition) });

/**
 * 目标跑的是不带走的脚本。
 *
 * @param {{ options?: { command?: string } }} target
 * @returns {boolean}
 */
export const runsLeftBehind = ({ options }) =>
  (options?.command ?? '').split(' ').some(argument => leftBehind.test(argument));

/**
 * 一份 `project.json` 里去掉平台的项目与路径、源码条件，以及不带走的检查。`dependsOn` 指着不存在的项目时 Nx 只给警告，
 * 前置任务悄悄消失，所以这里要去干净。
 */
function detachProject(project, outside) {
  const directories = ['docker', ...outside.values()].map(directory => `${directory}/`);
  const dropped = new Set(Object.keys(project.targets).filter(name => runsLeftBehind(project.targets[name])));
  const isKept = name => !outside.has(name.split(':')[0]) && !dropped.has(name);
  const isKeptInput = input => {
    if (typeof input !== 'string') return true;
    const [, scope, target] = /^!?\{(\w+)\}\/(.*)$/.exec(input) ?? [];
    if (scope === 'workspaceRoot') return !directories.some(directory => target.startsWith(directory));
    return !(scope === 'projectRoot' && leftBehind.test(target));
  };
  const inputs = list => list.filter(isKeptInput);
  const keptDependency = item => {
    if (typeof item === 'string') return isKept(item) ? [item] : [];
    if (!Array.isArray(item.projects)) return [item];
    const projects = item.projects.filter(isKept);
    return projects.length ? [{ ...item, projects }] : [];
  };
  const editTarget = target =>
    editKeys(target, {
      dependsOn: list => list.flatMap(keptDependency),
      inputs,
      options: withoutSourceCondition,
      configurations: configurations => editValues(configurations, withoutSourceCondition)
    });
  const kept = Object.fromEntries(Object.entries(project.targets).filter(([name]) => !dropped.has(name)));
  return editKeys(project, {
    implicitDependencies: list => list.filter(isKept),
    namedInputs: named => editValues(named, inputs),
    targets: () => editValues(kept, editTarget)
  });
}

/** 去掉指出产品之外的工程引用：装好的包只有声明文件，没有工程。 */
const detachTsconfig = (config, file) =>
  editKeys(config, {
    references: references =>
      references.filter(({ path: target }) => !path.posix.join(path.posix.dirname(file), target).startsWith('../'))
  });

const pinVersions = (manifest, packages) => {
  const pin = dependencies =>
    Object.fromEntries(
      Object.entries(dependencies).map(([name, range]) => {
        const isPlatform = range.startsWith('workspace:') && packages.has(name);
        return [name, isPlatform ? packages.get(name).version : range];
      })
    );
  return editKeys(manifest, { dependencies: pin, devDependencies: pin, peerDependencies: pin });
};

const inlinePlatform = `
    // 装好的包默认由 Node 加载。平台包用到的 @visactor/vtable-editors 在 ESM 里写不带扩展名的引用，Node 载不了，整条链交给 Vite
    server: { deps: { inline: [/\\/@aiao\\//, /@ui-sdk/] } },`;

/** 单测配置：去掉指到源码的别名，平台包改由 Vite 处理。 */
function detachVitest(text) {
  const withoutAlias = text
    .replace(/^import \{ sourceAlias \} from .*\n/m, '')
    .replace(/(?:^ *\/\/.*协作包取源码.*\n)?^ *resolve: \{ alias: (?:sourceAlias|\[\.\.\.sourceAlias.*?\]) \},\n/m, '')
    .replace(/^\/\*\* Angular 绑定包.*\n(?:const angularPackages = [\s\S]*?\n\}\)\);|const source = .*)\n/m, '')
    .replace(/^ {2}resolve: \{\n {4}alias: \{\n[\s\S]*?^ {4}\}\n {2}\},\n/m, '');
  return withoutAlias
    .replace(/(?:^ *\/\/.*ui-sdk.*\n)?^ *server: \{ deps: \{ inline: \[\/@ui-sdk\/\] \} \},\n/m, '')
    .replace(/\btest: \{/, `test: {${inlinePlatform}`);
}

/** 开发导航里协作包的那几行：命令只在它自己的仓库里有，说明改看装好的那一份。 */
const detachDashboard = replaceEach([
  [/ *<div class="row">(?:(?!<\/div>)[\s\S])*rx-collaboration:test(?:(?!<\/div>)[\s\S])*<\/div>\n/, ''],
  [collaborationReadme, 'node_modules/@aiao/rx-collaboration/README.md']
]);

const boundaryDescription =
  'ADMIN-US-005: no path in code, configuration or a Markdown link may leave this repository, whether or not the target happens to exist next to the checkout';

/** @returns {import('./rules.mjs').Rule[]} */
const rulesFor = ({ outside, packages }) => [
  { reason: '只在本仓库有用的清单与改写脚本', files: leftBehind, edit: () => undefined },
  {
    reason: '越界检查只留「不许离开仓库」，没有清单可以对账',
    files: ['scripts/check-boundary.mjs', 'scripts/check-boundary.spec.mjs'],
    edit: (_, file) => addedText(file)
  },
  {
    reason: '越界检查的说明',
    files: ['project.json'],
    edit: replaceEach([[/(?<="description": ")ADMIN-US-005: references from the template[^"]*/, boundaryDescription]])
  },
  {
    reason: '协作包不在这里构建，没有「先构建它」可核对',
    files: ['deploy/scripts/build-prerequisites.spec.mjs'],
    edit: () => undefined
  },
  {
    reason: '协作包装的是构建产物，没有源码可核对',
    files: ['scripts/dev/collaboration-source.spec.mjs'],
    edit: () => undefined
  },
  {
    reason: '平台包没有工程可以引用',
    files: /(?:^|\/)tsconfig[^/]*\.json$/,
    edit: editJson(detachTsconfig)
  },
  {
    reason: '协作包装在 node_modules 里',
    files: ['deploy/scripts/lib/paths.mjs'],
    edit: replaceEach([["'packages', 'rx-collaboration'", "'node_modules', '@aiao', 'rx-collaboration'"]])
  },
  {
    reason: 'wasm 从安装好的依赖里取',
    files: /(?:^|\/)project\.json$|\/profile-dashboard-activity\.mjs$/,
    edit: text => text.replaceAll('packages/rx-adapter-sqlite-wasm/node_modules/', 'node_modules/')
  },
  {
    reason: 'Nx 里没有平台的项目与源码',
    files: /(?:^|\/)project\.json$/,
    edit: editJson(project => detachProject(project, outside))
  },
  {
    reason: '平台包按确切版本安装',
    files: /(?:^|\/)package\.json$/,
    edit: editJson(manifest => pinVersions(manifest, packages))
  },
  {
    reason: '平台包装的是构建产物，不打开源码条件',
    files: ['apps/react/vite.config.mts', 'apps/vue/vite.config.mts'],
    edit: replaceEach([[`'${sourceCondition}', `, '']])
  },
  {
    reason: '启动脚本按包名取',
    files: ['apps/react/vite.config.mts', 'apps/vue/vite.config.mts'],
    edit: replaceEach([[/'(?:\.\.\/)+packages\/rx-admin\/src\/bootstrap\.ts'/, "'@aiao/rx-admin'"]])
  },
  {
    reason: '组件包自己的样式单独打成一份，构建产物不引用它，由应用引入',
    files: ['apps/react/src/main.tsx'],
    edit: replaceEach([["import './styles.css';", "import '@aiao/rx-model-react/index.css';\nimport './styles.css';"]])
  },
  {
    reason: '组件包自己的样式单独打成一份，构建产物不引用它，由应用引入',
    files: ['apps/vue/src/main.ts'],
    edit: replaceEach([["import './styles.css';", "import '@aiao/rx-model-vue/index.css';\nimport './styles.css';"]])
  },
  {
    reason: '单测按包名取平台包',
    files: /(?:^|\/)vitest\.[\w.]*config\.mts$|\/vitest\.config\.mts$/,
    edit: detachVitest
  },
  {
    reason: '依赖图用例里平台包的位置',
    files: ['apps/storefront/scripts/check-admin-isolation.spec.mjs'],
    edit: replaceEach([[/'packages\/(rx(?:-[\w-]+)?)'/, "'node_modules/@aiao/$1'"]])
  },
  { reason: '开发导航里协作包的命令与说明', files: ['scripts/dev/dashboard.html'], edit: detachDashboard },
  {
    reason: '起本地栈之前不用构建协作包',
    files: ['scripts/dev/services.spec.mjs'],
    edit: replaceEach([
      [/\[\s*'dev-ports',\s*\{ projects: \['rx-collaboration'\], target: 'build' \}\s*\]/, "['dev-ports']"]
    ])
  }
];

/**
 * @param {import('./rules.mjs').Files} files `hoist()` 的结果
 * @param {object} platform
 * @param {Map<string, string>} platform.outside 留在平台仓库的 Nx 项目：名称 → 目录
 * @param {Map<string, { version: string, spec: string }>} platform.packages 平台包：包名 → 版本与安装来源
 * @returns {import('./rules.mjs').Files}
 */
export const detach = (files, platform) => applyRules(files, rulesFor(platform));
