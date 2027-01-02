import { teamDefaultGrantsFile, teamMigrationFiles } from '@aiao/rx-plugin-team/server';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  adminTeamTriggers,
  clientTeamFunctions,
  clientTeamPublicObjects,
  memberGuardTriggers,
  memberGuardTriggersSql,
  openTeamCommands,
  platformTeamTriggers,
  readInstallBaseline,
  requireMemberGuards,
  syncRegistrationsSql,
  teamClientAccessSql,
  verifyInstallSet
} from './install-check.js';
import {
  ChangeLogReview,
  detectStartPoint,
  gatedPreviewSql,
  generateApplicationBaseline,
  hostInstallMarker,
  InjectedInstallFailure,
  installAdmin,
  InstallRefused,
  platformScripts,
  platformSqlDirectory,
  platformTables,
  publicObjectsSnapshotSql,
  rerunProductMigrations,
  resetTeamSessionSql,
  teamClientGuardSql,
  teamScripts,
  teamSqlDirectory,
  type InstallConnection
} from './install.js';
import { readMigrations } from './migrate.js';
import { platformVersionMarkers } from './platform-sql.js';
import { copySampleApplication, sampleApplication, sampleMigrations } from './sample-application.testing.js';
import { topLevelStatements } from './sql-statements.js';
import { installOn, rerunProductMigrationsOn } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 A 里不碰库的那一半：团队 SQL 的清单与目录、起点判定的「团队 SQL 没装齐」、安装顺序（平台日志同步 SQL →
 * 团队 SQL 01～07 逐个文件 → 产品迁移）、注入失败与只重跑产品迁移时一并重跑团队 SQL。读库的那一半见 `install.integration.spec.ts`。
 */
const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

/** 起点判定读的目录快照：默认是平台对象与团队 SQL 都装齐、还没有产品迁移的库。 */
function inventoryRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    admin: false,
    host: false,
    workspaces: false,
    tables: [...platformTables],
    functions: [
      'rx_caller_scopes',
      'rx_enable_sync_for_table',
      'rx_existing_ids',
      'rx_log_change_trigger',
      'rx_mutations',
      'rx_pull_bucket_changes'
    ],
    unguarded: [],
    bucket_policy: true,
    outdated: [],
    realtime: true,
    others: [],
    team: [...teamScripts],
    legacy_members: [],
    legacy_storage: [],
    registrations: [],
    ...overrides
  };
}

/** 读目录的两条查询怎么答：起点判定的那一行，与登记过日志的实体（`registrations`，「命名空间.实体」）；别的语句不答。 */
function catalogRows(sql: string, row: Record<string, unknown>): Record<string, unknown>[] | undefined {
  if (sql.includes("to_regnamespace('admin_private')")) return [row];
  if (sql === syncRegistrationsSql) return (row['registrations'] as string[]).map(key => ({ key }));
  return undefined;
}

/** 假的连接：目录快照按给出的那一行回答，其余语句原样记下（按执行顺序）。 */
function fakeConnection(row: Record<string, unknown>) {
  const executed: string[] = [];
  const connection: InstallConnection = {
    query: async (sql: string) => {
      const catalog = catalogRows(sql, row);
      if (catalog) return { rows: catalog };
      executed.push(sql);
      return { rows: [] };
    }
  };
  return { connection, executed };
}

/** 平台 SQL 还是上一版的库：没有这一版加的四张表，同步函数与工具函数都是旧的。 */
const olderPlatform = () => ({
  tables: platformTables.slice(0, 6),
  outdated: ['02-rx-sync-functions.sql', '04-rx-utils-functions.sql']
});

/** 一个临时的平台 SQL 目录：每份脚本只有写着自己名字的一行注释，看执行的次序用。 */
async function platformStubs(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'collaboration-platform-'));
  created.push(directory);
  await mkdir(path.join(directory, 'production'));
  for (const script of new Set([...platformScripts.first, ...platformScripts.upgrade]))
    await writeFile(path.join(directory, script), `-- ${script}`);
  return directory;
}

/** 一个只有一份迁移的临时产品迁移目录。 */
async function productMigrations(): Promise<{ directory: string; sql: string }> {
  const directory = await mkdtemp(path.join(tmpdir(), 'collaboration-install-'));
  created.push(directory);
  const sql = 'BEGIN; SELECT 1 AS product_migration; COMMIT;';
  await writeFile(path.join(directory, '202601010001_only.sql'), sql);
  return { directory, sql };
}

const teamBodies = async () => {
  const root = await teamSqlDirectory();
  return Promise.all(teamScripts.map(script => readFile(path.join(root, script), 'utf8')));
};
/** 平台的邀请组合触发器由 04 建出：04 起的文件提交之前都要它在（假连接读到的触发器是空的，之前就在的一个都没有）。 */
const platformTriggersFrom = teamScripts.indexOf('sql/04-members.sql');
/** 平台建的守卫触发器连同登记的基线里它们的定义与函数的定义摘要（安装从建出它们的文件起按这一份核对）。 */
const platformPins = async () => {
  const guards = requireMemberGuards(await readInstallBaseline());
  return platformTeamTriggers.map(({ key, function: fn }) => ({ key, function: fn, ...guards[key] }));
};
/** 团队 SQL 一个文件在安装里的两段：开头到 `BEGIN;`（含），之后到末尾的 `COMMIT;` 之前（不含它前面的那一个换行）。 */
const framed = (body: string) => {
  const statements = topLevelStatements(body);
  const last = statements[statements.length - 1];
  return [body.slice(0, statements[1].start), body.slice(statements[1].start, last.start).replace(/\n$/, '')];
};
/**
 * 每个团队 SQL 文件在安装里的语句数：复位会话的 search_path、文件自己的 `BEGIN;`、读守卫触发器、读 public 的对象、读带准入的邀请预览、原文其余部分、
 * 核对、提交（库里没有带准入的预览时不必换回来）。
 */
const stepsPerFile = 8;
/** 核对在每个文件的语句里的位置（从 0 起）。 */
const guardStep = 6;
/**
 * 安装执行团队 SQL 的语句（ADMIN-US-290 阶段 M 与复核）：每个文件先执行到它自己的 `BEGIN;`，在这个事务里读一次守卫触发器与 `public` 的
 * 对象、带准入的邀请预览，再执行其余部分（去掉末尾的 `COMMIT;`，事务开着），同一个事务里核对客户端能执行的团队函数、客户端对 rx_team 的访问、守卫触发器
 * （按登记的基线核对定义）与这个文件在 public 里建出或改动的客户端能访问的对象（{@link teamClientGuardSql}，最后一个文件之后另要求允许的
 * 函数都在），再提交。
 */
const teamSteps = async () => {
  const pins = await platformPins();
  return (await teamBodies()).flatMap((body, index, bodies) => {
    const [begin, rest] = framed(body);
    return [
      // 每个文件开头先把会话级的 search_path 复位：上一个文件不带 LOCAL 的 SET 不能带进下一个文件的守卫核对
      resetTeamSessionSql,
      begin,
      memberGuardTriggersSql,
      publicObjectsSnapshotSql,
      gatedPreviewSql,
      rest,
      teamClientGuardSql({
        complete: index === bodies.length - 1,
        triggers: index >= platformTriggersFrom ? pins : [],
        snapshot: []
      }),
      'COMMIT'
    ];
  });
};
/** 一份团队 SQL 目录：平台的七个文件原样复制，`replace` 里给出的文件换成给定的内容。 */
async function teamDirectory(replace: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'collaboration-team-sql-'));
  created.push(directory);
  await mkdir(path.join(directory, 'sql'));
  for (const [index, body] of (await teamBodies()).entries())
    await writeFile(path.join(directory, teamScripts[index]), replace[teamScripts[index]] ?? body);
  return directory;
}

describe('平台 SQL 的清单与版本（ADMIN-US-281、平台 US-250）', () => {
  it('升级比首次安装多一份重做日志，排在工具函数之后、生产权限脚本之前；两条路径最后都是生产权限脚本', () => {
    expect(platformScripts.first).toEqual([
      '01-rx-system-tables.sql',
      '02-rx-sync-functions.sql',
      '04-rx-utils-functions.sql',
      'production/rx-change-grants.sql'
    ]);
    expect(platformScripts.upgrade).toEqual([
      'production/rx-sync-access-upgrade.sql',
      '02-rx-sync-functions.sql',
      '04-rx-utils-functions.sql',
      'production/rx-change-log-rebuild.sql',
      'production/rx-change-grants.sql'
    ]);
  });

  it('登记的平台表就是系统表脚本建的那十张', async () => {
    const system = await readFile(path.join(await platformSqlDirectory(), platformScripts.first[0]), 'utf8');
    const tables = [...system.matchAll(/CREATE (?:UNLOGGED )?TABLE (?:IF NOT EXISTS )?public\.(\w+)/g)];
    expect(tables.map(([, name]) => name).sort()).toEqual([...platformTables].sort());
  });

  it('认版本的两处记号都在这一版的脚本里：平台换了写法，这里先红，不会把刚装好的库认成旧版', async () => {
    const directory = await platformSqlDirectory();
    for (const { script, name, marker } of platformVersionMarkers) {
      const body = await readFile(path.join(directory, script), 'utf8');
      const [, definition] = body.split(`CREATE OR REPLACE FUNCTION public.${name}()`);
      expect(definition?.split('\n$$;')[0], script).toContain(marker);
    }
  });
});

