// 打包前核对：协作包用到的平台能力，在它声明的那个 `@aiao/*` 版本里是不是都有（`pack.mjs` 用，用例在 tests/released-platform.spec.ts）。
//
// 做法是拿发布标签 `v<版本>` 里的平台源码，对协作包现在的源码再做一次类型检查。标签的内容直接从 git 取，不联网、不落盘。
// 公开 API 基线（requirements/api-baseline）只记导出名与种类，认不出参数、字段的变化，所以不用它判定。
// 安装数据库用的 SQL 不参与类型检查，逐份与标签里的比内容。
//
// 认得到：缺包、缺入口、缺导出、参数与字段等一切类型上的差异；安装用的 SQL 改过或新增。
// 协作函数把平台代码打了进去，实现改了也会跟着变：打进去的平台包里哪些在发布之后改过，另由 `changedPlatform()` 列出，只提示、不拦。
//
// 认不到：类型没变、行为变了；经 any 或类型断言绕过的用法；样式的变化；npm 上的包与标签不一致。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { discoverRelease } from '../../../scripts/audit/lib/package-discovery.mjs';

const unresolvedModule = new Set([2307, 2792, 7016]);
const missingExport = new Set([2305, 2307, 2614, 2724, 2792]);
/** 隐式 any：同一个文件里缺了导出时，多半是它连带出来的。 */
const implicitAny = new Set([7005, 7006, 7019, 7031, 7034]);
const typed = /\.([cm]?ts|tsx|json)$/;

/** 标签里参与类型检查的文件：绝对路径 → 内容。 */
function releasedFiles(workspace, tag) {
  const git = (args, input) => execFileSync('git', args, { cwd: workspace, input, maxBuffer: 2 ** 30 });
  const names = git(['ls-tree', '-r', '-z', '--name-only', tag, 'packages', 'tsconfig.base.json'])
    .toString()
    .split('\0')
    .filter(name => typed.test(name));
  const blobs = git(['cat-file', '--batch'], names.map(name => `${tag}:${name}\n`).join(''));
  const files = new Map();
  let offset = 0;
  for (const name of names) {
    const header = blobs.indexOf('\n', offset);
    const size = Number(blobs.subarray(offset, header).toString().split(' ').at(-1));
    files.set(path.join(workspace, name), blobs.subarray(header + 1, header + 1 + size).toString());
    offset = header + size + 2;
  }
  return files;
}

/** 编译宿主：`packages/` 下除协作包以外的内容一律来自标签，`node_modules/@aiao/*` 也指过去；其余读磁盘。 */
function releasedHost(options, { workspace, project, files, directories }) {
  const host = ts.createCompilerHost(options, true);
  const packages = path.join(workspace, 'packages') + path.sep;
  const folders = new Set();
  for (const file of files.keys())
    for (let folder = path.dirname(file); !folders.has(folder); folder = path.dirname(folder)) folders.add(folder);
  const locate = file => {
    const [, name, rest] = /\/node_modules\/(@aiao\/[^/]+)(.*)$/.exec(file) ?? [];
    if (!name) return path.resolve(file);
    // 标签里没有发布的包：给一个不存在的位置，不去读工作区里现成的那一份
    return path.join(directories.get(name) ?? path.join(packages, name), rest);
  };
  const released = file =>
    file.startsWith(packages) && !`${file}/`.startsWith(`${project}/`) && !file.includes('/node_modules');
  const answer = (fromTag, fromDisk) => file => {
    const target = locate(file);
    return released(target) ? fromTag(target) : fromDisk(target);
  };
  const readFile = answer(file => files.get(file), host.readFile);
  return {
    ...host,
    readFile,
    fileExists: answer(file => files.has(file), host.fileExists),
    directoryExists: answer(folder => folders.has(folder), host.directoryExists),
    realpath: answer(file => file, host.realpath),
    getSourceFile(file, language) {
      const text = readFile(file);
      return text === undefined ? undefined : ts.createSourceFile(file, text, language, true);
    }
  };
}

function releasedProgram({ workspace, project, files, directories }) {
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(project, 'tsconfig.package.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      }
    }
  );
  const base = ts.parseConfigFileTextToJson(
    'tsconfig.base.json',
    files.get(path.join(workspace, 'tsconfig.base.json'))
  ).config;
  const options = {
    ...config.options,
    noEmit: true,
    composite: false,
    incremental: false,
    declaration: false,
    emitDeclarationOnly: false,
    rootDir: undefined,
    outDir: undefined,
    tsBuildInfoFile: undefined,
    customConditions: ['@aiao/source'],
    paths: base.compilerOptions.paths,
    pathsBasePath: workspace
  };
  const host = releasedHost(options, { workspace, project, files, directories });
  return ts.createProgram(config.fileNames, options, host);
}

