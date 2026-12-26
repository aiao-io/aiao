import { describe, expect, it } from 'vitest';
import { roleIds, rolePresets } from '../roles.js';
import {
  adminTeamTriggers,
  checkedRoles,
  clientTeamFunctions,
  clientTeamPublicObjects,
  compareInstallSet,
  compareMemberGuardFunctions,
  compareTeamClientFunctions,
  compareTeamGuardTriggers,
  compareTeamMemberRules,
  compareTeamStorage,
  gateFunctions,
  installRoles,
  keptChangeLogs,
  memberGuardDeviations,
  memberGuardFunctions,
  memberGuardFunctionsSql,
  memberGuardTriggers,
  memberGuardTriggersSql,
  openTeamCommands,
  platformTeamTriggers,
  readInstallBaseline,
  requireMemberGuards,
  retiredAdminTables,
  teamClientAccessSql,
  teamStorageForeignKeys,
  teamStorageTriggers,
  verifyInstallSet,
  type InstallBaseline,
  type InstallSnapshot,
  type MemberGuardEntry,
  type RegistrationEntry,
  type RelationEntry,
  type RoleEntry,
  type TeamStorageFacts
} from './install-check.js';
import { readMigrations } from './migrate.js';
import { platformMarkers, platformTables } from './platform-sql.js';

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
  roles: {},
  memberGuards: {}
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

/**
 * 阶段 M 起成员与邀请只经平台的 `rx_team_*` RPC 写（ADMIN-US-290 阶段 M）：六个成员与邀请命令开给登录账号，Admin 的成员规则写在平台的
 * 团队行上，审计、通知、修订号与广播由 Admin 挂在平台成员表与邀请表上的触发器写。安装集核对逐条报出：客户端能执行的团队函数不是允许的
 * 那一份、Admin 的五个触发器缺了或不生效、团队行上的成员规则不是 Admin 的版本，以及命令开着而守卫缺了的组合。
 */
