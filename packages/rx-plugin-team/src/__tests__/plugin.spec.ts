import { AiaoRx } from '@aiao/rx';
import type { LifecycleScope } from '@aiao/utils';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { AiaoRxPluginTeam, aiaoRxPluginTeam } from '../plugin.js';
import { teamEventStatement, teamMigrationFiles } from '../server.js';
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

  it('参考 SQL 按顺序列出，02 与 03 是 @aiao/supabase-sql 按团队参数生成的（生成物与参数一致）', () => {
    expect(teamMigrationFiles).toEqual([
      'sql/01-teams.sql',
      'sql/02-grants.sql',
      'sql/03-invitations.sql',
      'sql/04-members.sql',
      'sql/05-realtime.sql'
    ]);
    const packageRoot = path.join(import.meta.dirname, '..', '..');
    expect(() =>
      execFileSync('node', ['scripts/generate-sql.mjs', '--check'], { cwd: packageRoot, stdio: 'pipe' })
    ).not.toThrow();
  });
});
