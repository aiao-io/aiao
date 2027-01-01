import assert from 'node:assert/strict';
import fs, {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import ts from 'typescript';

import {
  renderTypes,
  TYPES_FILE,
  VENDORED_FILES,
  VENDORED_PATHS,
  vendoredTypes,
  vendorWaSqlite,
  WA_SQLITE_ROOT,
  WA_SQLITE_SUBPATHS
} from '../../packages/rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs';
import { auditWaSqliteBundle } from './wa-sqlite-bundle.mjs';
import { WA_SQLITE_ENGINE_SHA256 } from './wa-sqlite-integrity.mjs';

const PACKAGES = join(import.meta.dirname, '../../packages');
const upstreamTypes = readFileSync(join(WA_SQLITE_ROOT, 'src/types/index.d.ts'), 'utf8');
const importsOf = text => ts.preProcessFile(text, true, true).importedFiles.map(({ fileName }) => fileName);

/** 一个包的源码（不含测试）里引用 wa-sqlite 的全部写法。 */
const engineImports = name => {
  const root = join(PACKAGES, name, 'src');
  const files = readdirSync(root, { recursive: true }).filter(
    file => /\.(?:ts|js)$/.test(file) && !file.includes('__tests__')
  );
  return files
    .flatMap(file => importsOf(readFileSync(join(root, file), 'utf8')))
    .filter(id => /^wa-sqlite(\/|$)/.test(id));
};

let root;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'wa-sqlite-bundle-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** 跑一遍构建插件，把文件写进 `<root>/dist/wa-sqlite/`。 */
function vendor(options) {
  const plugin = vendorWaSqlite(options);
  plugin.configResolved({ root, build: { outDir: './dist' } });
  plugin.closeBundle();
}

/** 照发布包的样子搭一个：真的 manifest 与 LICENSE、插件写出的文件，加一个最小的入口。 */
function fixture(directory, options) {
  for (const file of ['package.json', 'LICENSE']) cpSync(join(PACKAGES, directory, file), join(root, file));
  vendor(options);
  const entry = directory === 'rx-adapter-wa-sqlite' ? "import './wa-sqlite/src/sqlite-api.js';\n" : 'export {};\n';
  writeFileSync(join(root, 'dist/index.js'), entry);
  writeFileSync(join(root, 'dist/index.d.ts'), "export type { A } from './types.js';\n");
  writeFileSync(join(root, 'dist/types.d.ts'), 'export type A = 1;\n');
}

test('类型改写：只剩模块导出，不再依赖 wa-sqlite 这个包，单独能过类型检查', () => {
  const types = vendoredTypes(upstreamTypes);
  assert.doesNotMatch(types, /^declare /m);
  assert.deepEqual(importsOf(types), []);

  const file = join(root, 'types.ts');
  const consumer = join(root, 'consumer.ts');
  writeFileSync(file, types);
  writeFileSync(
    consumer,
    "import type { SQLiteAPI, SQLiteVFS } from './types.js';\nexport const register = (api: SQLiteAPI, vfs: SQLiteVFS): number => api.vfs_register(vfs, true);\n"
  );
  const program = ts.createProgram([consumer], {
    strict: true,
    noEmit: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    types: []
  });
  assert.deepEqual(
    ts.getPreEmitDiagnostics(program).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n')),
    []
  );
});

test('类型改写：上游的声明变了就报错', () => {
  assert.throws(() => vendoredTypes('interface SQLiteAPI {}\n'), /找不到第一个 declare module/);
  for (const name of ['SQLiteAPI', 'SQLiteVFS']) {
    const renamed = upstreamTypes.replace(`declare interface ${name} {`, `declare class ${name} {`);
    assert.throws(() => vendoredTypes(renamed), new RegExp(`类型声明里没有 ${name}`));
  }
});

test('仓库里提交的类型与装着的 wa-sqlite 一致', async () => {
  assert.equal(
    readFileSync(TYPES_FILE, 'utf8'),
    await renderTypes(),
    '重新生成：node packages/rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs'
  );
});

test('文件清单完整：源码引用的都带上，它们之间的相对引用也都在清单里', () => {
  const imports = new Set(engineImports('rx-adapter-wa-sqlite'));
  assert.deepEqual([...imports].sort(), ['wa-sqlite', ...WA_SQLITE_SUBPATHS].sort());
  for (const id of imports) assert.ok(VENDORED_FILES.includes(VENDORED_PATHS[id].replace('./wa-sqlite/', '')), id);

  const relative = VENDORED_FILES.filter(file => /\.m?js$/.test(file)).flatMap(file =>
    importsOf(readFileSync(join(WA_SQLITE_ROOT, file), 'utf8'))
      .filter(id => id.startsWith('.'))
      .map(id => posix.join(dirname(file), id))
  );
  assert.ok(relative.length > 0);
  assert.deepEqual(
    relative.filter(file => !VENDORED_FILES.includes(file)),
    []
  );
  for (const file of Object.keys(WA_SQLITE_ENGINE_SHA256)) assert.ok(VENDORED_FILES.includes(file), file);
});

test('小程序适配器只用 wa-sqlite 的主入口：它是纯 JS，可以打进产物', () => {
  assert.deepEqual([...new Set(engineImports('rx-adapter-miniprogram'))], ['wa-sqlite']);
});

test('构建插件：清单里有上游没有的文件就报错', () => {
  assert.throws(() => vendor({ files: ['src/missing.js'] }), /ENOENT/);
});

test('两个包照样子搭出来都通过', () => {
  fixture('rx-adapter-wa-sqlite');
  assert.deepEqual(auditWaSqliteBundle(root), []);
  rmSync(join(root, 'dist'), { recursive: true });
  fixture('rx-adapter-miniprogram', { files: ['LICENSE'] });
  assert.deepEqual(auditWaSqliteBundle(root), []);
});

test('少了文件：清单报缺，引用它的文件也报', () => {
  fixture('rx-adapter-wa-sqlite');
  rmSync(join(root, 'dist/wa-sqlite/src/examples/Lock.js'));
  assert.deepEqual(auditWaSqliteBundle(root), [
    '缺少 dist/wa-sqlite/src/examples/Lock.js',
    'dist/wa-sqlite/src/examples/LazyLock.js 引用的 ./Lock.js 不在产物里',
    'dist/wa-sqlite/src/examples/WriteAhead.js 引用的 ./Lock.js 不在产物里'
  ]);
});

test('随包文件改了任何一个都报', () => {
  fixture('rx-adapter-wa-sqlite');
  for (const file of VENDORED_FILES) {
    const target = join(root, 'dist/wa-sqlite', file);
    const original = readFileSync(target);
    appendFileSync(target, '\n');
    assert.deepEqual(auditWaSqliteBundle(root), [`dist/wa-sqlite/${file} 与固定的上游提交不一致`]);
    writeFileSync(target, original);
  }
});

test('引擎文件比的是固定的哈希：装着的那份跟着一起变了也报', () => {
  fixture('rx-adapter-wa-sqlite');
  const engines = Object.keys(WA_SQLITE_ENGINE_SHA256);
  for (const file of engines) appendFileSync(join(root, 'dist/wa-sqlite', file), '\n');
  const installed = join(root, 'installed');
  cpSync(join(root, 'dist/wa-sqlite'), installed, { recursive: true });
  assert.deepEqual(
    auditWaSqliteBundle(root, installed).sort(),
    engines.map(file => `dist/wa-sqlite/${file} 与固定的上游提交不一致`).sort()
  );
});

test('Windows 列出的路径是反斜杠，报错里照样写正斜杠', t => {
  fixture('rx-adapter-wa-sqlite');
  mkdirSync(join(root, 'dist/chunks'));
  writeFileSync(join(root, 'dist/chunks/dynamic.js'), "export const load = () => import('wa-sqlite');\n");
  const original = fs.readdirSync;
  fs.readdirSync = (...args) => original(...args).map(file => file.replaceAll('/', '\\'));
  syncBuiltinESMExports();
  t.after(() => {
    fs.readdirSync = original;
    syncBuiltinESMExports();
  });
  assert.deepEqual(auditWaSqliteBundle(root), ['dist/chunks/dynamic.js 引用了 wa-sqlite，使用方没有装这个包']);
});

test('产物里不许有 wa-sqlite 的包名引用：静态、动态、只取类型的都算；注释、字符串和适配器自己的名字不算', () => {
  fixture('rx-adapter-wa-sqlite');
  const write = (file, text) => {
    mkdirSync(dirname(join(root, 'dist', file)), { recursive: true });
    writeFileSync(join(root, 'dist', file), text);
  };
  write(
    'ok.js',
    "// import 'wa-sqlite'\nexport const name = 'wa-sqlite';\nexport * from '@aiao/rx-adapter-wa-sqlite';\n"
  );
  assert.deepEqual(auditWaSqliteBundle(root), []);

  write('static.js', "import { Factory } from 'wa-sqlite';\n");
  write('chunks/dynamic.js', "export const load = () => import('wa-sqlite/dist/wa-sqlite.mjs');\n");
  write('glue.mjs', "export { default } from 'wa-sqlite/dist/wa-sqlite.mjs';\n");
  write('types.d.ts', "export type A = import('wa-sqlite').Factory;\n");
  assert.deepEqual(auditWaSqliteBundle(root).sort(), [
    'dist/chunks/dynamic.js 引用了 wa-sqlite/dist/wa-sqlite.mjs，使用方没有装这个包',
    'dist/glue.mjs 引用了 wa-sqlite/dist/wa-sqlite.mjs，使用方没有装这个包',
    'dist/static.js 引用了 wa-sqlite，使用方没有装这个包',
    'dist/types.d.ts 引用了 wa-sqlite，使用方没有装这个包'
  ]);
});

test('wasm 只能是文件，不能内联进产物；/testing 入口例外', () => {
  fixture('rx-adapter-wa-sqlite');
  const inlined = 'export default "data:application/wasm;base64,AGFzbQ";\n';
  writeFileSync(join(root, 'dist/testing.js'), inlined);
  assert.deepEqual(auditWaSqliteBundle(root), []);
  for (const file of ['wa-sqlite-async.js', 'wa-sqlite-async.mjs']) writeFileSync(join(root, 'dist', file), inlined);
  assert.deepEqual(auditWaSqliteBundle(root).sort(), [
    'dist/wa-sqlite-async.js 里内联了 wasm',
    'dist/wa-sqlite-async.mjs 里内联了 wasm'
  ]);
});

test('两份许可证缺一不可，上游的那份包根与 dist/wa-sqlite/ 都要有', () => {
  for (const [directory, options] of [
    ['rx-adapter-wa-sqlite', undefined],
    ['rx-adapter-miniprogram', { files: ['LICENSE'] }]
  ]) {
    fixture(directory, options);
    writeFileSync(join(root, 'LICENSE'), 'Copyright (c) 2025 Aiao Team\n');
    assert.deepEqual(auditWaSqliteBundle(root), ['包根的 LICENSE 缺少 wa-sqlite 的许可证全文']);

    fixture(directory, options);
    cpSync(join(WA_SQLITE_ROOT, 'LICENSE'), join(root, 'LICENSE'));
    assert.deepEqual(auditWaSqliteBundle(root), ['包根的 LICENSE 缺少本仓库自己的许可证']);

    fixture(directory, options);
    rmSync(join(root, 'dist/wa-sqlite/LICENSE'));
    assert.deepEqual(auditWaSqliteBundle(root), ['缺少 dist/wa-sqlite/LICENSE']);
    rmSync(join(root, 'dist'), { recursive: true });
  }
});