describe('安装集核对：阶段 M 开放的平台成员与邀请命令（ADMIN-US-290 阶段 M）', () => {
  /** 团队 SQL 建的函数（`public` 的 `rx_team_*` 与 `rx_team` 模式里的）里，这几个角色中有人能执行的，写成「名称: 角色, …」。 */
  const teamFunctionHolders = (functions: InstallSnapshot['functions'], roles: readonly string[]) =>
    Object.entries(functions)
      .filter(([signature]) => signature.startsWith('rx_team_') || signature.startsWith('rx_team.'))
      .map(([signature, entry]) => ({
        name: signature.slice(0, signature.indexOf('(')),
        holders: entry.executableBy.filter(role => roles.includes(role))
      }))
      .filter(({ holders }) => holders.length)
      .map(({ name, holders }) => `${name}: ${holders.join(', ')}`)
      .sort();

  it('开放的是团队 SQL 03、04 里写成员表与邀请表的六个命令', () => {
    expect(openTeamCommands.map(signature => signature.slice(0, signature.indexOf('(')))).toEqual([
      'rx_team_invite',
      'rx_team_invitation_revoke',
      'rx_team_invitation_accept',
      'rx_team_invitation_decline',
      'rx_team_set_permissions',
      'rx_team_leave'
    ]);
  });

  it('登记的基线：访客与登录账号能执行的团队函数恰好是允许的十个，只给登录账号；rx_team 模式里的一个都不能', async () => {
    const baseline = await readInstallBaseline();
    for (const signature of clientTeamFunctions)
      expect(baseline.functions[signature], signature).toEqual({
        executableBy: ['authenticated'],
        securityDefiner: true
      });
    expect(teamFunctionHolders(baseline.functions, ['anon', 'authenticated'])).toEqual(
      clientTeamFunctions.map(signature => `${signature.slice(0, signature.indexOf('('))}: authenticated`).sort()
    );
    expect(compareTeamClientFunctions(baseline)).toEqual([]);
  });

  it('登记的基线：平台命令入口的角色能执行的团队函数，专用角色经继承同样能执行；下载的两个内部函数只给迁移所有者', async () => {
    const baseline = await readInstallBaseline();
    expect(teamFunctionHolders(baseline.functions, ['admin_collaboration', 'rx_team_commands'])).toEqual([
      'rx_team.commit_event: admin_collaboration, rx_team_commands',
      'rx_team.commit_writer: admin_collaboration, rx_team_commands',
      'rx_team.pull_event: admin_collaboration, rx_team_commands',
      'rx_team.pull_lock: admin_collaboration, rx_team_commands',
      'rx_team.pull_members: admin_collaboration, rx_team_commands',
      'rx_team_broadcast: admin_collaboration, rx_team_commands'
    ]);
    const internal = Object.entries(baseline.functions)
      .filter(([signature]) => /^rx_team\.(commit_records|trunk_page)\(/.test(signature))
      .map(([signature, entry]) => [signature.slice(0, signature.indexOf('(')), entry]);
    expect(Object.fromEntries(internal)).toEqual({
      'rx_team.commit_records': { executableBy: [], securityDefiner: false },
      'rx_team.trunk_page': { executableBy: [], securityDefiner: false }
    });
  });

  it('客户端能执行的团队函数与允许的那一份不同：多出来的、访客也能执行的、登录账号失去执行权的、缺了的，逐个报出（失败关闭）', () => {
    const open = { executableBy: ['authenticated'], securityDefiner: true };
    const allowed = Object.fromEntries(clientTeamFunctions.map(signature => [signature, open]));
    const drifted: InstallSnapshot = {
      ...snapshot({}),
      functions: {
        ...allowed,
        [clientTeamFunctions[0]]: { executableBy: ['anon', 'authenticated'], securityDefiner: true },
        [clientTeamFunctions[1]]: { executableBy: [], securityDefiner: true },
        'rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint)':
          open,
        'rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb)': {
          executableBy: ['admin_collaboration', 'rx_team_commands'],
          securityDefiner: true
        }
      }
    };
    delete drifted.functions[clientTeamFunctions[9]];
    expect(compareTeamClientFunctions(drifted)).toEqual([
      `client team function ${clientTeamFunctions[0]} is executable by anon`,
      `client team function ${clientTeamFunctions[1]} lost execute for authenticated`,
      `missing client team function ${clientTeamFunctions[9]}`,
      'unexpected client-executable team function rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint) (executable by authenticated; not in clientTeamFunctions)'
    ]);
  });

  /** 每个守着成员命令的触发器在基线里的定义（测试用的假值：定义写成「<键> 的定义」，摘要按键各不相同）。 */
  const pins: Record<string, MemberGuardEntry> = Object.fromEntries(
    memberGuardTriggers.map((trigger, index) => [
      trigger.key,
      { definition: `CREATE TRIGGER ${trigger.key}`, functionDigest: `${index}`.repeat(32) }
    ])
  );
  const intact = memberGuardTriggers.map(trigger => ({
    key: trigger.key,
    function: trigger.function,
    enabled: 'O',
    ...pins[trigger.key]
  }));

  it('守着成员命令的触发器（Admin 的五个与平台的邀请组合触发器）：缺了、调用的函数不对或不是 O（只在 replica 下触发、停用）都报出，写明是谁的', () => {
    expect(adminTeamTriggers.map(trigger => trigger.key)).toEqual([
      'rx_team.invitations.admin_invitations_decline_usable',
      'rx_team.invitations.admin_invitations_events',
      'rx_team.invitations.admin_invitations_order',
      'rx_team.members.admin_members_events',
      'rx_team.members.admin_members_leave_verified'
    ]);
    expect(memberGuardTriggers.map(trigger => trigger.key)).toEqual([
      'rx_team.invitations.admin_invitations_decline_usable',
      'rx_team.invitations.admin_invitations_events',
      'rx_team.invitations.admin_invitations_order',
      'rx_team.invitations.invitations_permission_sets',
      'rx_team.members.admin_members_events',
      'rx_team.members.admin_members_leave_verified'
    ]);
    expect(compareTeamGuardTriggers(intact, pins)).toEqual([]);
    const [first, second, third, platform, ...rest] = intact;
    expect(
      compareTeamGuardTriggers(
        [
          { ...first, enabled: 'R' },
          { ...second, function: 'admin_private.other()' },
          { ...platform, enabled: 'D' },
          ...rest
        ],
        pins
      )
    ).toEqual([
      `Admin team trigger ${first.key} is not enabled for ordinary sessions (tgenabled R instead of O)`,
      `Admin team trigger ${second.key} calls admin_private.other() instead of ${second.function}`,
      `missing Admin team trigger ${third.key}`,
      `platform team trigger ${platform.key} is not enabled for ordinary sessions (tgenabled D instead of O)`
    ]);
    expect(
      compareTeamGuardTriggers(
        intact.filter(row => row.key !== platform.key),
        pins
      )
    ).toEqual([`missing platform team trigger ${platform.key}`]);
  });

  // ADMIN-US-290 阶段 M 复核：只核对在、函数名与 tgenabled 时，WHEN 条件、时机、事件与函数体都能悄悄改掉
  it('守着成员命令的触发器的含义：定义（时机、事件、WHEN 条件）与调用的函数的定义摘要和安装基线（memberGuards）不同都报出；基线里没有这一项同样报出', () => {
    const [first, second, , platform, ...rest] = intact;
    const loosened = `${platform.definition} WHEN (false)`;
    expect(
      compareTeamGuardTriggers(
        [
          { ...first, functionDigest: 'f'.repeat(32) },
          second,
          intact[2],
          { ...platform, definition: loosened },
          ...rest
        ],
        pins
      )
    ).toEqual([
      `Admin team trigger ${first.key} calls ${first.function}, whose definition differs from the install baseline (md5 ${'f'.repeat(32)} instead of ${first.functionDigest})`,
      `platform team trigger ${platform.key} is defined as ${loosened} instead of ${platform.definition}`
    ]);
    const withoutSecond = Object.fromEntries(Object.entries(pins).filter(([key]) => key !== second.key));
    expect(compareTeamGuardTriggers(intact, withoutSecond)).toEqual([
      `Admin team trigger ${second.key} has no entry in the install baseline (memberGuards): regenerate the baseline`
    ]);
    // 读库的那一条查询同时带出定义与函数的定义摘要
    expect(memberGuardTriggersSql).toContain('pg_catalog.pg_get_triggerdef(t.oid) AS definition');
    expect(memberGuardTriggersSql).toContain(
      'pg_catalog.md5(pg_catalog.pg_get_functiondef(t.tgfoid)) AS function_digest'
    );
  });

  // 触发器函数自己的定义一字没改，它开头问的那个函数换成恒真，五个守卫同样全部关掉
  it('守卫触发器依靠的函数：触发器函数调用的、协作包自己的 admin_private 函数，连同它们再调用的，一个不漏；宿主自己写的 host_admits_caller() 不在内', async () => {
    const bodies = new Map<string, string>();
    for (const { sql } of await readMigrations())
      for (const [, name, body] of sql.matchAll(
        /CREATE OR REPLACE FUNCTION admin_private\.(\w+)\([^$]*\$\$(.*?)\$\$/gs
      ))
        bodies.set(name, body.replaceAll(/--.*/g, ''));
    const roots = adminTeamTriggers.map(trigger => /^admin_private\.(\w+)\(\)$/.exec(trigger.function)![1]);
    const reached = new Set(roots);
    for (const name of reached)
      for (const [, called] of (bodies.get(name) ?? '').matchAll(/admin_private\.(\w+)\(/g)) reached.add(called);
    const relied = [...reached].filter(name => !roots.includes(name) && name !== 'host_admits_caller');
    expect(memberGuardFunctions.map(signature => /^admin_private\.(\w+)\(/.exec(signature)![1])).toEqual(relied.sort());
  });

  it('守卫触发器依靠的函数：缺了、定义与安装基线不同都报出，基线里没有这一项同样报出；宿主多出来的函数不看', () => {
    const functionPins: Record<string, MemberGuardEntry> = Object.fromEntries(
      memberGuardFunctions.map((signature, index) => [
        signature,
        { definition: `FUNCTION ${signature}`, functionDigest: index.toString(16).repeat(32) }
      ])
    );
    const [first, second, third] = memberGuardFunctions;
    expect(compareMemberGuardFunctions({ ...functionPins }, { ...pins, ...functionPins })).toEqual([]);
    const actual: Record<string, MemberGuardEntry> = {
      ...functionPins,
      [first]: { ...functionPins[first], functionDigest: 'f'.repeat(32) }
    };
    delete actual[second];
    const recorded = { ...pins, ...functionPins };
    delete recorded[third];
    expect(compareMemberGuardFunctions(actual, recorded)).toEqual([
      `function ${first}, which the member guards rely on, differs from the install baseline (md5 ${'f'.repeat(32)} instead of ${functionPins[first].functionDigest})`,
      `missing function ${second}, which the member guards rely on`,
      `function ${third}, which the member guards rely on, has no entry in the install baseline (memberGuards): regenerate the baseline`
    ]);
    expect(memberGuardFunctionsSql).toContain(
      'pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) AS function_digest'
    );
  });

  it('登记的两份基线记下六个守卫触发器的定义与函数的定义摘要，以及它们依靠的函数：平台的邀请组合触发器是 04 建的那一份，Admin 的五个各带自己的时机、事件与 WHEN 条件', async () => {
    const guards = requireMemberGuards(await readInstallBaseline());
    expect(Object.keys(guards)).toEqual([...memberGuardTriggers.map(trigger => trigger.key), ...memberGuardFunctions]);
    for (const [key, entry] of Object.entries(guards)) expect(entry.functionDigest, key).toMatch(/^[0-9a-f]{32}$/);
    expect(guards['rx_team.invitations.invitations_permission_sets'].definition).toBe(
      'CREATE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION rx_team.invitation_permissions_allowed()'
    );
    expect(guards['rx_team.members.admin_members_leave_verified'].definition).toBe(
      'CREATE TRIGGER admin_members_leave_verified BEFORE UPDATE OF active ON rx_team.members FOR EACH ROW WHEN ((old.active AND (NOT new.active))) EXECUTE FUNCTION admin_private.member_leave_verified()'
    );
    for (const trigger of memberGuardTriggers)
      expect(guards[trigger.key].definition, trigger.key).toContain(`EXECUTE FUNCTION ${trigger.function}`);
    expect(platformTeamTriggers.every(trigger => guards[trigger.key])).toBe(true);
    expect(guards['admin_private.host_owned_team(text)'].definition).toBe(
      'FUNCTION admin_private.host_owned_team(p_team_id text) RETURNS boolean'
    );
    // 两种安装方式装的是同一份定义
    expect(requireMemberGuards(await readInstallBaseline(undefined, 'host'))).toEqual(guards);
  });

  // 团队 SQL 03 每次执行都把平台的预览建回没有准入的版本：宿主自己重放了它而没有再装一次，安装集核对要说出来
  it('平台的邀请预览是产品迁移加上准入的那一份，两份基线都记下它的定义摘要；换回平台默认的版本就报出', async () => {
    const preview = 'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text)';
    for (const mode of ['standalone', 'host'] as const) {
      const { overrides } = await readInstallBaseline(undefined, mode);
      expect(overrides[preview], mode).toMatch(/^[0-9a-f]{32}$/);
      const expected = { ...snapshot({}), overrides: { [preview]: overrides[preview] } };
      expect(compareInstallSet(expected, expected)).toEqual([]);
      expect(compareInstallSet(expected, { ...snapshot({}), overrides: { [preview]: 'f'.repeat(32) } })).toEqual([
        `${preview} is not the product migration version (platform SQL ran again without the product migrations?)`
      ]);
    }
  });

  it('邀请预览与读取判定都问的两道准入，两份基线都记下它们的定义摘要：被换掉或删掉都报出', async () => {
    expect(gateFunctions).toEqual([
      'admin_private.caller_verified()',
      'admin_private.invitation_preview_admitted(p_team_id text)'
    ]);
    for (const mode of ['standalone', 'host'] as const) {
      const { overrides } = await readInstallBaseline(undefined, mode);
      const gates = Object.fromEntries(gateFunctions.map(signature => [signature, overrides[signature]]));
      for (const signature of gateFunctions) expect(gates[signature], `${mode} ${signature}`).toMatch(/^[0-9a-f]{32}$/);
      const expected = { ...snapshot({}), overrides: gates };
      expect(compareInstallSet(expected, expected)).toEqual([]);
      const [verified, preview] = gateFunctions;
      expect(compareInstallSet(expected, { ...snapshot({}), overrides: { [verified]: 'f'.repeat(32) } })).toEqual([
        `${verified} is missing or not the product migration version (run the install again)`,
        `${preview} is missing or not the product migration version (run the install again)`
      ]);
    }
  });

  it('没有 memberGuards 一节的旧基线：核对与安装都直接报错、要求重新生成，不当作没有偏差', () => {
    const old: Partial<InstallBaseline> = { $comment: '', ...snapshot({}) };
    delete old.memberGuards;
    expect(() => requireMemberGuards(old as InstallBaseline)).toThrow(/memberGuards.*regenerate/);
  });

  it('团队 SQL 在 public 里建出或改动、客户端能访问的对象（rx_team_ 开头的函数之外）的允许名单：作用域函数与团队的只读投影，客户端的权限与登记的基线一致', async () => {
    expect(clientTeamPublicObjects).toEqual([
      {
        kind: 'function',
        name: 'rx_caller_scopes(p_permission text)',
        clients: 'anon [EXECUTE], authenticated [EXECUTE]'
      },
      { kind: 'relation', name: 'rx_team_refs', clients: 'authenticated [SELECT]' }
    ]);
    const baseline = await readInstallBaseline();
    expect(baseline.functions['rx_caller_scopes(p_permission text)'].executableBy).toEqual(['anon', 'authenticated']);
    expect(baseline.relations['rx_team_refs'].privileges).toMatchObject({ anon: [], authenticated: ['SELECT'] });
  });

  it('客户端对 rx_team 的访问：模式的 USAGE、表与视图的任何权限（含列权限）、序列的权限，访客与登录账号逐个查（PUBLIC 的授权两者都算）', () => {
    expect(teamClientAccessSql).toContain("pg_catalog.has_schema_privilege(r.role, 'rx_team', 'USAGE')");
    expect(teamClientAccessSql).toContain('pg_catalog.has_table_privilege(r.role, c.oid, x.privilege)');
    expect(teamClientAccessSql).toContain('pg_catalog.has_sequence_privilege(r.role, c.oid, x.privilege)');
    expect(teamClientAccessSql).toContain(
      "pg_catalog.has_any_column_privilege(r.role, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')"
    );
    expect(teamClientAccessSql).toContain("ARRAY['anon', 'authenticated']");
    expect(teamClientAccessSql).toContain("c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')");
    // 只读目录，不收回、不授予
    expect(teamClientAccessSql).not.toMatch(/\b(REVOKE|GRANT)\b/);
    expect(memberGuardTriggersSql).toContain("t.tgname = ANY (ARRAY['invitations_permission_sets']::text[])");
  });

  it('团队行上的成员规则：最后一名管理员要持有六项权限，邀请只能授予五个角色预设（按词表顺序）；不是这一份的团队逐个报出', () => {
    const presets = roleIds.map(id => [...rolePresets[id]]);
    const six = [...rolePresets.admin];
    expect(compareTeamMemberRules([{ teamId: 't1', lastAdmin: six, sets: presets }])).toEqual([]);
    expect(
      compareTeamMemberRules([
        { teamId: 't1', lastAdmin: ['manage'], sets: presets },
        { teamId: 't2', lastAdmin: six, sets: null },
        { teamId: 't3', lastAdmin: six, sets: presets.slice(0, 4) }
      ])
    ).toEqual([
      'team t1 member rules: last admin holds manage instead of read, edit, comment, review, merge, manage',
      'team t2 member rules: invitations may grant any permission set instead of the five role presets',
      'team t3 member rules: invitation permission sets differ from the five role presets'
    ]);
  });

  it('命令开着而守卫缺了（触发器或成员规则有偏差）：另报一条「成员命令开着却没有 Admin 的守卫」；命令关着或守卫齐全时不报', () => {
    const guards = ['missing Admin team trigger rx_team.members.admin_members_events'];
    expect(memberGuardDeviations(true, guards)).toEqual([
      'member commands open without Admin guards: missing Admin team trigger rx_team.members.admin_members_events'
    ]);
    expect(memberGuardDeviations(false, guards)).toEqual([]);
    expect(memberGuardDeviations(true, [])).toEqual([]);
  });
});

describe('安装集核对：平台 SQL 是旧版（平台 US-250）', () => {
  /** 只答平台现状那一条查询的连接；再往下读就报错，看得出核对停在哪里。 */
  const platform = (row: Record<string, unknown>) => ({
    query: async (sql: string) => {
      if (!sql.includes('AS outdated')) throw new Error('reads the whole install set');
      return {
        rows: [{ tables: platformTables, functions: platformMarkers, unguarded: [], bucket_policy: true, ...row }]
      };
    }
  });
  const older = { tables: platformTables.slice(0, 6), outdated: ['02-rx-sync-functions.sql'] };

  it('只报一条：旧在哪里、去跑安装；宿主模式写宿主自己要跑的脚本', async () => {
    const [deviation, ...rest] = await verifyInstallSet(platform(older));
    expect(rest).toEqual([]);
    for (const part of [
      'rx_push_receipt',
      '02-rx-sync-functions.sql',
      'run the install step (rx-collaboration:install)'
    ])
      expect(deviation).toContain(part);
    const [host, ...others] = await verifyInstallSet(platform(older), { mode: 'host' });
    expect(others).toEqual([]);
    expect(host).toContain('production/rx-change-log-rebuild.sql, production/rx-change-grants.sql');
  });

  it('旧版平台的表还对客户端敞着（误跑过系统表脚本）：同样只报这一条，去跑安装', async () => {
    const [deviation, ...rest] = await verifyInstallSet(
      platform({ ...older, unguarded: ['rx_change'], bucket_policy: false })
    );
    expect(rest).toEqual([]);
    expect(deviation).toContain('is an older version than this package');
    expect(deviation).toContain('row level security disabled on: rx_change');
    expect(deviation).toContain('run the install step (rx-collaboration:install)');
  });

  it('平台是这一版（对客户端敞着的也一样），或者平台没装齐：照常往下逐个对象核对', async () => {
    for (const row of [{ outdated: [] }, { outdated: [], unguarded: ['rx_change'] }, { ...older, tables: [] }])
      await expect(verifyInstallSet(platform(row))).rejects.toThrow('reads the whole install set');
  });
});

describe('安装集核对：留底的旧日志（平台 US-250）', () => {
  const kept = 'rx_change_before_rebuild_20261226033705450474';
  const closed: RelationEntry = { kind: 'r', rls: true, privileges: { anon: [], authenticated: [] } };
  const holding = (relations: Record<string, RelationEntry>): InstallSnapshot => ({ ...snapshot(product), relations });

  it('退回旧版再升级之后留下的那张，客户端碰不到：不算偏差，另列出来提示', () => {
    const actual = holding({ [kept]: closed });
    expect(compareInstallSet(snapshot(product), actual, [])).toEqual([]);
    expect(keptChangeLogs(actual)).toEqual([kept]);
  });

  it('客户端碰得到（行级安全关着，或者有任何一项权限）：是偏差，写明是哪一样、怎么收回', () => {
    const open: [RelationEntry, string][] = [
      [{ ...closed, rls: false }, 'row level security disabled'],
      [{ ...closed, privileges: { anon: [], authenticated: ['SELECT', 'INSERT'] } }, 'authenticated [SELECT, INSERT]']
    ];
    for (const [entry, reason] of open) {
      const actual = holding({ [kept]: entry });
      expect(compareInstallSet(snapshot(product), actual, [])).toEqual([
        `old change log ${kept} is open to clients (${reason}): run REVOKE ALL ON public.${kept} FROM PUBLIC, anon, authenticated and ALTER TABLE public.${kept} ENABLE ROW LEVEL SECURITY, or drop the table when you no longer need it`
      ]);
      expect(keptChangeLogs(actual)).toEqual([]);
    }
  });

  it('名字不是这个写法的表照旧报成多出来的', () => {
    const names = ['my_rx_change_before_rebuild_1', 'rx_change_before_rebuild_copy'];
    const actual = holding(Object.fromEntries(names.map(name => [name, closed])));
    expect(compareInstallSet(snapshot(product), actual, [])).toEqual(
      names.map(name => `extra table or view ${name} ${origin}`)
    );
    expect(keptChangeLogs(actual)).toEqual([]);
  });
});

describe('安装集核对：存储在 rx_team（ADMIN-US-290 阶段 C，AC#12）', () => {
  /** 阶段 C 装好的库读出来的事实：没有退役的表，外键齐全，目录的两个触发器对普通会话生效，每个 PR 都有 pull_meta。 */
  const installed = (): TeamStorageFacts => ({
    retired: [],
    foreignKeys: teamStorageForeignKeys.map(key => ({ ...key, columns: [...key.columns] })),
    triggers: teamStorageTriggers.map(trigger => ({ ...trigger, enabled: 'O' })),
    pullsWithoutMeta: []
  });

  it('退役的表：阶段 C 搬进 rx_team 的九张 Admin 表与 public.shared_records，加上阶段 M 退役的成员表与邀请表', () => {
    expect([...retiredAdminTables].sort()).toEqual(
      [
        'admin_private.candidates',
        'admin_private.commit_changes',
        'admin_private.commits',
        'admin_private.invitations',
        'admin_private.memberships',
        'admin_private.policies',
        'admin_private.prs',
        'admin_private.record_keys',
        'admin_private.refs',
        'admin_private.reviews',
        'admin_private.schemas',
        'public.shared_records'
      ].sort()
    );
  });

  it('装好的库：没有偏差', () => {
    expect(compareTeamStorage(installed())).toEqual([]);
  });

  it('退役的表还在（teamStorageOnly）：逐张报出', () => {
    expect(compareTeamStorage({ ...installed(), retired: ['admin_private.commits', 'public.shared_records'] })).toEqual(
      [
        'retired table admin_private.commits is still installed (ADMIN-US-290 phase C keeps this data in rx_team)',
        'retired table public.shared_records is still installed (ADMIN-US-290 phase C keeps this data in rx_team)'
      ]
    );
  });

  it('Admin 的附表与讨论、通知、分支表引用 rx_team 的外键（teamStorageForeignKeys）：缺了逐条报出，列不同也算缺', () => {
    const tables = new Set(teamStorageForeignKeys.map(key => key.table));
    for (const table of [
      'admin_private.workspaces',
      'admin_private.pull_meta',
      'admin_private.candidate_meta',
      'admin_private.review_meta',
      'admin_private.schema_meta',
      'admin_private.tasks',
      'admin_private.threads',
      'admin_private.notifications'
    ])
      expect(tables.has(table), table).toBe(true);
    expect(teamStorageForeignKeys.every(key => key.references.startsWith('rx_team.'))).toBe(true);
    const [first, second, ...rest] = installed().foreignKeys;
    const facts = { ...installed(), foreignKeys: [{ ...second, columns: ['team_id', 'app_id', 'other'] }, ...rest] };
    expect(compareTeamStorage(facts)).toEqual([
      `missing foreign key ${first.table} (${first.columns.join(', ')}) -> ${first.references}`,
      `missing foreign key ${second.table} (${second.columns.join(', ')}) -> ${second.references}`
    ]);
  });

  it('目录的两个触发器挂在 rx_team.records 上（构建计划 C15）：缺了、调用的函数不对、不是 O（只在 replica 下触发或停用）都报出', () => {
    expect(teamStorageTriggers).toEqual([
      { key: 'rx_team.records.check_catalog_item', function: 'admin_private.check_catalog_item()' },
      { key: 'rx_team.records.publish_catalog_item', function: 'admin_private.publish_catalog_item()' }
    ]);
    const [check, publish] = installed().triggers;
    expect(compareTeamStorage({ ...installed(), triggers: [{ ...publish, enabled: 'R' }] })).toEqual([
      'missing team storage trigger rx_team.records.check_catalog_item (admin_private.check_catalog_item())',
      'team storage trigger rx_team.records.publish_catalog_item is not enabled for ordinary sessions (tgenabled R)'
    ]);
    expect(
      compareTeamStorage({
        ...installed(),
        triggers: [
          { ...check, function: 'admin_private.other()' },
          { ...publish, enabled: 'D' }
        ]
      })
    ).toEqual([
      'team storage trigger rx_team.records.check_catalog_item calls admin_private.other() instead of admin_private.check_catalog_item()',
      'team storage trigger rx_team.records.publish_catalog_item is not enabled for ordinary sessions (tgenabled D)'
    ]);
  });

  it('Admin 工作台的每个 PR 都有 pull_meta（pullMetaComplete）：缺的逐个报出', () => {
    expect(compareTeamStorage({ ...installed(), pullsWithoutMeta: ['t1/admin/pr-1'] })).toEqual([
      'pull t1/admin/pr-1 has no pull_meta (every rx_team.pulls row of an Admin workbench needs one)'
    ]);
  });

  it('登记的基线：兼容视图 admin_shared、shared_records 与下发函数 admin_commit_exchange() 随阶段 E2 都不在了，连同它们的拒写触发器；目录的两个触发器在 rx_team.records 上', async () => {
    const baseline = await readInstallBaseline();
    for (const view of ['admin_shared', 'shared_records']) {
      expect(baseline.relations[view], view).toBeUndefined();
      expect(baseline.triggers[`${view}.reject_write`], view).toBeUndefined();
    }
    expect(Object.keys(baseline.functions).filter(name => name.startsWith('admin_commit_exchange('))).toEqual([]);
    for (const trigger of teamStorageTriggers)
      expect(baseline.triggers[trigger.key], trigger.key).toEqual(
        expect.objectContaining({ function: trigger.function, enabled: true })
      );
  });
});
