import { describe, expect, it } from 'vitest';
import {
  checkedRoles,
  compareInstallSet,
  installRoles,
  type InstallSnapshot,
  type RegistrationEntry,
  type RoleEntry
} from './install-check.js';

/**
 * 安装集核对里不碰库的那一半（ADMIN-US-281 AC#2）：平台登记表里的同步登记与基线比对，没被安装集登记的实体在平台日志表与
 * 变更历史表里留下的行报成种子数据（`seed ` 开头的偏差）。读库的那一半与真实的测试夹具、demo 的 SQL 见 `install.integration.spec.ts`。
 */
const origin = '(not in the install set: test fixtures, demo SQL or made by hand)';
const snapshot = (registrations: Record<string, RegistrationEntry>): InstallSnapshot => ({
  functions: {},
  relations: {},
  triggers: {},
  policies: {},
  overrides: {},
  registrations,
  roles: {}
});
const product = {
  'public.CartItem': { table: 'public.storefront_cart_items', bucketColumn: 'rx_bucket' },
  'public.PublishedCatalogItem': { table: 'public.published_catalog_items', bucketColumn: 'rx_bucket' }
};

describe('安装集核对：同步登记与种子数据（AC#2）', () => {
  it('登记与基线一致、没有种子行：没有偏差', () => {
    expect(compareInstallSet(snapshot(product), snapshot({ ...product }), [])).toEqual([]);
  });

  it('多出来的同步登记（测试夹具与 demo 登记的实体）逐个报成种子数据，带命名空间与表', () => {
    const actual = snapshot({
      ...product,
      'shop.User': { table: 'shop.user', bucketColumn: null },
      'public.CatalogItem': { table: 'public.catalog_items', bucketColumn: 'rx_bucket' }
    });
    expect(compareInstallSet(snapshot(product), actual, [])).toEqual([
      `seed sync registration shop.User on table shop.user ${origin}`,
      `seed sync registration public.CatalogItem on table public.catalog_items ${origin}`
    ]);
  });

  it('登记的分区范围不一致时同时指出实际与预期范围', () => {
    const registration = product['public.CartItem'];
    const scoped = (bucketScope: string) => snapshot({ 'public.CartItem': { ...registration, bucketScope } });
    expect(compareInstallSet(scoped('user'), scoped('public'), [])).toEqual([
      expect.stringContaining(
        'scope public instead of table public.storefront_cart_items, bucket column rx_bucket, scope user'
      )
    ]);
  });

  it('安装集的登记缺了或改了表与分区列：逐个指出', () => {
    const actual = snapshot({ 'public.CartItem': { table: 'public.storefront_cart_items', bucketColumn: null } });
    expect(compareInstallSet(snapshot(product), actual, [])).toEqual([
      'sync registration public.CartItem differs from the baseline (table public.storefront_cart_items, bucket column none instead of table public.storefront_cart_items, bucket column rx_bucket)',
      'missing sync registration public.PublishedCatalogItem on table public.published_catalog_items'
    ]);
  });

  it('没被安装集登记的实体在日志表与变更历史表里的行：逐表、逐实体报出行数，登记删掉之后照样报', () => {
    const seeds = [
      { table: 'rx_change', entity: 'public.CatalogItem', rows: 13 },
      { table: 'rx_change_history', entity: 'public.CatalogItem', rows: 13 }
    ];
    expect(compareInstallSet(snapshot(product), snapshot(product), seeds)).toEqual([
      'seed rows in rx_change for public.CatalogItem: 13 (entity not registered by the install set: test fixtures, demo SQL or made by hand)',
      'seed rows in rx_change_history for public.CatalogItem: 13 (entity not registered by the install set: test fixtures, demo SQL or made by hand)'
    ]);
  });
});

/** 安装集建的两个角色（ADMIN-US-290 AC#1）：协作专用角色经成员资格继承平台命令入口的角色。 */
const roles: { admin_collaboration: RoleEntry; rx_team_commands: RoleEntry } = {
  admin_collaboration: { inherit: false, bypassRls: false, superuser: false, memberOf: ['rx_team_commands (inherit)'] },
  rx_team_commands: { inherit: true, bypassRls: false, superuser: false, memberOf: [] }
};
const withRoles = (entries: Record<string, RoleEntry>): InstallSnapshot => ({ ...snapshot({}), roles: entries });

describe('安装集核对：团队 SQL 的模式与角色（ADMIN-US-290 AC#1）', () => {
  it('核对的角色含平台命令入口的角色；角色一节只看安装集自己建的两个角色', () => {
    expect(checkedRoles).toEqual(['anon', 'authenticated', 'admin_collaboration', 'rx_team_commands']);
    expect(installRoles).toEqual(['admin_collaboration', 'rx_team_commands']);
  });

  it('角色与成员资格与基线一致：没有偏差', () => {
    expect(compareInstallSet(withRoles(roles), withRoles(structuredClone(roles)), [])).toEqual([]);
  });

  it('缺了平台命令入口的角色、专用角色的成员资格丢了或不再继承、多出成员资格、属性变了：逐条指出', () => {
    const collaborationOnly = { admin_collaboration: structuredClone(roles.admin_collaboration) };
    expect(compareInstallSet(withRoles(roles), withRoles(collaborationOnly), [])).toEqual([
      'missing role rx_team_commands'
    ]);
    const noInherit = structuredClone(roles);
    noInherit.admin_collaboration.memberOf = ['rx_team_commands'];
    expect(compareInstallSet(withRoles(roles), withRoles(noInherit), [])).toEqual([
      'role admin_collaboration gained membership rx_team_commands',
      'role admin_collaboration lost membership rx_team_commands (inherit)'
    ]);
    const widened = structuredClone(roles);
    widened.admin_collaboration.memberOf.push('service_role (inherit)');
    widened.admin_collaboration.bypassRls = true;
    expect(compareInstallSet(withRoles(roles), withRoles(widened), [])).toEqual([
      'role admin_collaboration gained membership service_role (inherit)',
      'role admin_collaboration is now bypassrls'
    ]);
  });

  it('rx_team 模式里的表与函数带模式名比对：缺了或多了都指出', () => {
    const relation = { kind: 'r', rls: true, privileges: { rx_team_commands: ['SELECT', 'INSERT'] } };
    const baseline: InstallSnapshot = {
      ...snapshot({}),
      relations: { 'rx_team.members': relation, rx_team_refs: { kind: 'v', rls: false, privileges: {} } },
      functions: {
        'rx_team.ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text)': {
          executableBy: [],
          securityDefiner: false
        }
      }
    };
    const actual: InstallSnapshot = {
      ...baseline,
      relations: { rx_team_refs: baseline.relations['rx_team_refs'], 'rx_team.extra': relation },
      functions: {}
    };
    expect(compareInstallSet(baseline, actual, [])).toEqual([
      'missing function rx_team.ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text)',
      'missing table or view rx_team.members',
      'extra table or view rx_team.extra (not in the install set: test fixtures, demo SQL or made by hand)'
    ]);
  });
});
