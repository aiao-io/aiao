import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** 产品三端应用的目录（本文件 → collaboration → packages → 产品根）。 */
const appsRoot = fileURLToPath(new URL('../../../apps/', import.meta.url));

/** 绑定文件相对应用目录的路径。 */
const bindingPath = 'src/app/shell/sync-workbench.ts';

/** 三端的外壳根组件：它们不能静态导入绑定（绑定静态导入内核，会把协作代码带进首屏）。 */
const shellRoots = {
  react: 'src/app/app.tsx',
  angular: 'src/app/app.ts',
  vue: 'src/app/app-layout.vue'
} as const;

type Framework = keyof typeof shellRoots;

/** 三端同名、零入参的绑定。 */
const bindings = ['useSyncWorkbench', 'useSpaceAccess'] as const;

/** 一端要扫描的源码。 */
interface AppSources {
  readonly framework: string;
  /** 绑定文件的内容；文件不存在为 `null` */
  readonly binding: string | null;
  /** 外壳根组件相对应用目录的路径 */
  readonly rootPath: string;
  /** 外壳根组件的内容 */
  readonly root: string;
}

/**
 * 静态导入与再导出语句的模块说明符：`import x from '…'`、`import '…'`、`export … from '…'`，可跨行。
 * `import type` 不进产物，不算；动态 `import('…')` 是懒加载，也不算。
 */
