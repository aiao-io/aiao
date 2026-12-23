import { AiaoRx } from '@aiao/rx';
import type { LifecycleScope } from '@aiao/utils';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { TeamCommitSync } from '../commit-sync.js';
import { AiaoRxPluginTeam, aiaoRxPluginTeam } from '../plugin.js';
import {
  parseTeamCommitUpload,
  pgCommitDatabase,
  teamCommitHandler,
  teamCommitHandlerFromEnv,
  teamCommitNodeListener,
  teamCommitTokenVariables,
  teamDefaultGrantsFile,
  teamEventStatement,
  teamMigrationFiles,
  uploadTeamCommits
} from '../server.js';
import { acme, alice, chainOf } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';

/** 只有插件用到的 `grants.refresh()`：记下调用次数，按需失败。 */
function rxWith(refresh: () => Promise<void>): AiaoRx {
  return { grants: { refresh } } as unknown as AiaoRx;
}

/** 记下登记的撤销条目，`release()` 逆序执行。 */
function scope() {
  const releases: (() => void)[] = [];
  const lifecycle = {
    acquire: (create: () => () => void) => {
      releases.push(create());
    }
  } as unknown as LifecycleScope;
  return { lifecycle, release: () => releases.reverse().forEach(release => release()) };
}

describe('AiaoRxPluginTeam', () => {
  it('没有 Supabase 客户端时拒绝创建', () => {
    expect(() => aiaoRxPluginTeam(rxWith(() => Promise.resolve()))).toThrow(/needs \{ supabase \}/);
  });

  it('打开的频道收到点名本会话成员的撤权事件时重读授权快照；点名别人不重读', async () => {
    const supabase = new FakeSupabase();
    const refresh = vi.fn(() => Promise.resolve());
    const plugin = aiaoRxPluginTeam(rxWith(refresh), { supabase: supabase.client }) as AiaoRxPluginTeam;
    expect(plugin.name).toBe('team');
    const channel = plugin.channel('acme', { userId: 'user-a', sessionId: 's' });
    channel.join();
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 1, userIds: ['user-b'] } });
    expect(refresh).not.toHaveBeenCalled();
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 2, userIds: ['user-a'] } });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('US-343 AC#5 只被降级（撤权事件写明仍持有 read）：照样重读授权快照，频道不置 revoked', async () => {
    const supabase = new FakeSupabase();
    const refresh = vi.fn(() => Promise.resolve());
    const plugin = aiaoRxPluginTeam(rxWith(refresh), { supabase: supabase.client }) as AiaoRxPluginTeam;
    const channel = plugin.channel('acme', { userId: 'user-a', sessionId: 's' });
    channel.join();
    supabase.last.emit('broadcast', 'revoked', {
      payload: { revision: 1, userIds: ['user-a'], keepsRead: ['user-a'] }
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(channel.snapshot.revoked).toBe(false);
  });

  it('US-343 AC#3 插件选项登记的在线字段交给它打开的每个频道：上报时带上，读在线列表时按它过滤', () => {
    const supabase = new FakeSupabase();
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      { supabase: supabase.client, presenceFields: ['prId', 'branchId'] }
    );
    const channel = plugin.channel('acme', { userId: 'user-a', sessionId: 's' });
    channel.view({ recordId: null, fields: { prId: 'pr-1' } });
    channel.join();
    supabase.last.status('SUBSCRIBED');
    expect(supabase.last.tracked).toEqual([
      { userId: 'user-a', recordId: null, fields: { prId: 'pr-1', branchId: null } }
    ]);
    supabase.last.presence = {
      'session-b': [{ userId: 'user-b', recordId: null, fields: { branchId: 'tasks/b' } }],
      'session-c': [{ userId: 'user-c', recordId: null, fields: { secret: 'x' } }]
    };
    supabase.last.emit('presence', 'sync');
    expect(channel.snapshot.presence).toEqual([
      { sessionId: 'session-b', userId: 'user-b', recordId: null, fields: { prId: null, branchId: 'tasks/b' } }
    ]);
  });

  it('US-343 AC#3 插件选项登记的在线字段不合规：建插件时就报错', () => {
    expect(
      () =>
        new AiaoRxPluginTeam(
          rxWith(() => Promise.resolve()),
          { supabase: new FakeSupabase().client, presenceFields: ['pr-id'] }
        )
    ).toThrow(/presence fields/);
  });

  it('重读失败（离线等）只记日志', async () => {
    const supabase = new FakeSupabase();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.reject(new Error('offline'))),
      { supabase: supabase.client }
    );
    plugin.channel('acme', { userId: 'user-a', sessionId: 's' }).join();
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 2, userIds: ['user-a'] } });
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('refreshing grants'), expect.any(Error))
    );
    warn.mockRestore();
  });

  it('断开连接时离开插件打开的全部频道', () => {
    const supabase = new FakeSupabase();
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      { supabase: supabase.client }
    );
    const { lifecycle, release } = scope();
    plugin.install(lifecycle);
    plugin.channel('acme', { userId: 'user-a', sessionId: 's1' }).join();
    plugin.channel('beta', { userId: 'user-a', sessionId: 's2' }).join();
    release();
    expect(supabase.removed.map(channel => channel.topic)).toEqual(['rx:team:acme', 'rx:team:beta']);
  });

  it('断开连接只离开、不结束频道：状态流照常，重新连接后再加入，下一次断开照样离开', () => {
    const supabase = new FakeSupabase();
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      { supabase: supabase.client }
    );
    const channel = plugin.channel('acme', { userId: 'user-a', sessionId: 's1' });
    const statuses: string[] = [];
    let completed = false;
    channel.state$.subscribe({
      next: state => statuses.push(state.status),
      complete: () => {
        completed = true;
      }
    });
    const first = scope();
    plugin.install(first.lifecycle);
    channel.join();
    supabase.last.status('SUBSCRIBED');
    first.release();
    expect(completed).toBe(false);
    expect(channel.snapshot.status).toBe('idle');
    const second = scope();
    plugin.install(second.lifecycle);
    channel.join();
    supabase.last.status('SUBSCRIBED');
    second.release();
    expect(statuses).toEqual(['idle', 'joining', 'joined', 'idle', 'joining', 'joined', 'idle']);
    expect(supabase.removed.map(removed => removed.topic)).toEqual(['rx:team:acme', 'rx:team:acme']);
    expect(completed).toBe(false);
  });

  it('应用自己结束（dispose）的频道插件不再持有：断开连接时不再碰它', () => {
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      { supabase: new FakeSupabase().client }
    );
    const { lifecycle, release } = scope();
    plugin.install(lifecycle);
    const channel = plugin.channel('acme', { userId: 'user-a', sessionId: 's1' });
    channel.join();
    channel.dispose();
    const leave = vi.spyOn(channel, 'leave');
    release();
    expect(leave).not.toHaveBeenCalled();
  });

  it('成员命令的客户端用同一个 Supabase 客户端', async () => {
    const supabase = new FakeSupabase();
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      { supabase: supabase.client }
    );
    supabase.next = { data: [], error: null };
    await plugin.members.list('acme');
    expect(supabase.calls).toEqual([{ fn: 'rx_team_members', args: { p_team_id: 'acme' } }]);
  });

  it('提交交换：没配命令入口时 commitSync() 报错', () => {
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      { supabase: new FakeSupabase().client }
    );
    expect(() => plugin.commitSync(acme)).toThrow(/commands: \{ url \}/);
  });

  it('提交交换：commitSync() 接上本库的工作树与插件的 Supabase 客户端、命令入口', async () => {
    const supabase = new FakeSupabase();
    const exported = chainOf('c2', alice, 1, 'a');
    const workingTree = { exportCommits: vi.fn(async () => ({ commits: exported })) };
    const rx = { grants: { refresh: () => Promise.resolve() }, workingTree } as unknown as AiaoRx;
    const fetch = vi.fn(async () => Response.json({ ref: 'tasks/x', head: 'a1', revision: 2, created: 1 }));
    const plugin = new AiaoRxPluginTeam(rx, {
      supabase: supabase.client,
      commands: { url: 'https://commands.test', accessToken: async () => 'token', fetch }
    });
    const sync = plugin.commitSync(acme);
    expect(sync).toBeInstanceOf(TeamCommitSync);
    expect(await sync.push({ ref: 'tasks/x', expectedHead: 'c2' })).toEqual({
      ok: true,
      head: 'a1',
      uploaded: 1,
      created: 1
    });
    expect(workingTree.exportCommits).toHaveBeenCalledWith({ afterCommitId: 'c2' });
    expect(fetch).toHaveBeenCalledWith('https://commands.test/teams/acme/apps/notes/commits', expect.anything());
  });

  it('提交交换：本库没装工作树插件时 commitSync() 报错', () => {
    const plugin = new AiaoRxPluginTeam(
      rxWith(() => Promise.resolve()),
      {
        supabase: new FakeSupabase().client,
        commands: { url: 'https://commands.test' }
      }
    );
    expect(() => plugin.commitSync(acme)).toThrow(/aiaoRxPluginWorkingTree/);
  });
});