describe('起点判定：平台 SQL 是旧版（平台 US-250）', () => {
  const lag = [
    'missing platform tables of this version: rx_change_pending, rx_push_receipt, rx_push_client',
    'platform functions from an older version of: 02-rx-sync-functions.sql, 04-rx-utils-functions.sql',
    'the change log has not been rebuilt from the tables yet (no rx_change_before_rebuild)'
  ];

  it('旧的六张表、标志函数、行级安全与读取策略都在，只是版本旧：起点 platform-outdated，逐条列出旧在哪里', async () => {
    for (const admin of [true, false]) {
      const point = await detectStartPoint(fakeConnection(inventoryRow({ admin, ...olderPlatform() })).connection);
      expect(point.kind, String(admin)).toBe('platform-outdated');
      expect(point.evidence.slice(-3), String(admin)).toEqual(lag);
    }
  });

  it.each([
    ['新表只有一部分', { tables: platformTables.filter(name => name !== 'rx_push_client') }, 'rx_push_client'],
    ['只有同步函数是旧的', { outdated: ['02-rx-sync-functions.sql'] }, 'older version of: 02-rx-sync-functions.sql'],
    ['漏了重做日志', { tables: platformTables.filter(name => name !== 'rx_change_before_rebuild') }, 'rebuilt']
  ])('%s：同样是旧版，不是装到一半', async (_case, row, evidence) => {
    const point = await detectStartPoint(fakeConnection(inventoryRow({ admin: true, ...row })).connection);
    expect(point.kind).toBe('platform-outdated');
    expect(point.evidence.at(-1)).toContain(evidence);
  });

  it('旧版平台、团队 SQL 也没装齐：判为旧版，依据里两样都写', async () => {
    const point = await detectStartPoint(
      fakeConnection(inventoryRow({ ...olderPlatform(), team: teamScripts.slice(0, 3) })).connection
    );
    expect(point.kind).toBe('platform-outdated');
    expect(point.evidence).toContain(`missing team SQL: ${teamScripts.slice(3).join(', ')}`);
    expect(point.evidence).toContain(lag[0]);
  });

  it.each([
    ['少一张旧的系统表', { tables: platformTables.slice(1, 6) }],
    ['少一个标志函数', { functions: ['rx_mutations'] }]
  ])('%s：照旧是装到一半，停止', async (_case, row) => {
    const { connection, executed } = fakeConnection(inventoryRow({ admin: true, ...olderPlatform(), ...row }));
    expect((await detectStartPoint(connection)).kind).toBe('partial');
    await expect(installAdmin(connection)).rejects.toBeInstanceOf(InstallRefused);
    expect(executed).toEqual([]);
  });

  // 误跑过系统表脚本，或者权限脚本没跑过：对象都在，只是对客户端敞着
  const exposed: [string, Record<string, unknown>, string][] = [
    [
      '行级安全关着',
      { unguarded: ['rx_backend', 'rx_branch', 'rx_change'] },
      'row level security disabled on: rx_backend, rx_branch, rx_change'
    ],
    ['没有读取策略', { bucket_policy: false }, 'rx_change has no bucket read policy']
  ];

  it.each(exposed)('%s、平台又是旧版：直接升级，依据里两样都写；宿主模式也判成旧版', async (_case, row, found) => {
    const point = await detectStartPoint(
      fakeConnection(inventoryRow({ admin: true, ...olderPlatform(), ...row })).connection
    );
    expect(point.kind).toBe('platform-outdated');
    expect(point.evidence).toEqual(expect.arrayContaining([expect.stringContaining(found), ...lag]));

    const host = await detectStartPoint(
      fakeConnection(inventoryRow({ ...olderPlatform(), ...row })).connection,
      'host'
    );
    expect(host.kind).toBe('host-platform-outdated');
    expect(host.evidence).toEqual(expect.arrayContaining([expect.stringContaining(found), ...lag]));
  });

  it.each(exposed)(
    '%s、平台是这一版：照旧停止，写明先跑权限脚本；宿主模式写明只跑这一份',
    async (_case, row, found) => {
      const refusal = async (state: Record<string, unknown>, mode: 'standalone' | 'host') => {
        const { connection, executed } = fakeConnection(inventoryRow({ ...state, ...row }));
        const refused = await installAdmin(connection, { mode }).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(InstallRefused);
        expect(executed).toEqual([]);
        return refused as InstallRefused;
      };
      const alone = await refusal({ admin: true }, 'standalone');
      expect(alone.startPoint.kind).toBe('partial');
      expect(alone.message).toContain(found);
      expect(alone.message).toContain('production grants first');
      const host = await refusal({}, 'host');
      expect(host.startPoint.kind).toBe('host-no-platform');
      expect(host.message).toContain(found);
      expect(host.message).toContain('run production/rx-change-grants.sql alone');
    }
  );

  it('只重跑产品迁移遇到旧版平台：不执行任何语句，提示去跑安装', async () => {
    const { connection, executed } = fakeConnection(inventoryRow({ admin: true, ...olderPlatform() }));
    const refused = await rerunProductMigrations(connection).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain('run the install step (rx-collaboration:install)');
    expect(executed).toEqual([]);
  });

  it('宿主模式遇到旧版平台：停下来，写明宿主先按什么次序升级哪几份；不执行任何语句', async () => {
    const taken = { others: ['admin_notifications'] };
    for (const row of [taken, { admin: true, host: true, workspaces: true }]) {
      const { connection, executed } = fakeConnection(inventoryRow({ ...olderPlatform(), ...row }));
      expect((await detectStartPoint(connection, 'host')).kind).toBe('host-platform-outdated');
      const refused = await installAdmin(connection, { mode: 'host' }).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      const { message } = refused as Error;
      const steps = [...platformScripts.upgrade.slice(0, 3), 'your own versions', ...platformScripts.upgrade.slice(3)];
      const places = steps.map(step => message.lastIndexOf(step));
      expect(places.every(place => place >= 0)).toBe(true);
      expect([...places].sort((a, b) => a - b)).toEqual(places);
      expect(message).toContain('in one transaction');
      expect(message).toContain('restore the grants of your own tables and sequences');
      expect(message).toContain('website/docs/adapters/supabase.md');
      expect(executed).toEqual([]);
    }
  });

  it('宿主模式遇到旧版平台：写明放进宿主自己的迁移、不要逐个手工执行，协作包的授权函数也要在同一个事务里放回去', async () => {
    const { connection } = fakeConnection(
      inventoryRow({ ...olderPlatform(), admin: true, host: true, workspaces: true })
    );
    const refused = await installAdmin(connection, { mode: 'host' }).catch((error: unknown) => error);
    const { message } = refused as Error;
    expect(message).toContain('in a migration of its own');
    expect(message).toContain('do not run the scripts one by one by hand');
    expect(message).toContain("this package's rx_caller_grants() if it is already installed");
  });

  it('宿主模式遇到旧版平台：自己也有登记了日志的表时，重做日志之前先执行补齐脚本；完整的步骤在包里的 README', async () => {
    const { connection } = fakeConnection(inventoryRow({ ...olderPlatform(), others: ['admin_notifications'] }));
    const refused = await installAdmin(connection, { mode: 'host' }).catch((error: unknown) => error);
    const { message } = refused as Error;
    const steps = ["this package's rx_caller_grants()", 'entityTablesSql()', 'production/rx-change-log-rebuild.sql'];
    const places = steps.map(step => message.indexOf(step));
    expect(places.every(place => place >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(message).toContain('if your own tables are registered for log sync');
    // 报错是英文的，说的那一节在中文的 README 里：改了标题，这里会红
    expect(message).toContain(
      'the README of this package has these steps, in its section about upgrading the platform SQL'
    );
    const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
    expect(readme).toContain('#### 升级平台 SQL\n');
  });

  it('宿主模式还没有平台 SQL：首次安装也写明放进宿主自己的迁移', async () => {
    const row = inventoryRow({ tables: [], functions: [], unguarded: [], bucket_policy: false, team: [] });
    const refused = await installAdmin(fakeConnection(row).connection, { mode: 'host' }).catch((e: unknown) => e);
    expect((refused as InstallRefused).startPoint.kind).toBe('host-no-platform');
    expect((refused as Error).message).toContain('in a migration of its own');
  });

  it('宿主模式：平台 SQL 没装齐时照旧先说没装齐', async () => {
    const row = inventoryRow({ ...olderPlatform(), functions: ['rx_mutations'], bucket_policy: false });
    const point = await detectStartPoint(fakeConnection(row).connection, 'host');
    expect(point.kind).toBe('host-no-platform');
    expect(point.evidence).toEqual(expect.arrayContaining([expect.stringContaining('missing platform functions')]));
  });
});

describe('平台事务：升级的次序、时限与重做日志的两个设置（平台 US-250）', () => {
  const overrides = [
    'public.rx_caller_buckets()',
    'public.rx_caller_can_edit(text, text, jsonb)',
    'public.rx_caller_grants()'
  ].map(signature => ({ signature, definition: `-- product ${signature}`, executors: ['postgres', 'authenticated'] }));

  /** 假的连接：平台脚本之前读得到产品的三个覆盖，权限脚本之后执行权多了 anon；`fails` 里的语句报给出的错。 */
  function platformConnection(row: Record<string, unknown>, fails: Record<string, Error> = {}) {
    const executed: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        const catalog = catalogRows(sql, row);
        if (catalog) return { rows: catalog };
        if (sql.includes('AS signature')) return { rows: overrides };
        if (sql.includes('::regprocedure')) return { rows: [{ executors: ['postgres', 'anon', 'authenticated'] }] };
        executed.push(sql);
        if (Object.hasOwn(fails, sql)) throw fails[sql];
        return { rows: [] };
      }
    };
    return { connection, executed };
  }
  /** 平台事务里执行过的语句（到提交或回滚为止）。 */
  const platformPart = (executed: string[]) =>
    executed.slice(0, executed.findIndex(sql => sql === 'COMMIT' || sql === 'ROLLBACK') + 1);

  it.each([
    ['旧版平台', olderPlatform()],
    ['已装好', {}]
  ])(
    '从「%s」升级：关掉语句时限，工具函数之后先换回产品的三个覆盖，再重做日志，最后是权限脚本；执行权换回原样再提交',
    async (_case, row) => {
      const { connection, executed } = platformConnection(inventoryRow({ admin: true, ...row }));
      const report = await installAdmin(connection, {
        platform: await platformStubs(),
        migrations: (await productMigrations()).directory
      });
      expect(report.mode).toBe('upgrade');
      expect(report.platform).toEqual(platformScripts.upgrade);
      const regranted = overrides.flatMap(({ signature }) => [
        ...['postgres', 'anon', 'authenticated'].map(role => `REVOKE EXECUTE ON FUNCTION ${signature} FROM ${role}`),
        ...['postgres', 'authenticated'].map(role => `GRANT EXECUTE ON FUNCTION ${signature} TO ${role}`)
      ]);
      expect(platformPart(executed)).toEqual([
        'BEGIN',
        'SET LOCAL statement_timeout = 0',
        '-- production/rx-sync-access-upgrade.sql',
        '-- 02-rx-sync-functions.sql',
        '-- 04-rx-utils-functions.sql',
        ...overrides.map(({ definition }) => definition),
        '-- production/rx-change-log-rebuild.sql',
        '-- production/rx-change-grants.sql',
        ...regranted,
        'COMMIT'
      ]);
    }
  );

  it('还没有产品迁移的旧版平台（首次安装停在团队阶段）：没有覆盖要换回来，次序一样', async () => {
    const { connection, executed } = platformConnection(inventoryRow({ admin: false, ...olderPlatform(), team: [] }));
    await installAdmin(connection, {
      platform: await platformStubs(),
      migrations: (await productMigrations()).directory
    });
    expect(platformPart(executed)).toEqual([
      'BEGIN',
      'SET LOCAL statement_timeout = 0',
      ...platformScripts.upgrade.map(script => `-- ${script}`),
      'COMMIT'
    ]);
  });

  it('两个设置给了才写进平台事务，只对这个事务有效；没给时不替人确认', async () => {
    const settings = async (options: Parameters<typeof installAdmin>[1]) => {
      const { connection, executed } = platformConnection(inventoryRow({ admin: true, ...olderPlatform() }));
      const migrations = (await productMigrations()).directory;
      await installAdmin(connection, { platform: await platformStubs(), migrations, ...options });
      const part = platformPart(executed);
      return part.slice(2, part.indexOf('-- production/rx-sync-access-upgrade.sql'));
    };
    expect(await settings({})).toEqual([]);
    expect(await settings({ changeLogConfirmed: false })).toEqual([]);
    expect(await settings({ changeLogConfirmed: true })).toEqual(["SET LOCAL rx.change_log_confirmed = 'on'"]);
    expect(await settings({ changeLogFill: `public.items."it's", public.items.size` })).toEqual([
      `SET LOCAL rx.change_log_fill = 'public.items."it''s", public.items.size'`
    ]);
    expect(await settings({ changeLogConfirmed: true, changeLogFill: 'public.items.size' })).toHaveLength(2);
  });

  it('重做日志停下来等人看：回滚整个平台事务，脚本列出的内容与提示原样带上，写明设哪个变量', async () => {
    const findings =
      'rx: check these before the change log is rebuilt, nothing was changed\n  public.items.size: added later';
    const hint =
      "run the whole upgrade again; to keep the values, after SET rx.change_log_fill = 'public.items.size'; when every line is fine, after SET rx.change_log_confirmed = 'on'";
    const cause = Object.assign(new Error(findings), { hint });
    const rebuild = '-- production/rx-change-log-rebuild.sql';
    const { connection, executed } = platformConnection(inventoryRow({ admin: true, ...olderPlatform() }), {
      [rebuild]: cause
    });
    const stopped = await installAdmin(connection, { platform: await platformStubs() }).catch(
      (error: unknown) => error
    );
    expect(stopped).toBeInstanceOf(ChangeLogReview);
    expect((stopped as Error).cause).toBe(cause);
    for (const part of [
      findings,
      hint,
      // 能直接抄的写法：整段用单引号包，命令行才留得住列名上的双引号
      `ADMIN_INSTALL_CHANGE_LOG_FILL='public.items."giftNote",public.items.size'`,
      'ADMIN_INSTALL_CHANGE_LOG_CONFIRMED=on',
      'changeLogFill',
      'changeLogConfirmed'
    ])
      expect((stopped as Error).message).toContain(part);
    expect(executed.slice(-2)).toEqual([rebuild, 'ROLLBACK']);
  });

  it('别的错误原样抛出，不说成要人确认', async () => {
    const cause = Object.assign(new Error('canceling statement due to lock timeout'), { hint: undefined });
    const { connection, executed } = platformConnection(inventoryRow({ admin: true, ...olderPlatform() }), {
      '-- production/rx-change-log-rebuild.sql': cause
    });
    await expect(installAdmin(connection, { platform: await platformStubs() })).rejects.toBe(cause);
    expect(executed.at(-1)).toBe('ROLLBACK');
  });

  it.each(platformScripts.upgrade)('在 %s 之后注入失败：整个平台事务回滚，后面的都不执行', async script => {
    const { connection, executed } = platformConnection(inventoryRow({ admin: true, ...olderPlatform() }));
    const failed = await installAdmin(connection, { platform: await platformStubs(), failAfter: script }).catch(
      (error: unknown) => error
    );
    expect(failed).toBeInstanceOf(InjectedInstallFailure);
    expect(executed.slice(-2)).toEqual([`-- ${script}`, 'ROLLBACK']);
  });
});

