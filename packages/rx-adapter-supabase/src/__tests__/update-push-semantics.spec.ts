/**
 * UPDATE 推送语义（US-220 AC#6）
 *
 * 连真实 Supabase，经常规推送路径（syncManager.push → mergeChanges → rx_mutations.p_updates）：
 * 客户端 A 只改一条 todo 的 `completed` 并推送；客户端 B 用独立连接读远端。
 * 期望 A 推送成功、水位线推进，B 看到 `completed` 已变而 `title` 不变。
 *
 * 客户端 B 用独立的 supabase-js 连接而不是第二个 AiaoRx 实例：实体 `save()` 绑定在全局 AiaoRx 上，
 * 同一页面并存两个已连接实例会互相干扰；B 读到的远端行与变更日志就是它拉取时会收到的内容。
 */
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { Todo } from '@aiao/rx-test/entities';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSupabase } from '../index.js';
import { createAuthenticatedTestClient, LOCAL_RX_SYNC_TABLE } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] || '';
const SUPABASE_KEY = import.meta.env['VITE_SUPABASE_KEY'] || '';
const TEST_USER_ID = '00000000-0000-0000-0000-000000000220';
/** 数据库操作的耗时预算：项目宪法 IV（`.specify/memory/constitution.md`）的默认值，US-220 没有另定 */
const PUSH_BUDGET_MS = 100;
/** 量几次推送：单次往返会撞上 CI 机器的停顿（见过 368 毫秒，平时不到 10 毫秒），取中位数才量得出推送本身 */
const PUSH_SAMPLES = 9;

describe.skipIf(!SUPABASE_URL || !SUPABASE_KEY)('UPDATE 推送语义（US-220）', () => {
  const testPrefix = `update-push-${Date.now()}`;
  let rx: AiaoRx;
  let remoteAdapter: AiaoRxAdapterSupabase;
  let localAdapter: AiaoRxAdapterWaSqlite;
  let clientB: SupabaseClient;
  const mergeDurations: number[] = [];

  async function readLastPushedChangeId(): Promise<number> {
    const branch = await rx.versionManager.getCurrentBranch();
    const result = await localAdapter.internalQuery(
      `SELECT lastPushedChangeId FROM ${LOCAL_RX_SYNC_TABLE} WHERE id = 'public:Todo:${branch.id}'`
    );
    const value = result?.results?.[0]?.rows?.[0]?.[0];
    return typeof value === 'number' ? value : 0;
  }

  beforeAll(async () => {
    rx = new AiaoRx({
      dbName: `update-push-test-${Date.now()}`,
      context: { userId: TEST_USER_ID },
      entities: [Todo],
      sync: {
        local: { adapter: 'wa-sqlite' },
        remote: { adapter: 'supabase' },
        type: SyncType.None
      }
    });
    rx.adapter(
      'wa-sqlite',
      db =>
        new AiaoRxAdapterWaSqlite(db, { vfs: 'MemoryAsyncVFS', async: true, worker: false, wasmPath: asyncWasmPath })
    );
    rx.adapter('supabase', async db => new AiaoRxAdapterSupabase(db, { client: createAuthenticatedTestClient() }));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);

    await rx.connect('wa-sqlite');
    remoteAdapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
    localAdapter = (await rx.getAdapter('wa-sqlite')) as AiaoRxAdapterWaSqlite;

    // 只计 mergeChanges 这一次 RPC 往返，排除本地 SQLite 的读写
    const mergeChanges = remoteAdapter.mergeChanges.bind(remoteAdapter);
    remoteAdapter.mergeChanges = async (...args: Parameters<typeof mergeChanges>) => {
      const startedAt = performance.now();
      try {
        return await mergeChanges(...args);
      } finally {
        mergeDurations.push(performance.now() - startedAt);
      }
    };

    clientB = createAuthenticatedTestClient();
  });

  afterAll(async () => {
    await clientB?.from('todos').delete().like('title', `${testPrefix}%`);
  });

  it('只改 completed 的推送成功，远端 title 不变，水位线推进', async () => {
    const todo = new Todo();
    todo.title = `${testPrefix}-toggle`;
    todo.completed = false;
    await todo.save();
    await rx.syncManager.push();
    const watermarkAfterInsert = await readLastPushedChangeId();

    todo.completed = true;
    await todo.save();
    await rx.syncManager.push();

    expect(await readLastPushedChangeId()).toBeGreaterThan(watermarkAfterInsert);

    const { data: rows, error } = await clientB.from('todos').select('title, completed').eq('id', todo.id);
    expect(error).toBeNull();
    expect(rows).toEqual([{ title: `${testPrefix}-toggle`, completed: true }]);

    const { data: updates } = await clientB
      .from('rx_change')
      .select('patch')
      .eq('entityId', todo.id)
      .eq('type', 'UPDATE');
    expect(updates?.some(change => (change.patch as { completed?: boolean } | null)?.completed === true)).toBe(true);
  });

  it(`推送一条只改 completed 的修改：${PUSH_SAMPLES} 次往返的中位数小于 ${PUSH_BUDGET_MS} 毫秒`, async () => {
    const todo = new Todo();
    todo.title = `${testPrefix}-budget`;
    todo.completed = false;
    await todo.save();
    await rx.syncManager.push();

    mergeDurations.length = 0;
    for (let sample = 1; sample <= PUSH_SAMPLES; sample++) {
      todo.completed = !todo.completed;
      await todo.save();
      await rx.syncManager.push();
      // 每次推送恰好一次往返：少一次说明没推，多一次说明这里量的不再是单条修改
      expect(mergeDurations).toHaveLength(sample);
    }
    const sorted = mergeDurations.toSorted((a, b) => a - b);
    const median = sorted[(PUSH_SAMPLES - 1) / 2];
    console.info(`[US-220] 单条修改推送耗时（毫秒，升序） ${sorted.map(ms => ms.toFixed(1)).join(' ')}`);
    expect(median).toBeLessThan(PUSH_BUDGET_MS);
  });
});
