/**
 * 待拉数按记录计（US-226 AC#1～#7、#10），连本地真实 Supabase（`VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY` 缺一即跳过）。
 *
 * 两个客户端 A、B 以同一个登录身份各开一个本地库：A 推送，B 订阅着实时通知。一个事务一条记录：
 * 远端日志记下客户端事务、通知带上它，B 的 `pullableCount$` 同一事务只加 1；按水位线重算走 `rx_pending_change_counts`，同口径。
 *
 * 服务端声明 `pullRecordCount` 时跑 AC#1～#7；没声明（旧服务端，只装了改动之前的参考 SQL）时跑 AC#10。
 */
import { AiaoRx, AiaoRxChange, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RX_CHANGES_TOPIC } from '../handle_supabase_change.js';
import { AiaoRxAdapterSupabase } from '../index.js';
import { createAuthenticatedTestClient, getSupabaseServiceRoleClient } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] || '';
const SUPABASE_KEY = import.meta.env['VITE_SUPABASE_KEY'] || '';

/** 实时通知到达、计数稳定的等待上限 */
const SETTLE = { timeout: 15_000, interval: 100 };

interface Client {
  rx: AiaoRx;
  remote: AiaoRxAdapterSupabase;
}

describe.skipIf(!SUPABASE_URL || !SUPABASE_KEY)('待拉数按记录计（US-226）', () => {
  const runId = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const todoIds: string[] = [];
  let a: Client;
  let b: Client;
  let declared = false;

  const open = async (label: string): Promise<Client> => {
    const rx = new AiaoRx({
      dbName: `pull-record-${label}-${runId}`,
      context: { userId: crypto.randomUUID() },
      entities: [Todo],
      sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
    });
    rx.adapter(
      'wa-sqlite',
      db =>
        new AiaoRxAdapterWaSqlite(db, { vfs: 'MemoryAsyncVFS', async: true, worker: false, wasmPath: asyncWasmPath })
    );
    rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: createAuthenticatedTestClient() }));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect('wa-sqlite');
    const remote = (await rx.connect('supabase')) as AiaoRxAdapterSupabase;
    await rx.syncManager.pull({ fetchAll: true });
    await vi.waitFor(
      () =>
        expect(remote.client.getChannels().map(channel => `${channel.subTopic}:${channel.state}`)).toContain(
          `${RX_CHANGES_TOPIC}:joined`
        ),
      { timeout: 20_000, interval: 100 }
    );
    return { rx, remote };
  };

  const pullable = (): Promise<number> => firstValueFrom(b.rx.versionManager.pullableCount$);

  /** B 拉干净：计数归零，新的结算窗口 */
  const drain = async (): Promise<void> => {
    await b.rx.syncManager.pull({ fetchAll: true });
    await vi.waitFor(async () => expect(await pullable()).toBe(0), SETTLE);
  };

  /** A 在一个事务里写 `count` 条并推送，交回这批的本地事务 */
  const pushBatch = async (count: number, label: string): Promise<string> => {
    const todos = Array.from({ length: count }, (_, index) => {
      const todo = a.rx.entityManager.instantiate(Todo);
      todo.title = `${runId}-${label}-${index}`;
      todo.completed = false;
      todoIds.push(todo.id);
      return todo;
    });
    await a.rx.entityManager.saveMany(todos);
    // 适配器仓储读的是原始行（entityId 已编码），按 id 取最新一条就是这一批
    const local = await a.rx.getAdapter('wa-sqlite');
    const changes = await local.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [] },
      orderBy: [{ field: 'id', sort: 'desc' }],
      limit: 1
    });
    await a.rx.syncManager.push();
    const transactionId = changes[0]?.transactionId;
    expect(transactionId).toBeTruthy();
    return String(transactionId);
  };

  /** A 写 `count` 条各自一次 save（不在事务里）并推送 */
  const pushSingles = async (count: number, label: string): Promise<void> => {
    for (let index = 0; index < count; index++) {
      const todo = a.rx.entityManager.instantiate(Todo);
      todo.title = `${runId}-${label}-${index}`;
      todo.completed = false;
      todoIds.push(todo.id);
      await todo.save();
    }
    await a.rx.syncManager.push();
  };

  /** 计数到 `expected` 之后再观察一会儿，确认不再上涨 */
  const expectSettledAt = async (expected: number): Promise<void> => {
    await vi.waitFor(async () => expect(await pullable()).toBe(expected), SETTLE);
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect(await pullable()).toBe(expected);
  };

  beforeAll(async () => {
    a = await open('a');
    b = await open('b');
    declared = b.remote.pullRecordCount;
    await drain();
  }, 90_000);

  afterAll(async () => {
    await a?.rx.destroy();
    await b?.rx.destroy();
    if (todoIds.length === 0) return;
    const serviceRole = getSupabaseServiceRoleClient();
    for (let index = 0; index < todoIds.length; index += 200) {
      const ids = todoIds.slice(index, index + 200);
      await serviceRole.from('todos').delete().in('id', ids);
      await serviceRole.from('rx_change').delete().in('entityId', ids);
    }
  });

  describe('服务端声明了 pullRecordCount', () => {
    it('AC#1 / AC#2 / AC#4 一个事务 10 条：远端日志同一个 transactionId；B 实时加 1，重算也是 1', async ctx => {
      if (!declared) ctx.skip();
      const transactionId = await pushBatch(10, 'batch');

      const { data, error } = await getSupabaseServiceRoleClient()
        .from('rx_change')
        .select('transactionId')
        .in('entityId', todoIds.slice(-10));
      expect(error).toBeNull();
      expect(data?.map(row => row['transactionId'])).toEqual(Array(10).fill(transactionId));

      await expectSettledAt(1);
      expect(await b.rx.syncManager.refreshPullableCount()).toBe(1);
      expect(await pullable()).toBe(1);
      await drain();
    }, 60_000);

    it('AC#3 一个事务 500 条（分成三条广播）：B 只加 1', async ctx => {
      if (!declared) ctx.skip();
      await pushBatch(500, 'bulk');

      await expectSettledAt(1);
      await drain();
    }, 120_000);

    it('AC#5 / AC#7 三条不在事务里的单条变更：B 加 3，拉取完整之后归零', async ctx => {
      if (!declared) ctx.skip();
      await pushSingles(3, 'single');

      await expectSettledAt(3);
      expect(await b.rx.syncManager.refreshPullableCount()).toBe(3);
      await drain();
    }, 60_000);

    it('AC#6 服务端直接写业务表（触发器记日志）：每条日志各算一条', async ctx => {
      if (!declared) ctx.skip();
      const rows = [0, 1].map(index => ({
        id: crypto.randomUUID(),
        title: `${runId}-direct-${index}`,
        completed: false
      }));
      todoIds.push(...rows.map(row => row.id));
      const { error } = await createAuthenticatedTestClient().from('todos').insert(rows);
      expect(error).toBeNull();

      await expectSettledAt(2);
      await drain();
    }, 60_000);
  });

  describe('旧服务端没声明 pullRecordCount', () => {
    it('AC#10 一个事务 10 条：B 实时与重算都按行计为 10，连接与同步不报错', async ctx => {
      if (declared) ctx.skip();
      await pushBatch(10, 'legacy');

      await expectSettledAt(10);
      expect(await b.rx.syncManager.refreshPullableCount()).toBe(10);
      await drain();
    }, 60_000);
  });
});