describe('团队 SQL 的清单与目录（ADMIN-US-290 AC#1）', () => {
  it('取平台随包发布的清单，按顺序 01～07，不含平台默认的授权函数（US-335：Admin 独占 rx_caller_grants()）', () => {
    expect(teamScripts).toEqual(teamMigrationFiles.filter(file => file !== teamDefaultGrantsFile));
    expect(teamScripts).toHaveLength(7);
    expect(teamScripts.map(script => path.basename(script).slice(0, 2))).toEqual([
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
      '07'
    ]);
    expect(teamScripts).not.toContain(teamDefaultGrantsFile);
  });

  it('从 @aiao/rx-plugin-team 解析包根（与平台日志同步 SQL 一样不复制文件）：源码与编译产物的位置解析到同一个包，七个文件都在，每个自带事务', async () => {
    const root = await teamSqlDirectory();
    expect(root).toBe(fileURLToPath(new URL('../../../rx-plugin-team', import.meta.url)));
    expect(await teamSqlDirectory(fileURLToPath(new URL('../../dist/server', import.meta.url)))).toBe(root);
    for (const [index, body] of (await teamBodies()).entries()) {
      expect(body, teamScripts[index]).toMatch(/^BEGIN;$/m);
      expect(body.trimEnd(), teamScripts[index]).toMatch(/COMMIT;$/);
      // 团队 SQL 不创建、不替换授权函数：重跑它们不碰 Admin 的版本
      expect(body, teamScripts[index]).not.toMatch(/FUNCTION public\.rx_caller_grants\(/);
    }
  });
});

describe('宿主模式的标记（ADMIN-US-291）', () => {
  it('迁移按同一句注释认安装方式：写法不同时，宿主的库会悄悄按独占一个库的规则走', async () => {
    const compared = (await readMigrations()).flatMap(({ name, sql }) =>
      [
        ...sql.matchAll(
          /obj_description\([^;]*?'pg_namespace'\)\s+(?:=|IS NOT DISTINCT FROM|IS DISTINCT FROM) '([^']*)'/g
        )
      ].map(([, marker]) => [name, marker])
    );
    // 判断写在 installed_in_host_mode() 里，授权函数照旧自己读一遍
    expect(compared).toEqual([
      ['202611160001_collaboration.sql', hostInstallMarker],
      ['202611290001_team_grants.sql', hostInstallMarker],
      ['202611290001_team_grants.sql', hostInstallMarker]
    ]);
  });

  it('平台 SQL 还没装时的提示写明：01 会放开业务表的授权，先记下、装完恢复，照包里的 README 做', async () => {
    const { connection } = fakeConnection(inventoryRow({ tables: [], functions: [], bucket_policy: false, team: [] }));
    const refused = await installAdmin(connection, { mode: 'host' }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    for (const advice of [
      '01 grants every table and sequence in public to anon and authenticated',
      'record the grants of your own tables and sequences before 01, restore them after the four scripts',
      'README',
      'website/docs/adapters/supabase.md'
    ])
      expect((refused as Error).message).toContain(advice);
  });
});

