import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 三端订单库工厂的对称（ADMIN-US-284 AC#16 补充：「另运行三端订单库工厂的同一组单测……工厂的约定与另两端不一致，即失败」）。
 * 三端的工厂 `rx/order-database.ts` 与它的单测 `rx/order-database.spec.ts` 逐字相同，只允许 Angular 的构建方式带来的那一处
 * 差异：wasm 由构建拷到站点根的 sqlite-wasm/，工厂显式指向它（同 `team-database.ts`）。任一端缺少工厂或单测、或改了约定而另两端
 * 没跟上，即失败，并指出是哪一端、哪个文件、从第几行起不同。
 */

/** 产品三端应用的目录（本文件 → collaboration → packages → 产品根）。 */
const appsRoot = fileURLToPath(new URL('../../../rx-admin-template/apps/', import.meta.url));

const frameworks = ['react', 'angular', 'vue'] as const;
type Framework = (typeof frameworks)[number];

/** 工厂与单测相对应用目录的路径。 */
const files = { factory: 'src/app/rx/order-database.ts', spec: 'src/app/rx/order-database.spec.ts' } as const;
type Kind = keyof typeof files;

/** 一端的工厂与单测；文件不存在为 `null`。 */
type Sources = Readonly<Record<Kind, string | null>>;

/** Angular 唯一允许的差异：sqlite-wasm 选项里显式给出 wasm 的地址（连同说明它的那行注释）。 */
const angularWasmUrl =
  /,\n[ \t]*\/\/ Angular 构建方式的必要差异[^\n]*\n[ \t]*wasmUrl: new URL\('sqlite-wasm\/wa-sqlite-async\.wasm', document\.baseURI\)\.href/;

/** 去掉允许的差异之后的内容。 */
const normalized = (framework: Framework, kind: Kind, text: string): string =>
  framework === 'angular' && kind === 'factory' ? text.replace(angularWasmUrl, '') : text;

/** 两段文本从第几行起不同（从 1 起）。 */
function firstDifferentLine(expected: string, actual: string): number {
  const left = expected.split('\n');
  const right = actual.split('\n');
  const index = right.findIndex((line, at) => line !== left[at]);
  return index === -1 ? right.length + 1 : index + 1;
}

/**
 * 三端订单库工厂与单测的对称问题。
 *
 * @param apps - 各端的工厂与单测
 * @returns 问题列表，每条以「端/文件」开头；为空表示通过
 */
function parityProblems(apps: Readonly<Record<Framework, Sources>>): string[] {
  const problems: string[] = [];
  for (const framework of frameworks)
    for (const kind of ['factory', 'spec'] as const)
      if (apps[framework][kind] === null) problems.push(`${framework}/${files[kind]}: 缺少文件`);
  for (const kind of ['factory', 'spec'] as const) {
    const reference = apps.react[kind];
    if (reference === null) continue;
    for (const framework of ['angular', 'vue'] as const) {
      const text = apps[framework][kind];
      if (text === null || normalized(framework, kind, text) === reference) continue;
      const line = firstDifferentLine(reference, normalized(framework, kind, text));
      problems.push(`${framework}/${files[kind]}: 从第 ${line} 行起与 react 不同`);
    }
  }
  return problems;
}

/** 读一端的工厂与单测。 */
function readApp(framework: Framework): Sources {
  const read = (path: string) => {
    const file = `${appsRoot}${framework}/${path}`;
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  };
  return { factory: read(files.factory), spec: read(files.spec) };
}

const readAll = (): Record<Framework, Sources> => ({
  react: readApp('react'),
  angular: readApp('angular'),
  vue: readApp('vue')
});

describe('三端订单库工厂的对称（ADMIN-US-284 AC#16）', () => {
  it('三端的订单库工厂与它的单测逐字相同，Angular 只多出 wasm 的地址', () => {
    expect(parityProblems(readAll())).toEqual([]);
  });

  it('Angular 的工厂确实带着那一处差异（去掉之后与 react 相同）', () => {
    const { angular, react } = readAll();
    expect(angular.factory).not.toBe(react.factory);
    expect(angular.factory!.replace(angularWasmUrl, '')).toBe(react.factory);
  });

  it('负例：一端改了约定（本地适配器换了），失败并指出是哪一端、哪个文件、从第几行起不同', () => {
    const apps = readAll();
    const changed = apps.vue.factory!.replace("'sqlite-wasm'));", "'pglite'));");
    const line = changed.split('\n').findIndex(text => text.includes("'pglite'")) + 1;
    expect(parityProblems({ ...apps, vue: { ...apps.vue, factory: changed } })).toEqual([
      `vue/src/app/rx/order-database.ts: 从第 ${line} 行起与 react 不同`
    ]);
  });

  it('负例：一端的单测少了一条断言，或缺了工厂的单测，都失败', () => {
    const apps = readAll();
    const fewer = apps.angular.spec!.replace("    expect(database.getPlugins('sync')).toHaveLength(1);\n", '');
    expect(parityProblems({ ...apps, angular: { ...apps.angular, spec: fewer } })).toEqual([
      expect.stringMatching(/^angular\/src\/app\/rx\/order-database\.spec\.ts: 从第 \d+ 行起与 react 不同$/)
    ]);
    expect(parityProblems({ ...apps, react: { ...apps.react, spec: null } })).toEqual([
      'react/src/app/rx/order-database.spec.ts: 缺少文件'
    ]);
  });

  it('负例：Angular 以外的一端也带上 wasm 的地址，不算允许的差异', () => {
    const apps = readAll();
    expect(parityProblems({ ...apps, vue: { ...apps.vue, factory: apps.angular.factory } })).toEqual([
      expect.stringMatching(/^vue\/src\/app\/rx\/order-database\.ts: 从第 \d+ 行起与 react 不同$/)
    ]);
  });
});
