import { teamDefaultGrantsFile, teamMigrationFiles } from '@aiao/rx-plugin-team/server';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  detectStartPoint,
  InjectedInstallFailure,
  installAdmin,
  InstallRefused,
  platformScripts,
  platformSqlDirectory,
  platformTables,
  rerunProductMigrations,
  teamScripts,
  teamSqlDirectory,
  type InstallConnection
} from './install.js';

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
    realtime: true,
    others: [],
    team: [...teamScripts],
    ...overrides
  };
}

/** 假的连接：目录快照按给出的那一行回答，其余语句原样记下（按执行顺序）。 */
function fakeConnection(row: Record<string, unknown>) {
  const executed: string[] = [];
  const connection: InstallConnection = {
    query: async (sql: string) => {
      if (sql.includes("to_regnamespace('admin_private')")) return { rows: [row] };
      executed.push(sql);
      return { rows: [] };
    }
  };
  return { connection, executed };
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
    expect(root).toBe(fileURLToPath(new URL('../../../../../packages/rx-plugin-team', import.meta.url)));
    expect(await teamSqlDirectory(fileURLToPath(new URL('../../dist/server/server', import.meta.url)))).toBe(root);
    for (const [index, body] of (await teamBodies()).entries()) {
      expect(body, teamScripts[index]).toMatch(/^BEGIN;$/m);
      expect(body.trimEnd(), teamScripts[index]).toMatch(/COMMIT;$/);
      // 团队 SQL 不创建、不替换授权函数：重跑它们不碰 Admin 的版本
      expect(body, teamScripts[index]).not.toMatch(/FUNCTION public\.rx_caller_grants\(/);
    }
  });
});

describe('部署脚本的迁移清单与安装清单装的团队 SQL 一致（ADMIN-US-290 AC#1）', () => {
  it('deploy/scripts/lib/stack.mjs 列出的团队 SQL 就是安装清单装的那七个文件，目录也是同一个包', async () => {
    const stack = (await import(new URL('../../../../deploy/scripts/lib/stack.mjs', import.meta.url).href)) as {
      teamSqlFiles: () => Promise<string[]>;
    };
    const paths = (await import(new URL('../../../../deploy/scripts/lib/paths.mjs', import.meta.url).href)) as {
      teamSqlRoot: string;
    };
    expect(await stack.teamSqlFiles()).toEqual(teamScripts);
    expect(paths.teamSqlRoot).toBe(await teamSqlDirectory());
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
});

describe('安装顺序：平台日志同步 SQL → 团队 SQL 01～07（逐个文件，各自的事务）→ 产品迁移（ADMIN-US-290 AC#1）', () => {
  it('空库首次安装：平台四份脚本一个事务，之后逐个执行团队 SQL 原文（不包外层事务、不装 08），最后才是产品迁移', async () => {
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
    expect(executed).toEqual(['BEGIN', ...platformBodies, 'COMMIT', ...(await teamBodies()), sql]);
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
    expect(executed.slice(-teamScripts.length - 1)).toEqual([...(await teamBodies()), sql]);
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
    const bodies = await teamBodies();
    expect(executed.slice(-3)).toEqual(bodies.slice(0, 3));
    expect(executed.join('\n')).not.toContain('product_migration');
  });

  it('只重跑产品迁移：一并重跑团队 SQL（先团队、后产品）；起点不是已装好时拒绝', async () => {
    const { directory, sql } = await productMigrations();
    const installed = fakeConnection(inventoryRow({ admin: true }));
    expect(await rerunProductMigrations(installed.connection, directory)).toEqual(['202601010001_only.sql']);
    expect(installed.executed).toEqual([...(await teamBodies()), sql]);
    const half = fakeConnection(inventoryRow({ admin: true, team: teamScripts.slice(0, 4) }));
    await expect(rerunProductMigrations(half.connection, directory)).rejects.toBeInstanceOf(InstallRefused);
    expect(half.executed).toEqual([]);
  });
});