describe('起点判定：团队 SQL（ADMIN-US-290 技术笔记）', () => {
  it('平台对象与团队 SQL 都齐全：已装好', async () => {
    const point = await detectStartPoint(fakeConnection(inventoryRow({ admin: true })).connection);
    expect(point.kind).toBe('installed');
    expect(point.evidence).toContain(`team SQL ${teamScripts.length}/${teamScripts.length}`);
  });

  it('平台对象齐全、团队 SQL 只装了前几个文件：团队 SQL 没装齐，逐个列出缺的文件', async () => {
    const point = await detectStartPoint(
      fakeConnection(inventoryRow({ admin: false, team: teamScripts.slice(0, 3) })).connection
    );
    expect(point.kind).toBe('team-partial');
    expect(point.evidence).toContain(`team SQL 3/${teamScripts.length}`);
    expect(point.evidence).toContain(`missing team SQL: ${teamScripts.slice(3).join(', ')}`);
  });

  it('平台对象齐全、一个团队 SQL 文件都没有（首次安装的平台事务提交之后团队阶段失败，或阶段 A 之前装的库）：团队 SQL 没装齐', async () => {
    for (const admin of [false, true]) {
      const point = await detectStartPoint(fakeConnection(inventoryRow({ admin, team: [] })).connection);
      expect(point.kind, String(admin)).toBe('team-partial');
      expect(point.evidence, String(admin)).toContain('no team SQL');
    }
  });

  it('有团队 SQL、没有平台对象：平台对象装到一半，停止', async () => {
    const point = await detectStartPoint(
      fakeConnection(inventoryRow({ tables: [], functions: ['rx_caller_scopes'], team: teamScripts.slice(0, 2) }))
        .connection
    );
    expect(point.kind).toBe('partial');
  });

  it('只有团队 SQL 的第一个文件（rx_team 模式）：不是空库', async () => {
    const point = await detectStartPoint(
      fakeConnection(inventoryRow({ tables: [], functions: [], team: teamScripts.slice(0, 1) })).connection
    );
    expect(point.kind).toBe('partial');
    expect(point.evidence).toContain(`team SQL 1/${teamScripts.length}`);
  });

  it('什么都没有：空库', async () => {
    const point = await detectStartPoint(
      fakeConnection(inventoryRow({ tables: [], functions: [], team: [] })).connection
    );
    expect(point.kind).toBe('empty');
  });

  it('阶段 M 之前装的库（admin_private.memberships 还是表，或还有 admin_private.invitations）：起点 pre-team-members，逐个列出依据', async () => {
    for (const legacy of [['admin_private.memberships (table)'], ['admin_private.invitations']]) {
      for (const team of [teamScripts, teamScripts.slice(0, 2)]) {
        const point = await detectStartPoint(
          fakeConnection(inventoryRow({ admin: true, team, legacy_members: legacy })).connection
        );
        expect(point.kind, legacy.join()).toBe('pre-team-members');
        expect(point.evidence, legacy.join()).toContain(
          `member tables from before ADMIN-US-290 phase M: ${legacy.join(', ')}`
        );
      }
    }
  });

  it('阶段 M 之前装的库：安装在执行任何 SQL 之前拒绝，写明要从空库重建（D-31、D-42 第 4 项）；只重跑产品迁移同样拒绝', async () => {
    const { directory } = await productMigrations();
    const { connection, executed } = fakeConnection(
      inventoryRow({ admin: true, legacy_members: ['admin_private.memberships (table)'] })
    );
    const refused = await installAdmin(connection, { migrations: directory }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as InstallRefused).startPoint.kind).toBe('pre-team-members');
    expect((refused as Error).message).toContain('rebuild from an empty database (D-31, D-42 item 4)');
    await expect(rerunProductMigrations(connection, directory)).rejects.toBeInstanceOf(InstallRefused);
    expect(executed).toEqual([]);
  });
});

describe('阶段 C 之前装的库（ADMIN-US-290 阶段 C，C16）', () => {
  /** 阶段 C 搬进 rx_team 的 Admin 存储表：库里还有任何一张就是阶段 C 之前装的。 */
  const legacyStorage = [
    'admin_private.commits',
    'admin_private.commit_changes',
    'admin_private.refs',
    'admin_private.prs',
    'admin_private.candidates',
    'admin_private.reviews',
    'admin_private.policies',
    'admin_private.schemas',
    'admin_private.record_keys',
    'public.shared_records'
  ];

  it('宿主模式：平台 SQL 没装齐、可以装、已装好；宿主自己的表与函数不影响判定', async () => {
    const at = (row: Record<string, unknown>) => detectStartPoint(fakeConnection(inventoryRow(row)).connection, 'host');
    const mine = { others: ['works', 'publish_work()'] };
    const missing = await at({ ...mine, tables: [], functions: [], unguarded: [], bucket_policy: false, team: [] });
    expect(missing.kind).toBe('host-no-platform');
    expect(missing.evidence.join('; ')).toContain('missing platform tables: ');
    expect((await at({ ...mine, unguarded: ['rx_change'] })).kind).toBe('host-no-platform');
    expect((await at({ ...mine, team: [] })).kind).toBe('host-ready');
    // 装过标记、产品迁移还没有建出工作区表：接着装
    expect((await at({ ...mine, admin: true, host: true })).kind).toBe('host-ready');
    expect((await at({ ...mine, admin: true, host: true, workspaces: true })).kind).toBe('installed');
    expect((await at({ ...mine, admin: true, host: true, workspaces: true, team: teamScripts.slice(0, 3) })).kind).toBe(
      'host-ready'
    );
  });

  it('宿主模式首次安装：public 里已有协作包要用的名字（表、视图或函数）时停止，写明是哪几个，不执行任何语句；装过之后这些名字是自己的，不再拦', async () => {
    const taken = { others: ['admin_notifications', 'admin_review_inbox()', 'admin_users', 'works'], team: [] };
    const { connection, executed } = fakeConnection(inventoryRow(taken));
    const point = await detectStartPoint(connection, 'host');
    expect(point.kind).toBe('host-occupied');
    // admin_ 开头但协作包不用的名字（admin_users）不算
    expect(point.evidence.at(-1)).toBe(
      'public already has objects under names this package creates: admin_notifications, admin_review_inbox()'
    );
    await expect(installAdmin(connection, { mode: 'host' })).rejects.toThrow('Rename or move them');
    expect(executed).toEqual([]);
    const own = inventoryRow({ ...taken, admin: true, host: true });
    expect((await detectStartPoint(fakeConnection(own).connection, 'host')).kind).toBe('host-ready');
  });

  it('安装方式与库里记着的不同：两个方向都停止，不执行任何语句', async () => {
    for (const [mode, host] of [
      ['host', false],
      ['standalone', true]
    ] as const) {
      const { connection, executed } = fakeConnection(inventoryRow({ admin: true, workspaces: true, host }));
      expect((await detectStartPoint(connection, mode)).kind, mode).toBe('other-mode');
      await expect(installAdmin(connection, { mode }), mode).rejects.toThrow('ADMIN_INSTALL_MODE');
      expect(executed, mode).toEqual([]);
    }
  });

  it('还有任何一张搬进 rx_team 的存储表：起点 pre-team-storage，逐个列出依据', async () => {
    for (const table of legacyStorage) {
      const point = await detectStartPoint(
        fakeConnection(inventoryRow({ admin: true, legacy_storage: [table] })).connection
      );
      expect(point.kind, table).toBe('pre-team-storage');
      expect(point.evidence, table).toContain(`storage tables from before ADMIN-US-290 phase C: ${table}`);
    }
    const all = await detectStartPoint(
      fakeConnection(inventoryRow({ admin: true, legacy_storage: legacyStorage })).connection
    );
    expect(all.evidence).toContain(`storage tables from before ADMIN-US-290 phase C: ${legacyStorage.join(', ')}`);
  });

  it('阶段 M 之前装的库同时有旧成员表与旧存储表：先按阶段 M 判定（两者都要从空库重建）', async () => {
    const point = await detectStartPoint(
      fakeConnection(
        inventoryRow({
          admin: true,
          legacy_members: ['admin_private.invitations'],
          legacy_storage: ['admin_private.commits']
        })
      ).connection
    );
    expect(point.kind).toBe('pre-team-members');
  });

  it('起点判定读的目录快照列出这十张表（`admin_private` 的九张与 `public.shared_records`）', async () => {
    const queries: string[] = [];
    await detectStartPoint({
      query: async (sql: string) => {
        queries.push(sql);
        return { rows: [inventoryRow({ admin: true })] };
      }
    });
    for (const table of legacyStorage) expect(queries.join('\n'), table).toContain(`'${table}'`);
  });

  it('阶段 C 之前装的库：安装在执行任何 SQL 之前拒绝，写明要从空库重建（D-31、D-42 第 4 项）；只重跑产品迁移同样拒绝', async () => {
    const { directory } = await productMigrations();
    const { connection, executed } = fakeConnection(
      inventoryRow({ admin: true, legacy_storage: ['admin_private.commits', 'public.shared_records'] })
    );
    const refused = await installAdmin(connection, { migrations: directory }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as InstallRefused).startPoint.kind).toBe('pre-team-storage');
    expect((refused as Error).message).toContain('moved to the platform team storage (ADMIN-US-290 phase C)');
    expect((refused as Error).message).toContain('rebuild from an empty database (D-31, D-42 item 4)');
    await expect(rerunProductMigrations(connection, directory)).rejects.toBeInstanceOf(InstallRefused);
    expect(executed).toEqual([]);
  });
});

