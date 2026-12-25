/**
 * 把库的入口产物改写成只有 `export *` 的转出。
 *
 * @remarks
 * esbuild（Angular 的生产构建）按文件分包。入口只有 `export *` 时不算有内容，引用直接落到源模块；
 * 打包器保留模块结构后，给入口生成的却是「导入再具名导出」。入口因此有了内容，应用首屏只引用一个符号，
 * 也会沿它的每条导入带上整个包。
 *
 * 新入口按原入口的导出表生成，公开的名字一个不多、一个不少，模块的求值顺序也不变：
 *
 * - 模块的导出全部公开，直接 `export *`；
 * - 只公开一部分或改了名（Vue 组件的 `default as X`），先写进一个只含转出的小文件，入口再 `export *` 它。
 *
 * 入口自己有代码、或者写法认不出时让构建失败，不猜。
 */
import path from 'node:path';

const nameOf = node => node.name ?? node.value;

const fail = (file, reason) => {
  throw new Error(`${file} 只能转出其他模块：${reason}`);
};

const IMPORTED_NAME = {
  ImportDefaultSpecifier: () => 'default',
  ImportSpecifier: specifier => nameOf(specifier.imported)
};

/** 入口里的局部名 → 它来自哪个模块的哪个导出。 */
const readBindings = (program, file) => {
  const bindings = new Map();
  for (const node of program.body.filter(item => item.type === 'ImportDeclaration')) {
    for (const specifier of node.specifiers) {
      const readName = IMPORTED_NAME[specifier.type] ?? fail(file, `不支持 ${specifier.type}`);
      bindings.set(specifier.local.name, { imported: readName(specifier), source: node.source.value });
    }
  }
  return bindings;
};

/** 按来源模块归拢入口的具名转出；整模块转出（`export *`）单独列出。 */
const readReexports = ({ program, file, isBarrel }) => {
  const bindings = readBindings(program, file);
  const named = new Map();
  const stars = [];
  const readers = {
    ExportAllDeclaration: node => {
      if (node.exported) fail(file, '不支持 export * as');
      stars.push(node.source.value);
    },
    ExportNamedDeclaration: node => {
      if (node.declaration) fail(file, '入口里有自己的声明');
      for (const specifier of node.specifiers) {
        const local = nameOf(specifier.local);
        const origin = node.source ? { imported: local, source: node.source.value } : bindings.get(local);
        if (!origin) fail(file, `${local} 不是从其他模块导入的`);
        const names = named.get(origin.source) ?? [];
        named.set(origin.source, [...names, { exported: nameOf(specifier.exported), imported: origin.imported }]);
      }
    },
    ImportDeclaration: () => undefined
  };
  for (const node of program.body) (readers[node.type] ?? fail(file, `入口里有 ${node.type}`))(node);
  const covered = new Set([...named.keys(), ...stars]);
  const imported = program.body.filter(node => node.type === 'ImportDeclaration').map(node => node.source.value);
  const lost = imported.find(source => !covered.has(source) && !isBarrel(source));
  if (lost) fail(file, `导入了却没有转出 ${lost}`);
  return { named, stars };
};

const REEXPORTS = {
  ExportAllDeclaration: () => true,
  ExportNamedDeclaration: node => !node.declaration,
  ImportDeclaration: node => node.specifiers.length > 0
};

/** 模块只转出别的模块、自己没有代码。关掉 tree-shaking 打包时，入口会留下对它的裸导入，去掉不影响运行。 */
const onlyReexports = program => program.body.every(node => REEXPORTS[node.type]?.(node) ?? false);

const renderNames = names =>
  names
    .toSorted((a, b) => (a.exported < b.exported ? -1 : 1))
    .map(({ exported, imported }) => (exported === imported ? exported : `${imported} as ${exported}`))
    .join(', ');

const isWholeModule = (names, moduleExports) =>
  names.every(({ exported, imported }) => exported === imported) &&
  names
    .map(({ exported }) => exported)
    .toSorted()
    .join() === moduleExports?.toSorted().join();

/** 转出文件的位置：包内模块放在它旁边，包外模块放在入口旁边。文件名带上入口名，几个入口各写各的。 */
const reexportFileOf = (source, file) => {
  const { ext, name } = path.posix.parse(file);
  const target =
    source.startsWith('.') ? source.slice(0, -ext.length) : `./${source.replace(/^@/, '').replaceAll('/', '-')}`;
  return `${target}.${name}-exports${ext}`;
};

/**
 * 生成新入口与它需要的转出文件。
 *
 * @param options.program - 原入口的 ESTree
 * @param options.file - 原入口的文件名，如 `index.js`
 * @param options.exportsOf - 按入口里的写法给出包内模块的全部导出名；包外模块返回 `undefined`
 * @param options.isBarrel - 按入口里的写法判断一个模块是否只有转出；是则可以去掉对它的裸导入
 * @returns `entry` 是新入口的代码，`files` 是相对入口的路径 → 代码
 */
export function splitRootEntry({ program, file, exportsOf, isBarrel }) {
  const { named, stars } = readReexports({ program, file, isBarrel });
  const files = new Map();
  const targetOf = (source, names) => {
    if (isWholeModule(names, exportsOf(source))) return source;
    const target = reexportFileOf(source, file);
    const from = source.startsWith('.') ? `./${path.posix.basename(source)}` : source;
    files.set(target, `export { ${renderNames(names)} } from '${from}';\n`);
    return target;
  };
  const sources = new Set(program.body.filter(node => node.source).map(node => node.source.value));
  const targets = [...sources].flatMap(source => [
    ...(named.has(source) ? [targetOf(source, named.get(source))] : []),
    ...(stars.includes(source) ? [source] : [])
  ]);
  const entry = targets.map(target => `export * from '${target}';\n`).join('');
  return { entry, files };
}

/**
 * 打包插件：配合 `preserveModules` 使用，改写 `file` 这个入口产物。有几个入口要改写就用几次。
 *
 * @param file - 入口的产物文件名，如 `index.js`
 */
export const rootEntryReexports = file => ({
  name: 'root-entry-reexports',
  generateBundle(_options, bundle) {
    const entry = bundle[file];
    if (entry?.type !== 'chunk') throw new Error(`没有入口产物 ${file}`);
    const resolve = source => path.posix.join(path.posix.dirname(file), source);
    const chunkOf = source => (source.startsWith('.') ? bundle[resolve(source)] : undefined);
    const { entry: code, files } = splitRootEntry({
      program: this.parse(entry.code),
      file,
      exportsOf: source => chunkOf(source)?.exports,
      isBarrel: source => {
        const chunk = chunkOf(source);
        return chunk !== undefined && onlyReexports(this.parse(chunk.code));
      }
    });
    entry.code = code;
    entry.map = null;
    for (const [target, source] of files) this.emitFile({ type: 'asset', fileName: resolve(target), source });
  }
});