/** 覆盖某个位置的最内层节点。 */
function nodeAt(source, position) {
  const inside = node =>
    ts.forEachChild(node, child => (child.pos <= position && position < child.end ? child : undefined));
  let node = source;
  for (let next = inside(node); next; next = inside(node)) node = next;
  return node;
}

/** 说明一处差异指的是平台的哪个导出：由内向外找第一个声明在平台包里的符号。 */
function platformNames(checker, directories) {
  const packageOf = symbol => {
    const file = symbol?.declarations?.[0]?.getSourceFile().fileName ?? '';
    return [...directories].find(([, directory]) => file.startsWith(`${directory}/`))?.[0];
  };
  const resolved = symbol =>
    symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const ofType = type => type?.aliasSymbol ?? type?.getSymbol();
  /** 某个类型上的成员：写成「类型.成员」，命名空间导入上的就是导出名本身。 */
  const member = (holder, name) => {
    const owner = resolved(ofType(checker.getTypeAtLocation(holder)));
    return [owner, owner && owner.flags & ts.SymbolFlags.ValueModule ? name : `${owner?.name}.${name}`];
  };
  const symbolAt = node => {
    if (ts.isPropertyAccessExpression(node)) return member(node.expression, node.name.text);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent))
      return member(node.parent.parent, (node.propertyName ?? node.name).getText());
    if (ts.isObjectLiteralExpression(node)) return [ofType(checker.getContextualType(node))];
    if (ts.isCallExpression(node) || ts.isNewExpression(node))
      return [resolved(checker.getSymbolAtLocation(node.expression))];
    return ts.isIdentifier(node) ? [resolved(checker.getSymbolAtLocation(node))] : [];
  };
  return start => {
    for (let node = start; node; node = node.parent) {
      const [symbol, name = symbol?.name] = symbolAt(node);
      const entry = packageOf(symbol);
      if (entry) return { entry, name };
    }
    return { entry: '@aiao/*', name: '' };
  };
}

/** 导入、导出语句里的模块名与导出名；不在这种语句里时为 undefined。 */
function importedName(start) {
  const specifier = ts.findAncestor(start, node => ts.isImportSpecifier(node) || ts.isExportSpecifier(node));
  const from = ts.findAncestor(start, node => ts.isImportDeclaration(node) || ts.isExportDeclaration(node));
  const module = from?.moduleSpecifier ?? (ts.isStringLiteral(start) ? start : undefined);
  return module && { entry: module.text, name: specifier ? (specifier.propertyName ?? specifier.name).text : '' };
}

/** 依赖里有哪些在这个标签里没有发布、或发布的不是这个版本。 */
function unpublished(release, dependencies) {
  const versions = new Map(release.packages.map(({ name, manifest }) => [name, manifest.version]));
  return dependencies
    .filter(name => versions.get(name) !== release.version)
    .map(name => ({
      entry: name,
      name: '',
      reason:
        versions.has(name) ?
          `${release.tag} has version ${versions.get(name)}`
        : `${release.tag} has no such package, or it is private there and not published`,
      at: []
    }));
}

/** 安装数据库用的 SQL 里，发布之后改过或新增的。逐字节比：注释也算，使用方拿到的就不是发布的那一份。 */
function unreleasedSql(workspace, tag, sql) {
  const git = args => execFileSync('git', args, { cwd: workspace, maxBuffer: 2 ** 30 });
  const released = new Set(
    git(['ls-tree', '-r', '-z', '--name-only', tag, '--', ...sql])
      .toString()
      .split('\0')
  );
  return sql.flatMap(file => {
    const use = reason => [{ entry: file, name: '', reason, at: [] }];
    if (!released.has(file)) return use(`${tag} does not have it`);
    const same = git(['cat-file', 'blob', `${tag}:${file}`]).equals(readFileSync(path.join(workspace, file)));
    return same ? [] : use(`differs from the one in ${tag}`);
  });
}