describe('安装顺序：平台日志同步 SQL → 团队 SQL 01～07（逐个文件，各自的事务）→ 产品迁移（ADMIN-US-290 AC#1）', () => {
  it('空库首次安装：平台四份脚本一个事务，之后逐个执行团队 SQL（每个文件自己的事务，提交之前核对客户端能执行的团队函数；不包外层事务、不装 08），最后才是产品迁移', async () => {
    const { directory, sql } = await productMigrations();
    const platform = await platformSqlDirectory();
    const platformBodies = await Promise.all(
      platformScripts.first.map(script => readFile(path.join(platform, script), 'utf8'))
    );
    const { connection, executed } = fakeConnection(inventoryRow({ tables: [], functions: [], team: [] }));
    const lines: string[] = [];
    const report = await installAdmin(connection, { migrations: directory, log: line => lines.push(line) });
    expect(report.mode).toBe('first');
    expect(report.platform).toEqual(platformScripts.first);
    expect(report.team).toEqual(teamScripts);
    expect(report.migrations).toEqual(['202601010001_only.sql']);
    expect(report.application).toEqual([]);
    expect(executed).toEqual([
      'BEGIN',
      'SET LOCAL statement_timeout = 0',
      ...platformBodies,
      'COMMIT',
      ...(await teamSteps()),
      sql
    ]);
    const order = ['platform SQL', 'team SQL', 'product migrations'].map(head =>
      lines.findIndex(line => line.startsWith(head))
    );
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(lines.find(line => line.startsWith('team SQL'))).toContain(teamScripts.join(', '));
  });

  it('团队 SQL 没装齐的库：接着装（升级路径，平台增量脚本之后重跑全部团队 SQL，再产品迁移）', async () => {
    const { directory, sql } = await productMigrations();
    const { connection, executed } = fakeConnection(inventoryRow({ admin: false, team: teamScripts.slice(0, 2) }));
    const report = await installAdmin(connection, { migrations: directory });
    expect(report.startPoint.kind).toBe('team-partial');
    expect(report.mode).toBe('upgrade');
    expect(report.team).toEqual(teamScripts);
    const steps = await teamSteps();
    expect(executed.slice(-steps.length - 1)).toEqual([...steps, sql]);
  });

  it('在一个团队 SQL 文件之后注入失败：之前的文件已各自提交，之后的文件与产品迁移都不执行', async () => {
    const { directory } = await productMigrations();
    const { connection, executed } = fakeConnection(inventoryRow({ tables: [], functions: [], team: [] }));
    const failAfter = teamScripts[2];
    const failed = await installAdmin(connection, { migrations: directory, failAfter }).catch(
      (error: unknown) => error
    );
    expect(failed).toBeInstanceOf(InjectedInstallFailure);
    expect((failed as Error).message).toContain(failAfter);
    // 注入的失败在第三个文件提交之后：前三个文件各自「BEGIN、读守卫触发器与 public 的对象、原文其余部分、核对、提交」
    expect(executed.slice(-3 * stepsPerFile)).toEqual((await teamSteps()).slice(0, 3 * stepsPerFile));
    expect(executed.join('\n')).not.toContain('product_migration');
  });

  it('只重跑产品迁移：一并重跑团队 SQL（先团队、后产品）；起点不是已装好时拒绝', async () => {
    const { directory, sql } = await productMigrations();
    const installed = fakeConnection(inventoryRow({ admin: true }));
    expect(await rerunProductMigrations(installed.connection, directory)).toEqual(['202601010001_only.sql']);
    expect(installed.executed).toEqual([...(await teamSteps()), sql]);
    const half = fakeConnection(inventoryRow({ admin: true, team: teamScripts.slice(0, 4) }));
    await expect(rerunProductMigrations(half.connection, directory)).rejects.toBeInstanceOf(InstallRefused);
    expect(half.executed).toEqual([]);
  });
});

describe('带应用目录的安装（US-344）', () => {
  const empty = () => fakeConnection(inventoryRow({ tables: [], functions: [], team: [] }));
  const sampleBodies = () =>
    Promise.all(sampleMigrations.map(name => readFile(path.join(sampleApplication, 'migrations', name), 'utf8')));
  /** 改过的示例应用，用例结束时删掉。 */
  const changedApplication = async (file: string, change: (content: string) => string) => {
    const application = await copySampleApplication();
    created.push(application.directory);
    await application.write(file, change(await readFile(path.join(application.directory, file), 'utf8')));
    return application.directory;
  };
  /** 记下收到的每一条语句、一条都不答的连接：看得出拒绝之前有没有碰库。 */
  const untouched = () => {
    const received: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        received.push(sql);
        throw new Error('the database must not be reached');
      }
    };
    return { connection, received };
  };

  it('应用的迁移按文件名排在协作包的全部迁移之后，每个文件原样执行', async () => {
    const { directory, sql } = await productMigrations();
    // 文件名比应用的大，照样排在应用前面
    const late = 'BEGIN; SELECT 3 AS late_migration; COMMIT;';
    await writeFile(path.join(directory, '209901010001_late.sql'), late);
    const { connection, executed } = empty();
    const lines: string[] = [];
    const report = await installAdmin(connection, {
      application: sampleApplication,
      migrations: directory,
      platform: await platformStubs(),
      log: line => lines.push(line)
    });
    expect(report.migrations).toEqual(['202601010001_only.sql', '209901010001_late.sql']);
    expect(report.application).toEqual(sampleMigrations);
    expect(executed.slice(-4)).toEqual([sql, late, ...(await sampleBodies())]);
    expect(lines.at(-1)).toContain(sampleMigrations.join(', '));
    expect(lines.findIndex(line => line.startsWith('product migrations'))).toBeLessThan(
      lines.findIndex(line => line.startsWith('application migrations'))
    );
  });

  it('只重跑产品迁移时同样把应用的排在最后', async () => {
    const { directory, sql } = await productMigrations();
    const { connection, executed } = fakeConnection(
      inventoryRow({ admin: true, registrations: ['public.SampleNote'] })
    );
    expect(await rerunProductMigrations(connection, directory, sampleApplication)).toEqual([
      '202601010001_only.sql',
      ...sampleMigrations
    ]);
    expect(executed).toEqual([...(await teamSteps()), sql, ...(await sampleBodies())]);
  });

  it('升级时要带着走过平台 SQL 的函数取自应用的基线：授权函数加上应用换掉的，没换的那个让平台换成新的默认；不带应用时只有授权函数', async () => {
    const carried = async (application?: string) => {
      let names = '';
      const { connection } = fakeConnection(
        inventoryRow({ admin: true, registrations: application ? ['public.SampleNote'] : [] })
      );
      const { query } = connection;
      connection.query = async sql => {
        names = /p\.proname IN \(('rx_caller_[^)]*)\)/.exec(sql)?.[1] ?? names;
        return query(sql);
      };
      const migrations = (await productMigrations()).directory;
      await installAdmin(connection, { application, migrations, platform: await platformStubs() });
      return names;
    };
    expect(await carried(sampleApplication)).toBe("'rx_caller_grants', 'rx_caller_buckets'");
    expect(await carried()).toBe("'rx_caller_grants'");
  });

  const withEntry = (section: string, key: string) => (content: string) => {
    const baseline = JSON.parse(content) as Record<string, Record<string, unknown>>;
    baseline[section] = { ...baseline[section], [key]: {} };
    return JSON.stringify(baseline);
  };
  it.each([
    ['改写协作包的表', 'relations', 'admin_audit'],
    ['改写协作包的函数', 'functions', 'rx_caller_grants()'],
    ['换掉授权函数', 'overrides', 'rx_caller_grants()'],
    ['带角色', 'roles', 'admin_collaboration'],
    ['带成员守卫', 'memberGuards', 'admin_private.mask_email(text)']
  ])('应用基线%s：安装、只重跑产品迁移与核对都一条 SQL 都不执行，写明是哪一条', async (_case, section, key) => {
    const application = await changedApplication('install-baseline.json', withEntry(section, key));
    const { connection, received } = untouched();
    for (const run of [
      () => installAdmin(connection, { application }),
      () => rerunProductMigrations(connection, undefined, application),
      () => verifyInstallSet(connection, { application })
    ])
      await expect(run()).rejects.toThrow(`${section} ${key}`);
    expect(received).toEqual([]);
  });

  it('应用的迁移少了读取权限的核对：一条 SQL 都不执行，写明是哪个文件', async () => {
    const application = await changedApplication(`migrations/${sampleMigrations[1]}`, body =>
      body.replace(/DO \$\$\nDECLARE\n {2}v_paths[\s\S]*?END \$\$;/, '')
    );
    const { connection, received } = untouched();
    await expect(installAdmin(connection, { application })).rejects.toThrow(
      `${sampleMigrations[1]} does not end with the read check`
    );
    expect(received).toEqual([]);
  });

  it('宿主模式给了应用目录：安装与核对都在读目录、碰库之前拒绝', async () => {
    const { connection, received } = untouched();
    const options = { mode: 'host', application: '/no/such/directory' } as const;
    await expect(installAdmin(connection, options)).rejects.toThrow(
      'only works for a database installed in standalone'
    );
    await expect(verifyInstallSet(connection, options)).rejects.toThrow(
      'only works for a database installed in standalone'
    );
    expect(received).toEqual([]);
  });

  it.each([
    ['已装好', {}],
    ['平台是旧版', olderPlatform()],
    ['团队 SQL 没装齐', { team: teamScripts.slice(0, 3) }]
  ])('库里登记过协作包与应用都不认识的实体（%s）：没有执行任何语句就停下，写明是哪几个、怎么办', async (_case, row) => {
    const registrations = ['public.OtherEntity', 'public.SampleNote'];
    const cases = [
      { application: undefined, unknown: 'public.OtherEntity, public.SampleNote' },
      { application: sampleApplication, unknown: 'public.OtherEntity' }
    ];
    for (const { application, unknown } of cases) {
      const { connection, executed } = fakeConnection(inventoryRow({ admin: true, registrations, ...row }));
      const refused = await installAdmin(connection, { application }).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as InstallRefused).startPoint.kind).toBe('unknown-application');
      expect((refused as InstallRefused).startPoint.evidence.at(-1)).toMatch(new RegExp(`: ${unknown}$`));
      // 只知道有不认识的登记，不知道这个库当初怎么装的：不能断定它带过应用目录
      expect((refused as Error).message).toMatch(
        /Give the application directory that declares them \(ADMIN_INSTALL_APPLICATION.*installed without an application directory, leave the option out.*registered by hand.*public\.rx_sync_entity, public\.rx_change and public\.rx_change_history first.*Up to 0\.0\.33 .* always installed its example shop.*To remove the shop/
      );
      await expect(rerunProductMigrations(connection, undefined, application)).rejects.toBeInstanceOf(InstallRefused);
      expect(executed).toEqual([]);
    }
  });

  it('宿主模式不看登记：宿主自己登记过的实体本来就在库里', async () => {
    const row = inventoryRow({ admin: true, host: true, workspaces: true, registrations: ['public.Work'] });
    expect((await detectStartPoint(fakeConnection(row).connection, 'host')).kind).toBe('installed');
  });

  it('生成应用的基线：库不是空的就停下，不执行任何语句', async () => {
    const { connection, executed } = fakeConnection(inventoryRow({ admin: true }));
    await expect(generateApplicationBaseline(connection, sampleApplication)).rejects.toThrow('on an empty database');
    expect(executed).toEqual([]);
  });
});