const staticImport =
  /^[ \t]*(?:import(?!\s+type[\s{])(?:\s+[^;'"`]*?\sfrom)?|export\s+[^;'"`]*?\sfrom)\s*['"]([^'"]+)['"]/gm;

/** 指向绑定文件的相对说明符（可带扩展名）。 */
const bindingModule = /^\.{1,2}\/(?:[^'"]*\/)?sync-workbench(?:\.[cm]?[jt]sx?)?$/;

/** 文本中某个下标所在的行号（从 1 起）。 */
function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

/** 绑定文件的问题：缺文件、缺导出、带入参。 */
function bindingFileProblems({ framework, binding }: AppSources): string[] {
  const where = `${framework}/${bindingPath}`;
  if (binding === null) return [`${where}: 缺少绑定文件`];
  return bindings.flatMap(name => {
    if (new RegExp(`export function ${name}\\(\\)`).test(binding)) return [];
    const declared = new RegExp(`export (?:async )?function ${name}\\b`).exec(binding);
    if (declared)
      return [`${where}:${lineOf(binding, declared.index)}: ${name} 必须零入参，签名写成 export function ${name}()`];
    return [`${where}: 缺少导出 ${name}（写成 export function ${name}()）`];
  });
}

/** 外壳根组件静态导入绑定的位置。 */
function rootImportProblems({ framework, rootPath, root }: AppSources): string[] {
  return [...root.matchAll(staticImport)]
    .filter(match => bindingModule.test(match[1] ?? ''))
    .map(
      match =>
        `${framework}/${rootPath}:${lineOf(root, match.index)}: 外壳根组件静态导入了绑定 ${match[1]}，绑定只能由懒加载的页面与示例引用`
    );
}

/**
 * 三端同名绑定的门禁（ADMIN-US-227 AC#5）。
 *
 * @param apps - 各端的源码
 * @returns 问题列表，每条以「端/文件[:行]」开头指出位置；为空表示通过
 */
function bindingProblems(apps: readonly AppSources[]): string[] {
  return apps.flatMap(app => [...bindingFileProblems(app), ...rootImportProblems(app)]);
}

/** 读取一端的绑定文件与外壳根组件。 */
function readApp(framework: Framework): AppSources {
  const dir = `${appsRoot}${framework}/`;
  const file = `${dir}${bindingPath}`;
  return {
    framework,
    binding: existsSync(file) ? readFileSync(file, 'utf8') : null,
    rootPath: shellRoots[framework],
    root: readFileSync(`${dir}${shellRoots[framework]}`, 'utf8')
  };
}

/** 合规的绑定文件与外壳根组件（负例在它们之上改一处）。 */
const goodBinding = [
  "import { defaultSyncWorkbench } from '@rxdb-admin-template/collaboration';",
  'export function useSyncWorkbench(): State {',
  '  return defaultSyncWorkbench().state;',
  '}',
  'export function useSpaceAccess(): Access {',
  '  return defaultSyncWorkbench().access;',
  '}'
].join('\n');
const goodRoot = [
  "import { authSession } from '@rxdb-admin-template/collaboration/auth';",
  "import type { SyncWorkbenchState } from './shell/sync-workbench';",
  "const examples = () => import('./shell/sync-workbench');",
  "export const testid = 'sync-workbench';"
].join('\n');
const app = (framework: string, overrides: Partial<AppSources> = {}): AppSources => ({
  framework,
  binding: goodBinding,
  rootPath: 'src/app/app.ts',
  root: goodRoot,
  ...overrides
});

describe('三端同名绑定的门禁（ADMIN-US-227 AC#5）', () => {
  it('三端 shell/ 都有 sync-workbench.ts，导出零入参的 useSyncWorkbench 与 useSpaceAccess，外壳根组件不静态导入它', () => {
    const frameworks = Object.keys(shellRoots) as Framework[];
    expect(bindingProblems(frameworks.map(readApp))).toEqual([]);
  });

  it('合规的夹具通过：类型导入与动态导入不算，与绑定同名的普通字符串不算', () => {
    expect(bindingProblems([app('react'), app('angular'), app('vue')])).toEqual([]);
  });

  it('缺一端的绑定文件时失败并指出是哪一端', () => {
    expect(bindingProblems([app('react'), app('angular'), app('vue', { binding: null })])).toEqual([
      'vue/src/app/shell/sync-workbench.ts: 缺少绑定文件'
    ]);
  });

  it('缺一个导出时失败并指出端与名字；换成箭头函数常量也算缺导出', () => {
    const missing = goodBinding.replace('export function useSpaceAccess()', 'function useSpaceAccess()');
    const arrow = goodBinding.replace('export function useSyncWorkbench()', 'export const useSyncWorkbench = ()');
    expect(bindingProblems([app('react', { binding: missing }), app('angular', { binding: arrow })])).toEqual([
      'react/src/app/shell/sync-workbench.ts: 缺少导出 useSpaceAccess（写成 export function useSpaceAccess()）',
      'angular/src/app/shell/sync-workbench.ts: 缺少导出 useSyncWorkbench（写成 export function useSyncWorkbench()）'
    ]);
  });

  it('绑定多一个入参时失败并指出端、文件与行', () => {
    const withParam = goodBinding.replace(
      'export function useSpaceAccess()',
      'export function useSpaceAccess(base = "/api")'
    );
    expect(bindingProblems([app('angular', { binding: withParam })])).toEqual([
      'angular/src/app/shell/sync-workbench.ts:5: useSpaceAccess 必须零入参，签名写成 export function useSpaceAccess()'
    ]);
  });

  it('外壳根组件静态导入绑定时失败并指出端、文件与行：具名导入、跨行导入、副作用导入与再导出都算', () => {
    const root = [
      goodRoot,
      "import { useSyncWorkbench } from './shell/sync-workbench';",
      'import {',
      '  useSpaceAccess',
      "} from './shell/sync-workbench.ts';",
      "import './shell/sync-workbench';",
      "export { useSyncWorkbench } from './shell/sync-workbench';"
    ].join('\n');
    expect(bindingProblems([app('vue', { rootPath: 'src/app/app-layout.vue', root })])).toEqual([
      'vue/src/app/app-layout.vue:5: 外壳根组件静态导入了绑定 ./shell/sync-workbench，绑定只能由懒加载的页面与示例引用',
      'vue/src/app/app-layout.vue:6: 外壳根组件静态导入了绑定 ./shell/sync-workbench.ts，绑定只能由懒加载的页面与示例引用',
      'vue/src/app/app-layout.vue:9: 外壳根组件静态导入了绑定 ./shell/sync-workbench，绑定只能由懒加载的页面与示例引用',
      'vue/src/app/app-layout.vue:10: 外壳根组件静态导入了绑定 ./shell/sync-workbench，绑定只能由懒加载的页面与示例引用'
    ]);
  });
});
