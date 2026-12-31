// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  configProblems,
  distProblems,
  migrationsOf,
  PRODUCTION_DOMAIN,
  release,
  releaseBlockers,
  REQUIRED_SECRETS,
  rollbackPoint
} from '../scripts/release-flow.mjs';

/**
 * 发布脚本（POOL M1 域名与发布线）：正式发布这条路径在仓库里跑不了，用假的 wrangler 与网络走完整条流程；
 * 配置与发布记录用仓库里真实的那一份。
 */
const APP = new URL('../', import.meta.url);
const textOf = (path: string): string => readFileSync(new URL(path, APP), 'utf8');
const CONFIG = ts.parseConfigFileTextToJson('wrangler.jsonc', textOf('wrangler.jsonc')).config;
const LIVE = JSON.parse(textOf('requirements/evidence/releases.json'))[0];

const INDEX = '<html><script src="main-ABC123.js" type="module"></script></html>';
const DIST = { files: ['index.html', 'main-ABC123.js'], indexHtml: INDEX };
const COMMIT = 'c'.repeat(40);
const WORKERS_DEV = 'https://pool.example.workers.dev';

const scenario = (options: Record<string, unknown> = {}, online: Record<string, number> = {}) => {
  const calls: string[] = [];
  const logs: string[] = [];
  const records: Record<string, unknown>[] = [];
  const statusOf = (url: string, normal: number): number =>
    Object.entries(online).find(([part]) => url.includes(part))?.[1] ?? normal;
  const input = {
    config: CONFIG,
    latest: LIVE,
    dist: DIST,
    git: { clean: true, onMain: true },
    commit: COMMIT,
    schemaSha256: 'd'.repeat(64),
    dryRun: false,
    ...options
  };
  const tools = {
    wrangler: {
      dryRun: () => calls.push('dry-run'),
      secretNames: () => REQUIRED_SECRETS,
      status: () => ({ versions: [{ version_id: 'previous-version', percentage: 100 }] }),
      deploy: () => {
        calls.push('deploy');
        return {
          versionId: 'new-version',
          targets: ['pool.example.workers.dev', `${PRODUCTION_DOMAIN} (custom domain)`]
        };
      }
    },
    fetch: async (url: string) => {
      if (url.endsWith('/app-config.js')) {
        return new Response(
          'globalThis.__P2P_CONFIG__ = {"supabaseUrl":"https://db.example","supabaseAnonKey":"k"};\n'
        );
      }
      if (url.endsWith('/rpc/rx_server_protocol')) return new Response('{}', { status: statusOf(url, 200) });
      if (url.endsWith('/api/reports')) return new Response('{}', { status: statusOf(url, 405) });
      return new Response(INDEX, { status: statusOf(url, 200) });
    },
    wait: async () => undefined,
    now: () => '2026-12-31T00:00:00.000Z',
    log: (message: string) => logs.push(message),
    record: (entry: Record<string, unknown>) => records.push(entry)
  };
  return { run: () => release(input, tools), tools, calls, logs, records };
};