describe('客户端能执行的团队函数在团队 SQL 的同一个事务里核对（ADMIN-US-290 阶段 M，失败关闭）', () => {
  it('允许的是阶段 M 开放的六个成员与邀请命令，加上阶段 A 起照旧开放的四个读取函数，都只给登录账号', () => {
    expect(clientTeamFunctions.slice(0, openTeamCommands.length)).toEqual(openTeamCommands);
    expect(clientTeamFunctions.map(signature => signature.slice(0, signature.indexOf('(')))).toEqual([
      'rx_team_invite',
      'rx_team_invitation_revoke',
      'rx_team_invitation_accept',
      'rx_team_invitation_decline',
      'rx_team_set_permissions',
      'rx_team_leave',
      'rx_team_invitation_preview',
      'rx_team_members',
      'rx_team_invitations',
      'rx_team_commit_page'
    ]);
  });

  it('核对按名字前缀 rx_team_ 取 public 里的全部函数，带参数名的签名逐个对照允许的那一份，访客与登录账号的执行权都按实际生效的算', () => {
    for (const complete of [false, true]) {
      const sql = teamClientGuardSql({ complete, triggers: [], snapshot: [] });
      for (const signature of clientTeamFunctions) expect(sql).toContain(`'${signature}'`);
      expect(sql).toContain("p.pronamespace = 'public'::regnamespace");
      expect(sql).toContain("pg_catalog.left(p.proname, 8) = 'rx_team_'");
      expect(sql).toContain('pg_catalog.pg_get_function_identity_arguments(p.oid)');
      expect(sql).toContain("pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')");
      expect(sql).toContain("pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')");
      // 不收回、不授予：只核对，有偏差就报错，这个团队 SQL 文件回滚
      expect(sql).not.toMatch(/\b(REVOKE|GRANT)\b/);
      expect(sql).toMatch(/RAISE EXCEPTION '[^']*clientTeamFunctions[^']*'/);
    }
    // 只有最后一个文件之后才要求允许的函数都在（前面的文件还没建出它们）
    expect(teamClientGuardSql({ complete: false, triggers: [], snapshot: [] })).not.toContain('(missing)');
    expect(teamClientGuardSql({ complete: true, triggers: [], snapshot: [] })).toContain('(missing)');
  });

  it('同一个事务里另核对客户端对 rx_team 的访问（与安装集核对同一条查询）与给出的守卫触发器（在、函数不变、对普通会话生效、定义与函数的定义摘要是基线的那一份）', async () => {
    const pins = requireMemberGuards(await readInstallBaseline());
    const pinned = memberGuardTriggers.map(trigger => ({ ...trigger, ...pins[trigger.key] }));
    const none = teamClientGuardSql({ complete: false, triggers: [], snapshot: [] });
    expect(none).toContain(teamClientAccessSql);
    expect(none).not.toContain(memberGuardTriggersSql);
    const guarded = teamClientGuardSql({ complete: false, triggers: pinned, snapshot: [] });
    expect(guarded).toContain(teamClientAccessSql);
    expect(guarded).toContain(memberGuardTriggersSql);
    for (const trigger of pinned) {
      expect(guarded).toContain(`'${trigger.key}'`);
      expect(guarded).toContain(`'${trigger.function}'`);
      expect(guarded).toContain(`'${trigger.definition.replaceAll("'", "''")}'`);
      expect(guarded).toContain(`'${trigger.functionDigest}'`);
    }
    expect(guarded).toContain("t.enabled <> 'O'");
    // 读不出定义（NULL）同样算偏差，不悄悄放过
    expect(guarded).toContain('t.definition IS DISTINCT FROM e.definition');
    expect(guarded).toContain('t.function_digest IS DISTINCT FROM e.digest');
    expect(guarded).not.toMatch(/\b(REVOKE|GRANT)\b/);
    // 先撤掉团队 SQL 在事务里改的 search_path：触发器的定义按会话默认的设置读出，与基线、文件开头读到的一致
    for (const sql of [none, guarded]) expect(sql).toMatch(/^BEGIN\n {2}SET LOCAL search_path TO DEFAULT;$/m);
    // 守卫的触发器：Admin 的五个加平台的邀请组合触发器（04 建出），按键排序
    expect(memberGuardTriggers.map(trigger => trigger.key)).toEqual(
      [...adminTeamTriggers, ...platformTeamTriggers].map(trigger => trigger.key).sort()
    );
    expect(platformTeamTriggers).toEqual([
      {
        key: 'rx_team.invitations.invitations_permission_sets',
        function: 'rx_team.invitation_permissions_allowed()',
        createdBy: 'sql/04-members.sql'
      }
    ]);
  });

  // ADMIN-US-290 阶段 M 复核：团队 SQL 在 public 里建出或改动的、客户端能访问的对象，事务开头的快照之外都要在允许名单里
  it('同一个事务里另核对这个文件在 public 里建出或改动的对象：与事务开头的快照比，客户端能执行或读写的、rx_team_ 开头的函数之外不在允许名单里（或客户端的权限与名单不同）的报出，带上客户端的权限', () => {
    const snapshot = [
      { key: 'f:16384', state: 'a'.repeat(32) },
      { key: 'r:16390', state: 'b'.repeat(32) }
    ];
    const sql = teamClientGuardSql({ complete: false, triggers: [], snapshot });
    // 核对与快照读的是同一条对象查询
    const objects = publicObjectsSnapshotSql.slice(
      publicObjectsSnapshotSql.indexOf('(') + 1,
      publicObjectsSnapshotSql.lastIndexOf(') AS o')
    );
    expect(objects).toContain('UNION ALL');
    expect(sql).toContain(`(${objects}) AS o`);
    expect(sql).toContain("ARRAY['f:16384', 'r:16390']::text[]");
    expect(sql).toContain(`ARRAY['${'a'.repeat(32)}', '${'b'.repeat(32)}']::text[]`);
    for (const allowed of clientTeamPublicObjects) {
      expect(sql).toContain(`'${allowed.name}'`);
      expect(sql).toContain(`'${allowed.clients}'`);
    }
    expect(sql).toContain("o.clients <> ''");
    expect(sql).toContain('o.state IS DISTINCT FROM s.state');
    expect(sql).toContain("NOT (o.class = 'function' AND pg_catalog.left(o.name, 8) = 'rx_team_')");
    expect(sql).toMatch(/RAISE EXCEPTION '[^']*clientTeamPublicObjects[^']*'/);
    // 没有快照（假连接）时照样是一条合法的数组
    expect(teamClientGuardSql({ complete: false, triggers: [], snapshot: [] })).toContain('ARRAY[]::text[]');
    // 快照按对象读：函数与表、视图、序列，客户端的权限按实际生效的算，指纹不依赖 search_path
    for (const part of [
      "p.pronamespace = 'public'::regnamespace",
      "c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')",
      "pg_catalog.has_function_privilege(r.role, p.oid, 'EXECUTE')",
      'pg_catalog.has_table_privilege(r.role, c.oid, x.privilege)',
      'pg_catalog.has_sequence_privilege(r.role, c.oid, x.privilege)',
      "pg_catalog.has_any_column_privilege(r.role, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')",
      'p.prosrc',
      'p.prosecdef',
      'p.proconfig',
      'w.ev_action',
      'c.relrowsecurity',
      'pol.polqual'
    ])
      expect(publicObjectsSnapshotSql).toContain(part);
    expect(publicObjectsSnapshotSql).not.toMatch(/pg_get_(viewdef|functiondef)/);
  });

  it('文件事务开头读到的 public 对象原样交给这个文件的核对；读快照在文件自己的 BEGIN; 之后、其余部分之前', async () => {
    const snapshot = [{ key: 'f:16384', state: 'c'.repeat(32) }];
    const executed: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        const catalog = catalogRows(sql, inventoryRow({ admin: true }));
        if (catalog) return { rows: catalog };
        executed.push(sql);
        if (sql === publicObjectsSnapshotSql) return { rows: snapshot };
        return { rows: [] };
      }
    };
    await rerunProductMigrations(connection, (await productMigrations()).directory);
    const pins = await platformPins();
    for (const index of teamScripts.keys()) {
      const steps = executed.slice(index * stepsPerFile, (index + 1) * stepsPerFile);
      expect(steps[3], teamScripts[index]).toBe(publicObjectsSnapshotSql);
      expect(steps[guardStep], teamScripts[index]).toBe(
        teamClientGuardSql({
          complete: index === teamScripts.length - 1,
          triggers: index >= platformTriggersFrom ? pins : [],
          snapshot
        })
      );
    }
  });

  it('每个文件提交之前要在的触发器：平台的从 04 起；执行之前就在、生效、定义与函数的定义摘要都是基线那一份的（重装时 Admin 的五个）每个文件都要；之前就停用、缺了或与基线不同的不拦', async () => {
    const pins = requireMemberGuards(await readInstallBaseline());
    const admin = adminTeamTriggers.map(trigger => ({ ...trigger, enabled: 'O', ...pins[trigger.key] }));
    const [disabled, redefined, rewritten, ...intact] = admin;
    const executed: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        const catalog = catalogRows(sql, inventoryRow({ admin: true }));
        if (catalog) return { rows: catalog };
        executed.push(sql);
        if (sql === memberGuardTriggersSql)
          return {
            rows: [
              { ...disabled, enabled: 'D', function_digest: disabled.functionDigest },
              {
                ...redefined,
                definition: `${redefined.definition} WHEN (false)`,
                function_digest: redefined.functionDigest
              },
              { ...rewritten, function_digest: 'f'.repeat(32) },
              ...intact.map(trigger => ({ ...trigger, function_digest: trigger.functionDigest }))
            ]
          };
        return { rows: [] };
      }
    };
    await rerunProductMigrations(connection, (await productMigrations()).directory);
    const guards = executed.filter((_sql, index) => index % stepsPerFile === guardStep).slice(0, teamScripts.length);
    const keysOf = (index: number) =>
      [...memberGuardTriggers].filter(trigger => guards[index].includes(`'${trigger.key}'`));
    for (const index of teamScripts.keys()) {
      const expected = [
        ...intact.map(trigger => trigger.key),
        ...(index >= platformTriggersFrom ? platformTeamTriggers.map(trigger => trigger.key) : [])
      ].sort();
      expect(
        keysOf(index).map(trigger => trigger.key),
        teamScripts[index]
      ).toEqual(expected);
    }
  });

  it('登记的基线里没有平台建的守卫触发器的定义：安装与只重跑产品迁移在执行任何 SQL 之前报错，要求重新生成基线', async () => {
    const baseline = await readInstallBaseline();
    const { directory } = await productMigrations();
    const { connection, executed } = fakeConnection(inventoryRow({ admin: true }));
    const failed = await installAdmin(connection, {
      migrations: directory,
      baseline: { ...baseline, memberGuards: {} }
    }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toContain('rx_team.invitations.invitations_permission_sets');
    expect((failed as Error).message).toContain('memberGuards');
    expect(executed).toEqual([]);
  });

  it('每个团队 SQL 文件：执行到它自己的 BEGIN;，再执行去掉末尾 COMMIT; 的其余部分，同一个事务里核对，再提交；平台的七个文件都是恰好一个以 COMMIT; 结尾的事务', async () => {
    const { connection, executed } = fakeConnection(inventoryRow({ admin: true }));
    await rerunProductMigrations(connection, (await productMigrations()).directory);
    const bodies = await teamBodies();
    const steps = await teamSteps();
    for (const [index, body] of bodies.entries()) {
      const [reset, begin, triggers, objects, preview, rest, guard, commit] = executed.slice(
        index * stepsPerFile,
        (index + 1) * stepsPerFile
      );
      expect(reset, teamScripts[index]).toBe(resetTeamSessionSql);
      expect(
        topLevelStatements(begin).map(statement => statement.text),
        teamScripts[index]
      ).toEqual(['BEGIN']);
      expect([triggers, objects, preview], teamScripts[index]).toEqual([
        memberGuardTriggersSql,
        publicObjectsSnapshotSql,
        gatedPreviewSql
      ]);
      expect(`${begin}${rest}\nCOMMIT;`, teamScripts[index]).toBe(body.trimEnd());
      expect(rest, teamScripts[index]).not.toMatch(/^(BEGIN|COMMIT);$/m);
      expect([guard, commit], teamScripts[index]).toEqual(
        steps.slice(index * stepsPerFile + guardStep, (index + 1) * stepsPerFile)
      );
    }
  });

  // ADMIN-US-291：03 把平台的邀请预览建回没有准入的版本，等产品迁移再写就有一段时间是放开的
  it('库里的邀请预览带着准入：每个文件在自己的事务里、核对与提交之前按原样换回来', async () => {
    const definition = 'CREATE OR REPLACE FUNCTION public.rx_team_invitation_preview() …';
    const executed: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        const catalog = catalogRows(sql, inventoryRow({ admin: true }));
        if (catalog) return { rows: catalog };
        executed.push(sql);
        return { rows: sql === gatedPreviewSql ? [{ definition }] : [] };
      }
    };
    const { directory, sql } = await productMigrations();
    await rerunProductMigrations(connection, directory);
    const steps = (await teamSteps()).flatMap((step, index) =>
      index % stepsPerFile === guardStep ? [definition, step] : [step]
    );
    expect(executed).toEqual([...steps, sql]);
    // 认的是产品迁移写下的准入函数
    const gated = (await readMigrations()).find(({ name }) => name === '202612020245_invitation_preview_decline.sql');
    const [, marker] = /strpos\(p\.prosrc, '([^']+)'\)/.exec(gatedPreviewSql) ?? [];
    expect(gated?.sql.split('FUNCTION public.rx_team_invitation_preview(')[1]).toContain(marker);
  });

  it.each([
    ['末尾没有 COMMIT;', (body: string) => body.slice(0, body.lastIndexOf('\nCOMMIT;'))],
    ['两个事务', (body: string) => `${body}\nBEGIN;\nSELECT 1;\nCOMMIT;\n`],
    ['没有 BEGIN;', (body: string) => body.replace(/^BEGIN;$/m, '')]
  ])(
    '团队 SQL 文件不是恰好一个以 COMMIT; 结尾的事务（%s）：执行任何 SQL 之前报错（平台事务也不开），不退回到各自提交',
    async (_case, change) => {
      const broken = teamScripts[4];
      const team = await teamDirectory({ [broken]: change((await teamBodies())[4]) });
      const { connection, executed } = fakeConnection(inventoryRow({ admin: true }));
      const failed = await installAdmin(connection, { team, migrations: (await productMigrations()).directory }).catch(
        (error: unknown) => error
      );
      expect(failed).toBeInstanceOf(Error);
      expect((failed as Error).message).toContain(broken);
      expect(executed).toEqual([]);
    }
  );

  /** 在团队 SQL 文件开头的 `BEGIN;` 那一行之后（顶层，不在任何函数体里）插入一段 SQL。 */
  const inserted = (text: string) => (body: string) => {
    const begin = body.indexOf('\nBEGIN;\n') + '\nBEGIN;\n'.length;
    return `${body.slice(0, begin)}${text}\n${body.slice(begin)}`;
  };
  it.each([
    ['小写的 commit; 与 begin;（中间提交）', inserted('commit;\nbegin;')],
    ['END;', inserted('END;\nBEGIN;')],
    ['ROLLBACK;', inserted('ROLLBACK;\nBEGIN;')],
    ['ABORT;', inserted('abort;\nbegin;')],
    ['START TRANSACTION', inserted('COMMIT;\nstart transaction;')],
    ['SAVEPOINT 与 RELEASE', inserted('SAVEPOINT s1;\nRELEASE SAVEPOINT s1;')],
    ['ROLLBACK TO SAVEPOINT', inserted('savepoint s2;\nrollback to savepoint s2;')],
    ['PREPARE TRANSACTION', inserted("PREPARE TRANSACTION 'admin-split';")],
    ['与别的语句写在同一行', inserted('SELECT 1; Commit; SELECT 2;')],
    ['BEGIN 带别的写法', (body: string) => body.replace(/^BEGIN;$/m, 'BEGIN ISOLATION LEVEL READ COMMITTED;')],
    ['美元引用没有收尾（无法判定）', inserted('SELECT $tag$ never closed;')],
    ['块注释没有收尾（无法判定）', inserted('/* never closed')],
    ['字符串没有收尾（无法判定）', inserted("SELECT 'never closed;")]
  ])(
    '团队 SQL 文件里外层 BEGIN/COMMIT 之外还有事务控制（%s）：执行任何 SQL 之前拒绝，写明是哪个文件、哪一行，不让文件中途提交绕过核对',
    async (_case, change) => {
      const broken = teamScripts[4];
      const team = await teamDirectory({ [broken]: change((await teamBodies())[4]) });
      const { connection, executed } = fakeConnection(inventoryRow({ admin: true }));
      const failed = await installAdmin(connection, { team, migrations: (await productMigrations()).directory }).catch(
        (error: unknown) => error
      );
      expect(failed).toBeInstanceOf(Error);
      expect((failed as Error).message).toContain(broken);
      expect((failed as Error).message).toMatch(/line \d+/);
      expect(executed).toEqual([]);
    }
  );
  it.each([
    ['行注释', '-- commit; rollback; end;'],
    ['嵌套的块注释', '/* commit; /* end; */ rollback; */'],
    ['字符串（含两个单引号的转义）', "SELECT 'it''s; commit; end;';"],
    ['反斜杠转义的字符串', "SELECT E'\\'; commit;';"],
    ['带引号的标识符', 'SELECT 1 AS "commit;";'],
    ['美元引用的函数体', 'DO $body$ BEGIN PERFORM 1; END $body$;'],
    ['匿名美元引用', 'DO $$BEGIN COMMIT; END$$;'],
    ['位置参数不是美元引用', 'PREPARE fetch_one AS SELECT $1::int; DEALLOCATE fetch_one;']
  ])('注释、字符串与美元引用里的事务关键字不算（%s）：照常安装', async (_case, text) => {
    const changed = teamScripts[4];
    const team = await teamDirectory({ [changed]: inserted(text)((await teamBodies())[4]) });
    const { connection, executed } = fakeConnection(inventoryRow({ admin: true }));
    await installAdmin(connection, { team, migrations: (await productMigrations()).directory });
    expect(executed.some(sql => sql.includes(text))).toBe(true);
  });

  it('团队 SQL 文件在自己的事务里失败（含核对报错）：回滚这个事务再抛出，之前的文件已提交，之后的文件与产品迁移都不执行', async () => {
    const steps = await teamSteps();
    const failing = steps[2 * stepsPerFile + guardStep];
    const executed: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        const catalog = catalogRows(sql, inventoryRow({ admin: true }));
        if (catalog) return { rows: catalog };
        executed.push(sql);
        if (sql === failing && executed.length === 2 * stepsPerFile + guardStep + 1)
          throw new Error('unexpected client-executable team function');
        return { rows: [] };
      }
    };
    const failed = await rerunProductMigrations(connection, (await productMigrations()).directory).catch(
      (error: unknown) => error
    );
    expect((failed as Error).message).toBe('unexpected client-executable team function');
    expect(executed).toEqual([...steps.slice(0, 2 * stepsPerFile + guardStep + 1), 'ROLLBACK']);
  });

  it('团队 SQL 文件被数据库当成死锁退掉：回滚，停一下，只把这个文件从头再执行一遍，读快照与核对也重做；其余文件与产品迁移各执行一次', async () => {
    const steps = await teamSteps();
    const failingAt = 2 * stepsPerFile + guardStep - 1;
    const { directory, sql: migration } = await productMigrations();
    const executed: string[] = [];
    const connection: InstallConnection = {
      query: async (sql: string) => {
        const catalog = catalogRows(sql, inventoryRow({ admin: true }));
        if (catalog) return { rows: catalog };
        executed.push(sql);
        if (executed.length === failingAt + 1) throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
        return { rows: [] };
      }
    };
    expect(await rerunProductMigrations(connection, directory)).toHaveLength(1);
    expect(executed).toEqual([
      ...steps.slice(0, failingAt + 1),
      'ROLLBACK',
      'ROLLBACK; SELECT pg_catalog.pg_sleep(0.2)',
      ...steps.slice(2 * stepsPerFile),
      migration
    ]);
  });
});