describe('@aiao/rx-plugin-team/server', () => {
  it('changed 与 revoked 的语句：载荷只有修订号、类别与标识', () => {
    expect(
      teamEventStatement({ teamId: 'acme', event: 'changed', revision: 7, kinds: ['orders'], ids: ['o-1'] })
    ).toEqual({
      text: 'SELECT public.rx_team_broadcast($1, $2, $3::jsonb)',
      values: ['acme', 'changed', '{"revision":7,"kinds":["orders"],"ids":["o-1"]}']
    });
    expect(teamEventStatement({ teamId: 'acme', event: 'revoked', revision: 8, userIds: ['u1'] }).values).toEqual([
      'acme',
      'revoked',
      '{"revision":8,"userIds":["u1"]}'
    ]);
  });

  it('团队标识或修订号不合规时报错', () => {
    expect(() => teamEventStatement({ teamId: 'a:b', event: 'revoked', revision: 1, userIds: [] })).toThrow(/team id/);
    expect(() => teamEventStatement({ teamId: 'acme', event: 'revoked', revision: 0, userIds: [] })).toThrow(
      /revision/
    );
  });

  it('参考 SQL 按顺序列出、与包内 sql/ 一一对应；02、03 与 08 是 @aiao/supabase-sql 按团队参数生成的（生成物与参数一致）', () => {
    expect(teamMigrationFiles).toEqual([
      'sql/01-teams.sql',
      'sql/02-members-scopes.sql',
      'sql/03-invitations.sql',
      'sql/04-members.sql',
      'sql/05-realtime.sql',
      'sql/06-commits.sql',
      'sql/07-pulls.sql',
      'sql/08-default-grants.sql'
    ]);
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    const shipped = readdirSync(path.join(packageRoot, 'sql')).map(name => `sql/${name}`);
    expect(shipped.sort()).toEqual([...teamMigrationFiles]);
    expect(() =>
      execFileSync('node', ['scripts/generate-sql.mjs', '--check'], { cwd: packageRoot, stdio: 'pipe' })
    ).not.toThrow();
  });

  it('US-335 平台默认的 rx_caller_grants() 单独一个文件、排在最后、可以不装：其余文件都不创建、不替换、不授权它', () => {
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    const text = (file: string) => readFileSync(path.join(packageRoot, file), 'utf8');
    const functionsOf = (file: string) =>
      [...text(file).matchAll(/CREATE OR REPLACE FUNCTION ([\w.]+)\(/g)].map(match => match[1]);
    expect(teamDefaultGrantsFile).toBe('sql/08-default-grants.sql');
    expect(teamMigrationFiles.at(-1)).toBe(teamDefaultGrantsFile);
    // 建、替换、收回或授予执行权都写作 `… FUNCTION public.rx_caller_grants(`：只出现在默认授权文件里
    expect(teamMigrationFiles.filter(file => /FUNCTION public\.rx_caller_grants\(/.test(text(file)))).toEqual([
      teamDefaultGrantsFile
    ]);
    expect(functionsOf(teamDefaultGrantsFile)).toEqual(['public.rx_caller_grants']);
    expect(text(teamDefaultGrantsFile)).not.toContain('CREATE TABLE');
    // 成员表与作用域那个文件：成员表与 rx_caller_scopes()，作用域函数的函数体推迟到调用时解析（授权函数可以晚于它装）
    expect(text('sql/02-members-scopes.sql')).toContain('CREATE TABLE IF NOT EXISTS rx_team.members (');
    expect(functionsOf('sql/02-members-scopes.sql')).toEqual(['public.rx_caller_scopes']);
    expect(text('sql/02-members-scopes.sql')).toContain('SET LOCAL check_function_bodies = off;');
  });

  it('US-335 README 的参考 SQL 表与清单一一对应，标明默认授权文件可以不装与不装的前提', () => {
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    const readme = readFileSync(path.join(packageRoot, 'README.md'), 'utf8');
    const rows = [...readme.matchAll(/^\| `(\d{2}-[\w-]+\.sql)`/gm)].map(match => `sql/${match[1]}`);
    expect(rows).toEqual([...teamMigrationFiles]);
    const row = readme.split('\n').find(line => line.startsWith('| `08-default-grants.sql`'));
    expect(row).toMatch(/可以不装/);
    expect(row).toContain('`team:<团队>`');
  });

  it('串行在团队行上的命令一律 FOR NO KEY UPDATE：上传写提交时外键对团队行取的 KEY SHARE 不与它冲突', () => {
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    const locks = teamMigrationFiles.flatMap(file => {
      const text = readFileSync(path.join(packageRoot, file), 'utf8');
      return [...text.matchAll(/FROM rx_team\.teams \w+ WHERE [^;]*? FOR ([A-Z ]+);/g)].map(
        match => `${file} ${match[1]}`
      );
    });
    // 邀请命令四条（发、撤销、接受、拒绝）、成员规则的设置一条（US-341）、成员命令两条（改权限、退出）、PR 命令一条（rx_team.pull_lock）
    expect(locks).toEqual([
      ...Array.from({ length: 4 }, () => 'sql/03-invitations.sql NO KEY UPDATE'),
      ...Array.from({ length: 3 }, () => 'sql/04-members.sql NO KEY UPDATE'),
      'sql/07-pulls.sql NO KEY UPDATE'
    ]);
  });

  it('比较交换的预期值（p_expected_*：邀请与撤销的版本、改权限的代次）为 NULL 时以 invalid 拒绝并点名参数，比较用 IS DISTINCT FROM', () => {
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    const guarded = teamMigrationFiles.flatMap(file => {
      const text = readFileSync(path.join(packageRoot, file), 'utf8');
      return [...text.matchAll(/CREATE OR REPLACE FUNCTION ([\w.]+)\(([^)]*)\)[\s\S]*?\n\$\$;/g)].flatMap(
        ([body, name, parameters]) =>
          [...parameters.matchAll(/\b(p_expected_\w+)\b/g)].map(([, parameter]) => {
            const check = `  IF ${parameter} IS NULL THEN\n    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = '${parameter} must not be null';`;
            const at = body.indexOf(check);
            const compared = body.indexOf(`IS DISTINCT FROM ${parameter}`);
            // 拒绝 NULL 排在比较之前；不再有 `<> p_expected_*`（与 NULL 比较得 NULL，IF 不成立，核对被悄悄跳过）
            const ok = at > 0 && compared > at && !new RegExp(`<> (coalesce\\()?${parameter}`).test(body);
            return `${file} ${name} ${parameter} ${ok ? 'guarded' : 'unguarded'}`;
          })
      );
    });
    expect(guarded).toEqual([
      'sql/03-invitations.sql public.rx_team_invite p_expected_version guarded',
      'sql/03-invitations.sql public.rx_team_invitation_revoke p_expected_version guarded',
      'sql/04-members.sql public.rx_team_set_permissions p_expected_generation guarded'
    ]);
  });

  it('US-343 上传之后的通知 rx_team.commit_event() 不读不锁团队行；命令入口的角色能执行广播入口；撤权写明是否失去 read', () => {
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    const text = (file: string) => readFileSync(path.join(packageRoot, file), 'utf8');
    const commits = text('sql/06-commits.sql');
    const start = commits.indexOf('CREATE OR REPLACE FUNCTION rx_team.commit_event(');
    expect(start).toBeGreaterThan(0);
    const body = commits.slice(start, commits.indexOf('$$;', start));
    expect(body).toContain("rx_team.send(p_team_id, 'changed'");
    expect(body).not.toContain('rx_team.teams');
    expect(body).not.toContain('revision');
    expect(commits).toContain('GRANT EXECUTE ON FUNCTION rx_team.commit_event(text, text) TO rx_team_commands;');
    expect(commits).toContain(
      'GRANT EXECUTE ON FUNCTION public.rx_team_broadcast(text, text, jsonb) TO rx_team_commands;'
    );
    expect(text('sql/05-realtime.sql')).toContain("'keepsRead'");
  });

  it('提交交换的引擎与命令入口（US-321）从 ./server 交出', () => {
    expect(
      [
        parseTeamCommitUpload,
        uploadTeamCommits,
        teamCommitHandler,
        teamCommitHandlerFromEnv,
        teamCommitNodeListener,
        pgCommitDatabase
      ].map(value => typeof value)
    ).toEqual(['function', 'function', 'function', 'function', 'function', 'function']);
    expect(teamCommitTokenVariables).toEqual({
      jwksUrl: 'RX_TEAM_JWKS_URL',
      jwtSecret: 'RX_TEAM_JWT_SECRET',
      jwtIssuer: 'RX_TEAM_JWT_ISSUER'
    });
  });
});