describe('wrangler.jsonc', () => {
  it('meets the release requirements', () => {
    expect(configProblems(CONFIG, LIVE)).toEqual([]);
  });

  it('names the Worker and bucket that are live: only a planned rename may change them', () => {
    expect(
      releaseBlockers({ config: CONFIG, latest: LIVE, git: { clean: true, onMain: true }, newWorker: undefined })
    ).toEqual([]);
  });

  it('is rejected when a class is added to a migration that is already live', () => {
    const merged = { ...CONFIG, migrations: [{ tag: 'v1', new_sqlite_classes: ['SignalingRoom', 'PoolLimiter'] }] };
    expect(configProblems(merged, LIVE).join()).toContain('v1');
  });

  it('is rejected without the custom domain or when a bound class has no migration', () => {
    expect(configProblems({ ...CONFIG, routes: [] }, LIVE).join()).toContain(PRODUCTION_DOMAIN);
    expect(configProblems({ ...CONFIG, migrations: [CONFIG.migrations[0]] }, LIVE).join()).toContain('PoolLimiter');
  });

  it('keeps local servers on their own address: every wrangler dev passes --host', () => {
    const commands = [textOf('project.json'), textOf('scripts/e2e-serve.sh')]
      .flatMap(text => text.split('\n'))
      .filter(line => /wrangler dev --port/.test(line));
    expect(commands).toHaveLength(3);
    for (const command of commands) expect(command).toMatch(/--host "?127\.0\.0\.1:/);
  });
});

describe('build output', () => {
  it.each(['.env', '.env.local', 'assets/.dev.vars', 'main.js.map'])('rejects %s', file => {
    expect(distProblems([...DIST.files, file], INDEX)).toEqual([`产物里不该有 ${file}`]);
  });

  it('accepts a production build and rejects an unhashed or incomplete one', () => {
    expect(distProblems([...DIST.files, 'environment.js'], INDEX)).toEqual([]);
    expect(distProblems(['index.html'], INDEX)).toHaveLength(1);
    expect(distProblems(['index.html', 'main.js'], '<script src="main.js"></script>')).toHaveLength(1);
  });
});

describe('release', () => {
  it('dry run lists what still blocks a real release and changes nothing', async () => {
    const { run, calls, logs, records } = scenario({
      config: CONFIG,
      dryRun: true,
      git: { clean: false, onMain: false }
    });

    expect(await run()).toBeNull();

    expect(calls).toEqual(['dry-run']);
    expect(records).toEqual([]);
    expect(logs.join('\n')).toContain('没提交的改动');
    expect(logs.join('\n')).toContain('origin/main');
  });

  it('publishes, verifies both addresses and records the rollback point', async () => {
    const { run, calls, records } = scenario();

    await run();

    expect(calls).toEqual(['dry-run', 'deploy']);
    expect(records).toEqual([
      expect.objectContaining({
        worker: LIVE.worker,
        versionId: 'new-version',
        commit: COMMIT,
        addresses: [`https://${PRODUCTION_DOMAIN}`, WORKERS_DEV],
        migrations: migrationsOf(CONFIG),
        verified: true
      })
    ]);
    expect(records[0]?.['rollback']).toMatchObject({ versionId: 'previous-version' });
  });

  it('refuses to create a second Worker unless the rename is explicit', async () => {
    const renamed = { ...CONFIG, name: 'aiao-pool' };
    const { run, calls } = scenario({ config: renamed });
    await expect(run()).rejects.toThrow('aiao-pool');
    expect(calls).toEqual(['dry-run']);

    const git = { clean: true, onMain: true };
    expect(releaseBlockers({ config: renamed, latest: LIVE, git, newWorker: 'aiao-pool' })).toEqual([]);
    expect(releaseBlockers({ config: renamed, latest: LIVE, git, newWorker: 'other' })).toHaveLength(1);
  });

  it('stops before publishing when a secret is missing or the database is not upgraded', async () => {
    const missing = scenario();
    missing.tools.wrangler.secretNames = () => REQUIRED_SECRETS.filter(name => name !== 'POOL_REQUIRE_ACTIVATION');
    await expect(missing.run()).rejects.toThrow('POOL_REQUIRE_ACTIVATION');
    expect(missing.calls).not.toContain('deploy');

    const outdated = scenario({}, { rx_server_protocol: 404 });
    await expect(outdated.run()).rejects.toThrow('--upgrade');
    expect(outdated.calls).not.toContain('deploy');
  });

  it('keeps the record but fails when the live Worker is not this release', async () => {
    const { run, records } = scenario({}, { '/api/reports': 404 });
    await expect(run()).rejects.toThrow('Worker 不是这一次的');
    expect(records).toEqual([expect.objectContaining({ versionId: 'new-version', verified: false })]);
  });
});

describe('rollback point', () => {
  const next = { worker: LIVE.worker, migrations: LIVE.migrations, schemaSha256: LIVE.schemaSha256 };

  it('is open between two releases with the same Worker, migrations and database', () => {
    expect(rollbackPoint(LIVE, next, 'previous')).toEqual({ versionId: 'previous', blockedBy: [] });
  });

  it('is closed by a Durable Object migration, a database change or another Worker', () => {
    expect(rollbackPoint(LIVE, { ...next, migrations: migrationsOf(CONFIG) }, 'p').blockedBy).toHaveLength(1);
    expect(rollbackPoint(LIVE, { ...next, schemaSha256: 'x' }, 'p').blockedBy).toHaveLength(1);
    expect(rollbackPoint(LIVE, { ...next, worker: 'aiao-pool' }, null).blockedBy).toHaveLength(1);
  });
});

describe('supabase-setup-sql.mjs', () => {
  const print = (...args: string[]) => {
    const script = fileURLToPath(new URL('scripts/supabase-setup-sql.mjs', APP));
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  };
  const sectionsOf = (sql: string): string[] => [...sql.matchAll(/^-- ==== (\S+) ====$/gm)].map(match => match[1]!);

  it('upgrades a live database by renaming first, never replaying the initial tables, and closing with the grants', () => {
    const sections = sectionsOf(print('--upgrade').stdout);
    expect(sections[0]).toBe('docker/sql/production/rx-rename-upgrade.sql');
    expect(sections).not.toContain('docker/sql/01-rx-system-tables.sql');
    expect(sections.at(-1)).toBe('docker/sql/production/rx-change-grants.sql');
    expect(sectionsOf(print().stdout)[0]).toBe('docker/sql/01-rx-system-tables.sql');
  });

  it('rebuilds the change log of a live database once the application tables are in place, and never on a new one', () => {
    expect(sectionsOf(print('--upgrade').stdout).slice(-3)).toEqual([
      'apps/dev-rx-p2p/supabase/p2p-schema.sql',
      'docker/sql/production/rx-change-log-rebuild.sql',
      'docker/sql/production/rx-change-grants.sql'
    ]);
    expect(sectionsOf(print().stdout)).not.toContain('docker/sql/production/rx-change-log-rebuild.sql');
  });

  it('lifts the statement timeout before anything else in an upgrade: rebuilding the change log is one long statement', () => {
    expect(print('--upgrade').stdout.split('\n').slice(0, 2)).toEqual(['BEGIN;', 'SET LOCAL statement_timeout = 0;']);
    expect(print().stdout).not.toContain('statement_timeout = 0;');
  });

  it('rejects an unknown option instead of printing the wrong script', () => {
    expect(print('--upgrde').status).not.toBe(0);
  });
});