/** 包、导出与原因都相同的合成一条，位置并在一起。 */
function merged(uses) {
  const found = new Map();
  for (const { at, ...use } of uses) {
    const key = JSON.stringify([use.entry, use.name, use.reason]);
    const known = found.get(key) ?? { ...use, at: [] };
    known.at.push(...at);
    found.set(key, known);
  }
  return [...found.values()];
}

/**
 * 列出协作包用到、而声明的平台版本里没有的能力。
 *
 * @param options `workspace` 仓库根，`project` 协作包目录，`version` 文件包要声明的 `@aiao/*` 版本，`dependencies` 它依赖的平台包，
 *   `sql` 安装数据库用的 SQL（相对仓库根，见 package-manifest.mjs 的 `installSql`）
 * @returns 逐条的 `{ entry, name, reason, at }`：哪个包、入口或 SQL 文件，哪个导出，差在哪，用在哪些位置；空数组表示都有。
 *   标签不在本地、标签里的源码缺第三方依赖时判不了，也各算一条，不当作通过
 */
export function unreleasedUses({ workspace, project, version, dependencies, sql }) {
  const tag = `v${version}`;
  let release;
  try {
    release = discoverRelease(workspace, tag);
  } catch (error) {
    return [{ entry: '@aiao/*', name: version, reason: error.message, at: [] }];
  }
  const files = releasedFiles(workspace, tag);
  const directories = new Map(release.packages.map(({ name, directory }) => [name, directory]));
  const program = releasedProgram({ workspace, project, files, directories });
  const nameOf = platformNames(program.getTypeChecker(), directories);
  const position = ({ file, start }) =>
    `${path.relative(workspace, file.fileName)}:${file.getLineAndCharacterOfPosition(start).line + 1}`;
  const reasonOf = ({ messageText }) => ts.flattenDiagnosticMessageText(messageText, ' ');

  const inProject = source => {
    const diagnostics = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
    const missing = diagnostics.some(({ code }) => missingExport.has(code));
    return diagnostics
      .filter(({ code }) => !(missing && implicitAny.has(code)))
      .map(diagnostic => {
        const node = nodeAt(source, diagnostic.start);
        const known = missingExport.has(diagnostic.code) ? importedName(node) : undefined;
        return { ...(known ?? nameOf(node)), reason: reasonOf(diagnostic), at: [position(diagnostic)] };
      });
  };
  // 平台源码自己的类型错误与协作包无关；只有缺第三方依赖要报：类型退化成 any，差异就认不出了
  const inRelease = source =>
    program
      .getSemanticDiagnostics(source)
      .filter(({ code }) => unresolvedModule.has(code))
      .map(diagnostic => ({
        entry: [...directories].find(([, directory]) => source.fileName.startsWith(`${directory}/`))?.[0] ?? '@aiao/*',
        name: importedName(nodeAt(source, diagnostic.start))?.entry ?? '',
        reason: `cannot be checked: ${reasonOf(diagnostic)}`,
        at: [`${tag}:${position(diagnostic)}`]
      }));
  const uses = program.getSourceFiles().flatMap(source =>
    source.fileName.startsWith(`${project}/`) ? inProject(source)
    : files.has(source.fileName) ? inRelease(source)
    : []
  );
  return merged([...unpublished(release, dependencies), ...unreleasedSql(workspace, tag, sql), ...uses]);
}

/** 平台包 `src/` 里不进产物的：用例、测试助手与基准。 */
const testSource = /\.(spec|test|testing|bench)\.[cm]?tsx?$/;

/**
 * 打进协作函数的平台包里，发布之后改过源码的：函数带的是打包那一刻的实现，网页用的是 npm 上那个版本的。
 *
 * @param options `workspace` 仓库根，`version` 文件包声明的 `@aiao/*` 版本（标签要在本地），`modules` 打进函数的文件的绝对路径
 *   （`buildEdge()` 的返回值）
 * @returns 包名，按名字排序；空数组表示都与发布时相同
 */
export function changedPlatform({ workspace, version, modules }) {
  const { packages } = discoverRelease(workspace, `v${version}`);
  const bundled = packages.filter(({ directory }) => modules.some(file => file.startsWith(directory + path.sep)));
  return bundled
    .filter(({ directory }) => {
      const args = ['diff', '--name-only', '-z', `v${version}`, '--', path.join(directory, 'src')];
      const files = execFileSync('git', args, { cwd: workspace, encoding: 'utf8' }).split('\0').filter(Boolean);
      return files.some(file => !testSource.test(file));
    })
    .map(({ name }) => name)
    .sort();
}