/** 假的连接池借出的一个连接：记下自己收到的语句（目录快照除外）与归还时传的参数。 */
interface FakeClient extends InstallConnection {
  executed: string[];
  released: (boolean | Error | undefined)[];
  release: (destroy?: boolean | Error) => void;
}

/**
 * 假的连接池：`query()` 每次交给一个新借出的连接（连接池并发时就是这样：开着的事务的下一条语句可能落在别的连接上），`connect()`
 * 借出一个连接；目录快照按给出的那一行回答。
 */
function fakePool(row: Record<string, unknown>) {
  const clients: FakeClient[] = [];
  const borrow = (): FakeClient => {
    const client: FakeClient = {
      executed: [],
      released: [],
      query: async (sql: string) => {
        const catalog = catalogRows(sql, row);
        if (catalog) return { rows: catalog };
        client.executed.push(sql);
        return { rows: [] };
      },
      release: destroy => {
        client.released.push(destroy);
      }
    };
    clients.push(client);
    return client;
  };
  const pool = {
    totalCount: 0,
    idleCount: 0,
    connect: async () => borrow(),
    query: (sql: string) => borrow().query(sql)
  };
  return { pool, clients };
}

describe('安装与只重跑产品迁移要单个连接：团队 SQL 每个文件的「原文、核对、提交」三条消息落在同一个连接上（ADMIN-US-290 阶段 A 复核）', () => {
  it('传连接池（.mjs 脚本绕过类型）：只重跑产品迁移与安装都在发出任何语句之前报错，要调用方借出单个连接', async () => {
    const { directory } = await productMigrations();
    const { pool, clients } = fakePool(inventoryRow({ admin: true }));
    // @ts-expect-error 连接池在编译期就被拒绝（类型里 totalCount 是 never）；这里模拟 .mjs 脚本绕过类型传进来
    const rerun = await rerunProductMigrations(pool, directory).catch((error: unknown) => error);
    // @ts-expect-error 安装同样在编译期拒绝连接池，这里同样模拟绕过类型
    const install = await installAdmin(pool, { migrations: directory }).catch((error: unknown) => error);
    for (const failed of [rerun, install]) {
      expect(failed).toBeInstanceOf(Error);
      expect((failed as Error).message).toContain('a single connection');
      expect((failed as Error).message).toContain('not a pool');
    }
    expect(clients).toEqual([]);
  });

  it('集成用例的夹具 rerunProductMigrationsOn 借出一个连接：起点判定、每个团队 SQL 文件的原文、核对与提交、产品迁移都落在这一个连接上，用完归还', async () => {
    const { directory, sql } = await productMigrations();
    const { pool, clients } = fakePool(inventoryRow({ admin: true }));
    expect(await rerunProductMigrationsOn(pool as unknown as pg.Pool, directory)).toEqual(['202601010001_only.sql']);
    expect(clients).toHaveLength(1);
    expect(clients[0].executed).toEqual([...(await teamSteps()), sql]);
    expect(clients[0].released).toEqual([false]);
  });

  it('rerunProductMigrationsOn 失败时销毁借出的连接（失败的迁移会让它停在中止的事务里），不还给连接池', async () => {
    const { pool, clients } = fakePool(inventoryRow({ admin: true, team: teamScripts.slice(0, 4) }));
    await expect(rerunProductMigrationsOn(pool as unknown as pg.Pool)).rejects.toBeInstanceOf(InstallRefused);
    expect(clients).toHaveLength(1);
    expect(clients[0].released).toEqual([true]);
  });

  it('installOn 失败时同样销毁借出的连接，不把停在中止事务里的连接还给连接池', async () => {
    // public 里有安装集之外的对象：起点判为 occupied，安装拒绝
    const { pool, clients } = fakePool(inventoryRow({ others: ['foreign_table'] }));
    await expect(installOn(pool as unknown as pg.Pool)).rejects.toBeInstanceOf(InstallRefused);
    expect(clients).toHaveLength(1);
    expect(clients[0].released).toEqual([true]);
  });
});
