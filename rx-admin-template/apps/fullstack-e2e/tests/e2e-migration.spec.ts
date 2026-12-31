import { disabledCase } from '@aiao/rx-collaboration/testing/source';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { caseMigrations, testIdMigrations } from '../e2e/migration-map.js';

/**
 * 迁移清单校验（ADMIN-US-228 AC#3、AC#7）：用例清单覆盖旧文件里的每一条用例，标为保留的都在；仓库里没有跳过或待修的用例；
 * 标为下线的标识在三端源码与用例里都找不到，保留、改名与接替用的标识都还在。
 */

/** 全栈用例项目的根目录（本文件 → tests → fullstack-e2e）。 */
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
/** 产品根（fullstack-e2e → apps → 产品根）。 */
const productRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** 应用里装好的一个包的目录；四个包的 Tailwind 入口都在包根。 */
const installed = (app: string, name: string) =>
  dirname(createRequire(join(productRoot, 'apps', app, 'package.json')).resolve(`${name}/tailwind.css`));
const angularList = installed('angular', '@aiao/rx-model-angular');
/**
 * 三端界面的代码：协作包与订单包的原生 DOM、三端应用、三端的实体列表组件（实体页上方的标识由它渲染）。协作包只交付编译产物；列表组件的
 * React 与 Vue 包带着源码，Angular 包发布出来只有 `fesm2022`，在本仓库里装的是它的源码目录。
 */
const sourceRoots = [
  join(installed('react', '@aiao/rx-collaboration'), 'dist'),
  join(productRoot, 'packages/orders/src'),
  ...['react', 'angular', 'vue'].map(app => join(productRoot, 'apps', app, 'src')),
  join(installed('react', '@aiao/rx-model-react'), 'src'),
  join(angularList, existsSync(join(angularList, 'fesm2022')) ? 'fesm2022' : 'src'),
  join(installed('vue', '@aiao/rx-model-vue'), 'src')
];

/** 列出目录下的文件（跳过测试、测试支撑、构建产物与打包的暂存目录）。 */
function files(root: string, keep: (path: string) => boolean): string[] {
  const found: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) {
      if (!['node_modules', '__tests__', 'dist', 'package', 'tarball'].includes(name)) found.push(...files(path, keep));
    } else if (keep(path)) found.push(path);
  }
  return found;
}

const isSource = (path: string) =>
  /\.(ts|tsx|vue|html|m?js)$/.test(path) && !/\.(spec|test|testing)\.(tsx?|js)$/.test(path) && !/\.d\.ts$/.test(path);
const sources = sourceRoots.flatMap(root => files(root, isSource)).map(path => readFileSync(path, 'utf8'));
const e2eDir = join(projectRoot, 'e2e');
const e2eFiles = files(e2eDir, path => path.endsWith('.ts') && !path.endsWith('migration-map.ts'));
const e2eTexts = e2eFiles.map(path => ({ path: relative(projectRoot, path), text: readFileSync(path, 'utf8') }));

/** 一个文件里的用例标题（`test('…'` 的第一个参数，单引号字符串）。 */
function titlesOf(text: string): string[] {
  return [...text.matchAll(/\btest\(\s*'((?:[^'\\]|\\.)*)'/g)].map(match => match[1].replace(/\\'/g, "'"));
}

/**
 * 标识在源码里的写法：testid 原样出现；`data-*` 属性写成连字符，或经 `dataset` 写成驼峰。
 * 只认这几种上下文，不把同名的代码标识（如 `remoteHead` 字段）当成标识。Angular 的编译产物把模板写成字符串，里面的引号前面有反斜杠。
 */
function mentions(text: string, id: string): boolean {
  if (!id.startsWith('data-')) return new RegExp(`['"\`]${id}\\\\?['"\`]`).test(text);
  const camel = id.slice(5).replace(/-(\w)/g, (_match, letter: string) => letter.toUpperCase());
  return text.includes(id) || new RegExp(`dataset(\\['${camel}'\\]|\\.${camel}\\b)`).test(text);
}

describe('用例迁移清单（ADMIN-US-228 AC#3）', () => {
  it('旧文件里的每一条用例都在清单里，标为保留的用迁移后的标题出现在原文件里', () => {
    const legacyFiles = [...new Set(Object.values(caseMigrations).map(item => item.file))];
    for (const file of legacyFiles) {
      const kept = Object.values(caseMigrations)
        .filter(item => item.fate === 'keep' && item.file === file)
        .map(item => (item.fate === 'keep' ? item.title : ''))
        .sort();
      // 整个文件随下线删去（如 D-28 的 date-import.spec.ts）：清单里它的用例都不能是保留
      const path = join(projectRoot, file);
      const titles = existsSync(path) ? titlesOf(readFileSync(path, 'utf8')).sort() : [];
      expect(titles, file).toEqual(kept);
    }
  });

  it('接替与下线的写明由哪条故事负责；保留的迁移后标题不重名', () => {
    const kept = Object.values(caseMigrations).flatMap(item => (item.fate === 'keep' ? [item.title] : []));
    expect(new Set(kept).size).toBe(kept.length);
    for (const item of Object.values(caseMigrations)) {
      expect(item.by).toMatch(/^ADMIN-US-\d+$/);
      if (item.fate === 'replaced') expect(item.replacedBy).toMatch(/^ADMIN-US-\d+ AC#\d+/);
    }
  });

  it('仓库里没有被跳过、待修或只跑一条的用例声明', () => {
    const offenders = e2eTexts.filter(({ text }) => disabledCase.test(text));
    expect(offenders.map(item => item.path)).toEqual([]);
  });
});

describe('testid 迁移清单（ADMIN-US-228 AC#7）', () => {
  const entries = Object.entries(testIdMigrations);

  it('下线、改名与被接替的旧标识在三端源码与全部用例里都找不到', () => {
    const gone = entries.filter(([, item]) => item.fate !== 'keep').map(([id]) => id);
    for (const id of gone) {
      expect(
        sources.some(text => mentions(text, id)),
        `${id} 仍在源码里`
      ).toBe(false);
      expect(
        e2eTexts.filter(({ text }) => mentions(text, id)).map(item => item.path),
        `${id} 仍被用例引用`
      ).toEqual([]);
    }
  });

  it('保留的标识、改名后的标识与接替用的新锚点都在三端源码里', () => {
    const present = entries.flatMap(([id, item]) => {
      if (item.fate === 'keep') return [id];
      if (item.fate === 'renamed') return [item.to];
      if (item.fate === 'replaced') return [...item.to];
      return [];
    });
    for (const id of present)
      expect(
        sources.some(text => mentions(text, id)),
        `${id} 不在源码里`
      ).toBe(true);
  });
});
