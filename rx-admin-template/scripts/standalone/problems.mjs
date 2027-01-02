/** 核对改写好的整棵树：没有一处还指着本仓库，每个平台包都从 tgz 装。装之前就能查出来的都在这里，装完的在 `installed.mjs`。 */
import { boundaryProblems, isScanned, referencesIn } from '../check-boundary.mjs';
import { sourceCondition } from './detach.mjs';
import { currentDocuments } from './documents.mjs';
import { product, productPrefix } from './hoist.mjs';
import { holds, linkProblems } from './links.mjs';
import { runtimeProblems } from './runtime.mjs';

/** 不是引用的：忽略规则、第三方补丁，以及另行核对的 pnpm 配置与锁文件。 */
const notReferences = /^(?:\.(?:git|prettier)ignore|patches\/.*|pnpm-(?:lock|workspace)\.yaml)$/;
const platformScope = '@aiao/';

const prefixProblems = texts =>
  [...texts].flatMap(([file, text]) =>
    [...text.matchAll(productPrefix)].map(({ index }) => {
      const written = /^\S*/.exec(text.slice(index))[0];
      return `${file}：路径里还有原来的目录名 → ${written}`;
    })
  );

/** 现行文档里的目录名：路径前缀，与 pnpm 的 `-C`。上面的扫描不看 Markdown，别的文档是当时的记录。 */
function documentProblems(files) {
  const texts = new Map(currentDocuments.map(file => [file, files.get(file)]));
  const changed = `-C ${product}`;
  const commands = [...texts].filter(([, text]) => text.includes(changed));
  return [...prefixProblems(texts), ...commands.map(([file]) => `${file}：命令里还有 ${changed}，产品根已经是仓库根`)];
}

/** 单独写着的目录名：拼路径、当 cwd、传给 git。 */
const bareProduct = new RegExp(`(['"\`])${product}\\1`);
/** `project.json` 里写项目名的几项，产品根的项目与目录同名。 */
const projectNames = /"(?:name|implicitDependencies|projects)": (?:"[^"]*"|\[[^\]]*\])/g;
/** 在自己的临时目录里照旧布局建夹具的用例。 */
const ownFixtures = ['scripts/check-ac-continuity.spec.mjs', 'scripts/check-requirements.spec.mjs'];

const bareProductProblems = texts =>
  [...texts]
    .filter(([file]) => !ownFixtures.includes(file))
    .filter(([file, text]) => bareProduct.test(file.endsWith('project.json') ? text.replace(projectNames, '') : text))
    .map(([file]) => `${file}：单独写着原来的目录名 ${product}`);

const generated = /^(?:dist|coverage|node_modules)(?:\/|$)/;

/** Nx 配置里的 `{workspaceRoot}/…`，取到通配之前的那一段。 */
const workspacePaths = text =>
  [...text.matchAll(/\{workspaceRoot\}\/([^"\s]+)/g)].map(([, written]) => {
    const parts = written.split('/');
    const wildcard = parts.findIndex(part => /[*{?]/.test(part));
    return parts.slice(0, wildcard === -1 ? undefined : wildcard).join('/');
  });

/** 指着不存在的文件时 Nx 不报错，只是那个文件改了也不会重跑。 */
const workspacePathProblems = files =>
  [...files]
    .filter(([file]) => /(?:^|\/)(?:project|nx)\.json$/.test(file))
    .flatMap(([file, text]) =>
      workspacePaths(text)
        .filter(target => target && !generated.test(target) && !holds(files, target))
        .map(target => `${file}：{workspaceRoot}/${target} 不在新仓库里`)
    );

const conditionProblems = texts =>
  [...texts]
    .filter(([, text]) => text.includes(sourceCondition))
    .map(([file]) => `${file}：还留着 ${sourceCondition} 条件，同一个平台包会装出两份`);

const overrideProblems = (workspace, packages) =>
  [...packages]
    .filter(([name, { spec }]) => !workspace.includes(`  '${name}': ${spec}\n`))
    .map(([name, { spec }]) => `pnpm-workspace.yaml：${name} 没有 override 指到 ${spec}，会从 npm 装到同号的包`);

/** 依赖里的 `@aiao/*`：要么是模板自己的包，要么是平台打出来的那一版。 */
function dependencyProblems(files, packages) {
  const manifests = [...files]
    .filter(([file]) => /(?:^|\/)package\.json$/.test(file))
    .map(([file, text]) => ({ file, ...JSON.parse(text) }));
  const own = new Set(manifests.map(({ name }) => name));
  return manifests.flatMap(({ file, dependencies, devDependencies, peerDependencies }) =>
    Object.entries({ ...dependencies, ...devDependencies, ...peerDependencies })
      .filter(([name]) => name.startsWith(platformScope) && !own.has(name))
      .filter(([name, range]) => packages.get(name)?.version !== range)
      .map(([name, range]) => `${file}：${name} 写的是 ${range}，平台包里没有这一版`)
  );
}

const scannedTexts = files => new Map([...files].filter(([file, text]) => typeof text === 'string' && isScanned(file)));

/**
 * 核对改写之前的模板：切换清单登记的每一条都命中得到，改完为零才说明是改掉的，不是没扫到。
 *
 * @param {import('./rules.mjs').Files} files 产品目录里的文件，路径相对产品根
 * @param {object} context
 * @param {Map<string, string>} context.outside 留在平台仓库的 Nx 项目：名称 → 目录
 * @param {Set<string>} context.entries 协作包允许使用的入口
 * @param {object[]} context.allowlist `scripts/boundary/allowlist.json`
 * @param {object[]} context.atSwitch `scripts/boundary/at-switch.json`
 * @returns {string[]} 逐条的问题
 */
export function switchProblems(files, { outside, entries, allowlist, atSwitch }) {
  const texts = scannedTexts(files);
  return boundaryProblems(referencesIn(texts, { entries, outside }), { files: [...texts.keys()], allowlist, atSwitch });
}

/**
 * 核对改写好的整棵树。
 *
 * @param {import('./rules.mjs').Files} files `convertSteps()` 最后一步的结果
 * @param {object} context
 * @param {Map<string, string>} context.outside 留在平台仓库的 Nx 项目：名称 → 目录
 * @param {Map<string, { version: string, spec: string }>} context.packages
 * @param {import('./links.mjs').Source} context.source
 * @param {Set<string>} context.entries 协作包允许使用的入口
 * @param {object[]} context.allowlist 还没到任务的越界，`scripts/boundary/allowlist.json`
 * @returns {string[]} 逐条的问题
 */
export function treeProblems(files, { outside, packages, source, entries, allowlist }) {
  const texts = new Map([...scannedTexts(files)].filter(([file]) => !notReferences.test(file)));
  const references = referencesIn(texts, { entries, outside, hoisted: true });
  return [
    ...boundaryProblems(references, { files: [...texts.keys()], allowlist, atSwitch: [] }),
    ...prefixProblems(texts),
    ...bareProductProblems(texts),
    ...workspacePathProblems(files),
    ...conditionProblems(texts),
    ...overrideProblems(files.get('pnpm-workspace.yaml'), packages),
    ...dependencyProblems(files, packages),
    ...documentProblems(files),
    ...linkProblems(files, source),
    ...runtimeProblems(files)
  ];
}
