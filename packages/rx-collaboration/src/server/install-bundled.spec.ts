import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { InstallBaseline } from './install-check.js';
import { detectStartPoint, installAdmin, platformTables, type InstallConnection } from './install.js';

/**
 * 服务端打成单个文件之后安装（ADMIN-US-291）：向上找不到协作包的包根，迁移、平台 SQL、团队 SQL 与基线都由调用方给出。这里让找包根的函数
 * 一律报错，等于那种部署。
 */
vi.mock('./package-files.js', () => ({
  packageFiles: () => Promise.reject(new Error('Cannot find the package: pass the directories explicitly'))
}));

const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const team = path.join(repository, 'packages/rx-plugin-team');
const platform = path.join(repository, 'docker/sql');
let migrations: string;
let baseline: InstallBaseline;

/** 平台 SQL 装齐、还没有装过协作包的宿主库；`others` 是 `public` 里宿主自己的对象。 */
function hostDatabase(others: string[]) {
  const executed: string[] = [];
  const row = {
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
    others,
    team: [],
    legacy_members: [],
    legacy_storage: []
  };
  const connection: InstallConnection = {
    query: async sql => {
      if (sql.includes('legacy_storage')) return { rows: [row] };
      executed.push(sql);
      return { rows: [] };
    }
  };
  return { connection, executed };
}

beforeAll(async () => {
  migrations = await mkdtemp(path.join(tmpdir(), 'collaboration-bundled-'));
  await writeFile(path.join(migrations, '202601010001_only.sql'), 'BEGIN; SELECT 1 AS product_migration; COMMIT;');
  baseline = JSON.parse(
    await readFile(path.join(repository, 'packages/rx-collaboration/supabase/install-baseline-host.json'), 'utf8')
  ) as InstallBaseline;
});
afterAll(() => rm(migrations, { recursive: true, force: true }));

describe('打成单个文件、包根不可达（ADMIN-US-291）', () => {
  it('宿主模式首次安装：四项都由调用方给出时装得完，不去找包里的基线', async () => {
    const { connection, executed } = hostDatabase(['works']);
    const report = await installAdmin(connection, { mode: 'host', migrations, platform, team, baseline });
    expect(report.startPoint.kind).toBe('host-ready');
    expect(report.migrations).toEqual(['202601010001_only.sql']);
    expect(executed.at(-1)).toContain('product_migration');
  });

  it('同名检查按给出的基线判定；没有给基线时照旧报错，不当作没有同名', async () => {
    const { connection, executed } = hostDatabase(['admin_notifications', 'works']);
    expect((await detectStartPoint(connection, 'host', baseline)).kind).toBe('host-occupied');
    await expect(installAdmin(connection, { mode: 'host', migrations, platform, team, baseline })).rejects.toThrow(
      'names this package creates: admin_notifications'
    );
    await expect(detectStartPoint(connection, 'host')).rejects.toThrow('pass the directories explicitly');
    expect(executed).toEqual([]);
  });
});
