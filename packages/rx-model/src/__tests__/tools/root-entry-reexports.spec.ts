import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, parseAst } from 'vite';
import { describe, expect, it, onTestFinished } from 'vitest';
import { rootEntryReexports, splitRootEntry } from '../../../tools/root-entry-reexports.mjs';

const split = (code: string, modules: Record<string, string[]> = {}, barrels: string[] = []) =>
  splitRootEntry({
    program: parseAst(code),
    file: 'index.js',
    exportsOf: source => modules[source],
    isBarrel: source => barrels.includes(source)
  });

describe('根入口产物的转出', () => {
  it('模块的导出全部公开时直接 export *', () => {
    const { entry, files } = split("import { a as x, b as y } from './m.js';\nexport { y as b, x as a };\n", {
      './m.js': ['b', 'a']
    });
    expect(entry).toBe("export * from './m.js';\n");
    expect(files.size).toBe(0);
  });

  it('只公开一部分时经转出文件，不多公开名字', () => {
    const { entry, files } = split("import { a } from './dir/m.js';\nexport { a };\n", {
      './dir/m.js': ['a', 'secret']
    });
    expect(entry).toBe("export * from './dir/m.index-exports.js';\n");
    expect([...files]).toEqual([['./dir/m.index-exports.js', "export { a } from './m.js';\n"]]);
  });

  it('默认导出改名后公开（Vue 组件）经转出文件', () => {
    const { entry, files } = split("import t from './Table.vue.js';\nexport { t as Table };\n", {
      './Table.vue.js': ['default']
    });
    expect(entry).toBe("export * from './Table.vue.index-exports.js';\n");
    expect([...files.values()]).toEqual(["export { default as Table } from './Table.vue.js';\n"]);
  });

  it('包外模块的具名转出放在入口旁边，export * 原样保留', () => {
    const { entry, files } = split("import { cn } from '@scope/core';\nexport * from '@scope/core';\nexport { cn };\n");
    expect(entry).toBe("export * from './scope-core.index-exports.js';\nexport * from '@scope/core';\n");
    expect([...files]).toEqual([['./scope-core.index-exports.js', "export { cn } from '@scope/core';\n"]]);
  });

  it('按原入口的导入顺序转出，模块的求值顺序不变', () => {
    const { entry } = split(
      "import { z } from './first.js';\nexport * from 'external';\nimport { a } from './second.js';\nexport { a, z };\n",
      { './first.js': ['z'], './second.js': ['a'] }
    );
    expect(entry).toBe("export * from './first.js';\nexport * from 'external';\nexport * from './second.js';\n");
  });

  it('对只有转出的模块，裸导入直接去掉', () => {
    const { entry } = split(
      "import { a } from './m.js';\nimport './dir/index.js';\nexport { a };\n",
      { './m.js': ['a'] },
      ['./dir/index.js']
    );
    expect(entry).toBe("export * from './m.js';\n");
  });

  it.each([
    ['自己有代码', 'const a = 1;\nexport { a };\n', /VariableDeclaration/],
    ['自己有声明', 'export const a = 1;\n', /自己的声明/],
    ['export * as', "export * as m from './m.js';\n", /export \* as/],
    ['命名空间导入', "import * as m from './m.js';\nexport { m };\n", /ImportNamespaceSpecifier/],
    ['只有副作用的导入', "import './m.js';\n", /没有转出 \.\/m\.js/]
  ])('入口%s时让构建失败', (_name, code, message) => {
    expect(() => split(code)).toThrow(message);
  });

  /** 用真实的 vite 库构建打包一组源码，返回读取产物的函数。 */
  const buildSources = async (sources: Record<string, string>, treeshake: boolean, entries = ['index.js']) => {
    const root = await mkdtemp(path.join(tmpdir(), 'root-entry-reexports-'));
    onTestFinished(() => rm(root, { force: true, recursive: true }));
    await mkdir(path.join(root, 'src'));
    for (const [name, code] of Object.entries(sources)) await writeFile(path.join(root, 'src', name), code);
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: entries.map(rootEntryReexports),
      build: {
        lib: { entry: { index: 'src/index.js', extra: 'src/extra.js' }, formats: ['es'] },
        rolldownOptions: {
          external: ['external'],
          output: { entryFileNames: '[name].js', preserveModules: true, preserveModulesRoot: path.join(root, 'src') },
          treeshake
        }
      }
    });
    return (file: string) => readFile(path.join(root, 'dist', file), 'utf8');
  };

  const SOURCES = {
    'index.js': "export { a } from './a.js';\nexport * from './barrel.js';\nexport * from 'external';\n",
    'barrel.js': "export * from './b.js';\n",
    'a.js': "import { secret } from './b.js';\nexport const a = secret;\nexport const hidden = () => a;\n",
    'b.js': "export const b = 2;\nexport const secret = 'secret';\n",
    'extra.js': "export { hidden } from './a.js';\n"
  };

  // Angular 包关掉 tree-shaking 打包，入口会留下对 barrel.js 的裸导入
  it.each([true, false])('接进真实构建后，入口只剩 export *，公开的名字不变（treeshake: %s）', async treeshake => {
    const read = await buildSources(SOURCES, treeshake);
    expect((await read('index.js')).trim().split('\n').toSorted()).toEqual([
      "export * from './a.index-exports.js';",
      "export * from './b.js';",
      "export * from 'external';"
    ]);
    expect(await read('a.index-exports.js')).toBe("export { a } from './a.js';\n");
  });

  it('两个入口各公开同一个模块的一部分时，转出文件互不覆盖', async () => {
    const read = await buildSources(SOURCES, true, ['index.js', 'extra.js']);
    expect(await read('index.js')).toContain("export * from './a.index-exports.js';");
    expect(await read('a.index-exports.js')).toBe("export { a } from './a.js';\n");
    expect(await read('extra.js')).toBe("export * from './a.extra-exports.js';\n");
    expect(await read('a.extra-exports.js')).toBe("export { hidden } from './a.js';\n");
  });

  it('入口裸导入的模块有自己的代码时让构建失败', async () => {
    const sources = {
      ...SOURCES,
      'index.js': "import './effect.js';\nexport * from './b.js';\n",
      'effect.js': 'globalThis.x = 1;\n'
    };
    await expect(buildSources(sources, true)).rejects.toThrow(/没有转出 \.\/effect\.js/);
  });
});
