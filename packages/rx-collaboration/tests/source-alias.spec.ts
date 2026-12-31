import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sourceAlias, sourceAliasPlugin } from '../scripts/source-alias.mjs';

describe('应用的单测取协作包的源码', () => {
  /** 与 vite 的 alias 相同：取第一条匹配的。 */
  const resolved = (name: string) => sourceAlias.find(({ find }) => find.test(name))?.replacement;
  const source = (file: string) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));

  it('主入口与子入口各指到自己的源码，生产入口与测试入口取同一份模块', () => {
    expect(resolved('@aiao/rx-collaboration')).toBe(source('index.ts'));
    expect(resolved('@aiao/rx-collaboration/schema')).toBe(source('schema-tools.ts'));
    expect(resolved('@aiao/rx-collaboration/testing')).toBe(source('testing.ts'));
    expect(resolved('@aiao/rx-collaboration/testing/source')).toBe(source('source-checks.testing.ts'));
    for (const { replacement } of sourceAlias) expect(existsSync(replacement), replacement).toBe(true);
  });

  it('不改写样式、package.json 与名字相近的别的包', () => {
    for (const name of ['/tailwind.css', '/package.json', '/no-such-entry', '-e2e'])
      expect(resolved(`@aiao/rx-collaboration${name}`), name).toBeUndefined();
  });
});

describe('esbuild 打包时取协作包的源码', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));

  it('同一次打包里既按包名又按源码路径引用时只装一份：两边是同一个模块，产物里没有 dist 的文件', async () => {
    const { metafile, outputFiles } = await build({
      stdin: {
        contents: `import { parseSchemaManifest as entry } from '@aiao/rx-collaboration/schema';
          import { parseSchemaManifest as source } from './src/schema.js';
          export const same = entry === source;`,
        resolveDir: root,
        loader: 'ts'
      },
      absWorkingDir: root,
      bundle: true,
      format: 'esm',
      platform: 'node',
      write: false,
      metafile: true,
      plugins: [sourceAliasPlugin]
    });
    const own = Object.keys(metafile.inputs).filter(file => /^(src|dist)\//.test(file));
    expect(own).toEqual(expect.arrayContaining(['src/schema-tools.ts', 'src/schema.ts']));
    expect(own.filter(file => file.startsWith('dist/'))).toEqual([]);
    const code = Buffer.from(outputFiles[0].contents).toString('base64');
    expect(await import(`data:text/javascript;base64,${code}`)).toMatchObject({ same: true });
  });
});
