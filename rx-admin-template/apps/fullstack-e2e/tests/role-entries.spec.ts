import { rolePresets, spaceAccessMismatches, spaceFeatures } from '@aiao/rx-collaboration/auth';
import {
  appRenderedEntries,
  missingBypass,
  permissionArrays,
  permissionScan,
  sourcesIn
} from '@aiao/rx-collaboration/testing/source';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** 产品根（本文件 → tests → fullstack-e2e → apps → 产品根）。 */
const productRoot = fileURLToPath(new URL('../../../', import.meta.url));
const frameworks = ['react', 'angular', 'vue'] as const;
const bypassSpec = `${productRoot}apps/fullstack-e2e/e2e/shell/role-bypass.spec.ts`;

describe('入口与权限的源码扫描（ADMIN-US-242 AC#7）', () => {
  const sources = [
    ...frameworks.flatMap(app => sourcesIn(`${productRoot}apps/${app}/src/app/`, `${app}/`)),
    ...sourcesIn(`${productRoot}packages/orders/src/`, 'orders/')
  ];

  it('三端应用与订单包里没有入口读成员列表判定权限，也没有入口绕过功能权限表', () => {
    for (const prefix of [...frameworks, 'orders'])
      expect(
        sources.some(source => source.path.startsWith(`${prefix}/`)),
        prefix
      ).toBe(true);
    expect(permissionScan(sources)).toEqual([]);
  });

  it.each(frameworks)('%s 的外壳渲染了功能权限表里交给应用的入口', app => {
    const text = sources.filter(source => source.path.startsWith(`${app}/`)).map(source => source.text);
    expect(appRenderedEntries.filter(entry => !text.some(source => source.includes(entry)))).toEqual([]);
  });

  it('功能权限表里隐藏或停用的每一行的每条命令都有绕过界面的负例（e2e/shell/role-bypass.spec.ts 的探针表）', () => {
    expect(existsSync(bypassSpec)).toBe(true);
    const spec = readFileSync(bypassSpec, 'utf8');
    expect(missingBypass(spaceFeatures, spec)).toEqual([]);
    expect(missingBypass(spaceFeatures, spec.replace(/^\s*'merge › merge':.*$/m, ''))).toEqual(['merge › merge']);
  });

  it('三端 app.config.json 的 spaceAccess 逐项相同（默认模板都不声明，AC#6）', () => {
    const declared = Object.fromEntries(
      frameworks.map(app => [
        app,
        (JSON.parse(readFileSync(`${productRoot}apps/${app}/app.config.json`, 'utf8')) as { spaceAccess?: unknown })
          .spaceAccess
      ])
    );
    expect(spaceAccessMismatches(declared)).toEqual([]);
  });
});

describe('开发种子与角色夹具的权限组合与角色常量逐项相同（AC#8）', () => {
  it('scripts/dev/accounts.mjs 的五个角色预设（E2E 角色夹具从它取）与 roles.ts 完全一致，种子账号的权限取自它', async () => {
    const seeds = (await import(new URL('../../../scripts/dev/accounts.mjs', import.meta.url).href)) as {
      rolePresets: Record<string, readonly string[]>;
      developmentAccounts: { key: string; permissions: readonly string[] }[];
    };
    expect(seeds.rolePresets).toEqual(rolePresets);
    for (const account of seeds.developmentAccounts)
      expect(account.permissions, account.key).toEqual(
        rolePresets[account.key === 'owner' ? 'admin' : (account.key as keyof typeof rolePresets)]
      );
  });
});

/** 扫描范围（相对产品根）：全栈用例、开发脚本、三端应用、订单包与商城服务。 */
const roots = [
  'apps/fullstack-e2e/e2e',
  'scripts/dev',
  ...frameworks.map(app => `apps/${app}/src`),
  'packages/orders/src',
  'packages/shop-server/src'
];
/** 应用自己的功能权限表：`requires` 写的是每项功能所需的权限，不是角色的权限组合；协作包的那张表在它自己的源码里，同样不扫。 */
const featureTables = ['packages/orders/src/order-features.ts'];
/** 测试数据（`*.spec.*`、`*.testing.ts`）不在扫描之内。 */
const ignored = /(^|\/)(node_modules|dist|out-tsc|test-results|coverage)\//;
const tests = /\.(spec|test|testing)\.[cm]?[jt]sx?$|\.d\.ts$/;
describe('源码扫描：不得另写由权限名组成的数组字面量（ADMIN-US-241 AC#8）', () => {
  const scanned = roots.flatMap(root => {
    const base = `${productRoot}${root}`;
    if (!statSync(base, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(base, { recursive: true, encoding: 'utf8' })
      .map(path => `${root}/${path.replaceAll('\\', '/')}`)
      .filter(path => /\.(ts|tsx|mjs|js)$/.test(path) && !tests.test(path) && !ignored.test(path))
      .map(path => ({ path, lines: permissionArrays(path, readFileSync(`${productRoot}${path}`, 'utf8')) }));
  });

  it('范围内没有另写的权限组合；每个目录都扫得到文件', () => {
    for (const root of roots)
      expect(
        scanned.some(file => file.path.startsWith(`${root}/`)),
        root
      ).toBe(true);
    expect(scanned.filter(file => featureTables.includes(file.path)).map(file => file.path)).toEqual(featureTables);
    const offenders = scanned
      .filter(file => file.lines.length > 0 && !featureTables.includes(file.path))
      .map(file => `${file.path}:${file.lines.join(',')}`);
    expect(offenders, '这些位置另写了一份权限组合，改为引用协作包的角色常量').toEqual([]);
  });
});
