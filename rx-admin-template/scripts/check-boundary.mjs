/**
 * 越界检查（ADMIN-US-005）：模板只经协作包的公开入口与发布的平台包使用本仓库的代码，不再新增直接指向模板之外的引用。
 *
 * 查的是离开产品根的相对路径、拼出来的仓库根路径、写成字符串的 `packages/…` 与 `docker/…`、协作包打包后没有的入口，
 * 以及协作包的 Nx 任务。目录常量在定义处记一次，从它往下拼的每一处另记；拿参数拼路径的函数，每次调用记一次。
 *
 * 已有的越界按「文件 + 去处」计数，登记在两份清单里，每条写明由哪个任务消掉，任务编号见
 * `requirements/plans/standalone-repository-tasks.md`。去处 `仓库根` 是自己算出仓库根，`仓库根/*` 是从仓库根往下拼、拼到哪里算不出：
 *
 * - `boundary/allowlist.json`：只许减少，T26 要求它已经清空；
 * - `boundary/at-switch.json`：模板还在本仓库时去不掉的，切换时由 T31、T32 改写。包括 `tsconfig` 与构建配置、根目录的产物、
 *   Nx 的 `inputs` 与依赖（CI 靠它们选中用例，新增的也登记在这里），以及两边在同一个仓库里才有意义的：`gitState()` 查协作包
 *   有没有未提交的改动、开发导航里的协作包命令与链接、隔离检查与它用例里的依赖图、本检查自己。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { packedManifest } from '../../packages/rx-collaboration/scripts/package-manifest.mjs';
import { productRoot, workspaceRoot } from '../deploy/scripts/lib/paths.mjs';
import { createReferenceScanner } from './boundary/references.mjs';

const product = path.basename(productRoot);
/**
 * 需求、文档与部署证据是文字记录，商城旧版安装文件的来源也是：它写着那些文件在旧提交里的路径，改了就和历史对不上。检查自己的清单写着去处，
 * 用例写着反例；改写脚本写着改之前与改之后的路径。
 */
const unscanned =
  /^(requirements|deploy\/evidence|packages\/shop-server\/tests\/fixtures\/shop-releases|scripts\/(?:boundary|standalone))\/.*|\.md$|^scripts\/check-boundary\.spec\.mjs$/;
const switchTasks = ['T31', 'T32'];
/** 从这个任务起，允许清单必须是空的。 */
const rehearsal = 'T26';

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const tracked = (cwd, ...patterns) =>
  execFileSync('git', ['ls-files', '-z', '--', ...patterns], { cwd, encoding: 'utf8' })
    .split('\0')
    .filter(file => file && statSync(path.join(cwd, file), { throwIfNoEntry: false })?.isFile());

/** 这个文件要不要扫描，路径相对产品根。 */
export const isScanned = file => !unscanned.test(file);

/** 要扫描的文件，相对产品根：git 跟踪、工作区里还在的。 */
export const scannedFiles = root => tracked(path.join(root, product), '.').filter(isScanned);

/**
 * 模板可以用的协作包入口：打包之后还在的。
 *
 * @param manifest 协作包的 package.json
 */
export function allowedEntries(manifest) {
  const { version } = manifest;
  return new Set(Object.keys(packedManifest(manifest, { version, platformVersion: version }).exports));
}

/** 模板之外的 Nx 项目：名称 → 相对仓库根的目录。 */
export const outsideProjects = root =>
  new Map(
    tracked(root, 'project.json', '*/project.json')
      .filter(file => !file.startsWith(`${product}/`))
      .map(file => [readJson(path.join(root, file)).name, path.posix.dirname(file)])
  );

/**
 * 模板里全部指向模板之外的引用。
 *
 * @param {{ workspaceRoot: string, entries: Set<string> }} options 仓库根与允许的协作包入口
 * @returns {{ file: string, line: number, kind: string, target: string }[]} 文件相对产品根，`kind` 是去处，`target` 是具体的路径或任务
 */
export function findReferences({ workspaceRoot: root, entries }) {
  const texts = new Map(scannedFiles(root).map(file => [file, readFileSync(path.join(root, product, file), 'utf8')]));
  return referencesIn(texts, { entries, outside: outsideProjects(root) });
}

/**
 * 一组文件里指向模板之外的引用。
 *
 * @param {Map<string, string>} texts 要扫描的文件：相对产品根的路径 → 内容
 * @param {object} options
 * @param {Set<string>} options.entries 允许的协作包入口
 * @param {Map<string, string>} options.outside 模板之外的 Nx 项目：名称 → 目录
 * @param {boolean} [options.hoisted] 产品根已经提到仓库根（独立安装检查的副本）
 * @returns {{ file: string, line: number, kind: string, target: string }[]} 同 {@link findReferences}
 */
export function referencesIn(texts, { entries, outside, hoisted }) {
  const read = file => texts.get(path.posix.relative(product, file));
  const scan = createReferenceScanner({ product, entries, outside, read, hoisted });
  return [...texts.keys()].flatMap(file => scan(`${product}/${file}`).map(reference => ({ file, ...reference })));
}

function entryProblem({ file, kind, count, task }, known, atSwitch) {
  const name = `${file} → ${kind}`;
  if (known.has(name)) return `${name}：重复登记，两份清单合起来只能有一条`;
  if (!Number.isInteger(count) || count < 1) return `${name}：count 要写成大于 0 的整数`;
  if (!/^T\d\d$/.test(task ?? '')) return `${name}：要写明由拆分计划的哪个任务消掉`;
  if (atSwitch)
    return switchTasks.includes(task) ? undefined : `${name}：写的是 ${task}，at-switch.json 只登记 T31、T32`;
  return task < rehearsal ? undefined : `${name}：写的是 ${task}，allowlist.json 里的要在 ${rehearsal} 之前消掉`;
}

const place = ({ file, line, target }) => `  ${file}:${line} 指向 ${target}`;

/** 一条登记与现状不符时的说明；相符时为 undefined。 */
function countProblem({ file, kind, count }, references, files) {
  const now = references.length;
  if (now === count) return undefined;
  if (now === 0) {
    const reason = files.includes(file) ? '已经没有了' : '文件已经不在';
    return `${file} → ${kind}：${reason}，从清单里删掉这一条`;
  }
  const summary = `${file} → ${kind}：登记 ${count} 处，现在 ${now} 处`;
  return now < count ? `${summary}，把清单改成 ${now}` : [`${summary}：`, ...references.map(place)].join('\n');
}

/**
 * 查出的引用与两份清单对账。
 *
 * @param references `findReferences()` 的结果
 * @param {{ files: string[], allowlist: object[], atSwitch: object[] }} lists 扫描过的文件与两份清单
 * @returns {string[]} 逐条的问题，空数组表示一致
 */
export function boundaryProblems(references, { files, allowlist, atSwitch }) {
  const groups = Map.groupBy(references, ({ file, kind }) => `${file} → ${kind}`);
  const known = new Set();
  const problems = [];
  for (const entry of [...allowlist, ...atSwitch]) {
    const name = `${entry.file} → ${entry.kind}`;
    const problem =
      entryProblem(entry, known, atSwitch.includes(entry)) ?? countProblem(entry, groups.get(name) ?? [], files);
    if (problem) problems.push(problem);
    known.add(name);
  }
  for (const [name, found] of groups)
    if (!known.has(name)) problems.push([`${name}：没有登记的越界引用`, ...found.map(place)].join('\n'));
  return problems;
}

const total = list => list.reduce((sum, { count }) => sum + count, 0);

function main() {
  const [allowlist, atSwitch] = ['allowlist', 'at-switch'].map(name =>
    readJson(path.join(import.meta.dirname, 'boundary', `${name}.json`))
  );
  const entries = allowedEntries(readJson(path.join(workspaceRoot, 'packages/rx-collaboration/package.json')));
  const references = findReferences({ workspaceRoot, entries });
  const problems = boundaryProblems(references, { files: scannedFiles(workspaceRoot), allowlist, atSwitch });
  if (problems.length === 0) {
    console.log(`✅ 模板没有新的越界引用（允许清单 ${total(allowlist)} 处，切换时改 ${total(atSwitch)} 处）`);
    return;
  }
  console.error(problems.join('\n'));
  console.error(
    `❌ ${problems.length} 处与 scripts/boundary/ 的清单不符。不要新增指向模板之外的引用：协作包只用 exports 里的公开入口，平台包按包名导入。` +
      '去掉了引用就同步改清单。只有 Nx 的 inputs、dependsOn 与 implicitDependencies 可以新增，登记在 at-switch.json'
  );
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
