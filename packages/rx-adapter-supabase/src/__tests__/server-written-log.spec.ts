/**
 * @fileoverview 推送日志由服务端按真正落库的行产生（US-250）：真客户端在 SQLite 上、连真实 Supabase 走一遍。
 *
 * @remarks
 * 服务端写下哪些日志，`scripts/supabase-server-change-log*.spec.mjs` 已经逐条核对。这里看客户端那一头：
 *
 * - AC#4：从此设备移除账户数据之后，同一个实例重新连接，接着写、接着推，没有一条被当成推过的；
 * - AC#8：数据库不报错、也没留下的写入：推送报被拒，本机那条换回数据库里的样子，丢掉的新建从本机删掉。
 *
 * AC#7（外键置空）的 SQLite 一半在 `fk-cycle-sync.spec.ts`；PGlite 上的在 `rx-adapter-pglite` 的同名用例。
 */
import {
  AiaoRx,
  type AiaoRxOptions,
  Entity,
  EntityBase,
  type EntityType,
  PropertyType,
  removeAiaoRxIdentityData,
  SyncType
} from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSupabase } from '../index.js';
import { createAuthenticatedTestClient, getSupabaseServiceRoleClient, TEST_USER_ID } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] || '';
const SUPABASE_KEY = import.meta.env['VITE_SUPABASE_KEY'] || '';

/** 触发器按标题丢掉、改回或拦下写入，见 `docker/sql/03-business-tables.sql` 第 14 节 */
@Entity({
  name: 'SilentWriteProbe',
  namespace: 'public',
  tableName: 'silent_write_probe',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class SilentWriteProbe extends EntityBase {
  declare title: string;
}

interface LogRow {
  readonly type: string;
  readonly entityId: string;
  /** 谁推的；数据库自己改的为 `null` */
  readonly clientId: string | null;
  readonly patch: Readonly<Record<string, unknown>> | null;
}

describe.skipIf(!SUPABASE_URL || !SUPABASE_KEY)('服务端写的推送日志，真客户端走一遍（US-250）', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const databases: AiaoRx[] = [];
  const written = { todos: [] as string[], silent_write_probe: [] as string[] };

  function openDatabase(
    entity: EntityType,
    vfs: 'MemoryAsyncVFS' | 'IDBBatchAtomicVFS',
    options: Partial<AiaoRxOptions>
  ) {
    const rx = new AiaoRx({
      dbName: `us250-${runId}-${databases.length}`,
      context: { userId: TEST_USER_ID },
      entities: [entity],
      sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } },
      ...options
    });
    databases.push(rx);
    rx.adapter('wa-sqlite', db => {
      return new AiaoRxAdapterWaSqlite(db, { vfs, async: true, worker: false, wasmPath: asyncWasmPath });
    });
    rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: createAuthenticatedTestClient() }));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    return rx;
  }

  /** 新建一条，交回它的 id */
  async function create(
    rx: AiaoRx,
    EntityClass: typeof Todo | typeof SilentWriteProbe,
    title: string
  ): Promise<string> {
    const row = rx.entityManager.instantiate(EntityClass as typeof Todo, { title });
    await row.save();
    written[EntityClass === Todo ? 'todos' : 'silent_write_probe'].push(row.id);
    return row.id;
  }

  /** 服务端给这几条记录写下的日志，按写下的次序 */
  async function logOf(ids: readonly string[]): Promise<LogRow[]> {
    const { data, error } = await getSupabaseServiceRoleClient()
      .from('rx_change')
      .select('type, entityId, clientId, patch')
      .in('entityId', ids)
      .order('id');
    if (error) throw error;
    return data;
  }

  /** 数据库里这几条的标题，按标题排 */
  async function remoteTitles(table: keyof typeof written, ids: readonly string[]): Promise<string[]> {
    const { data, error } = await getSupabaseServiceRoleClient().from(table).select('title').in('id', ids);
    if (error) throw error;
    return data.map(({ title }) => title as string).sort();
  }

  afterAll(async () => {
    const service = getSupabaseServiceRoleClient();
    try {
      for (const [table, ids] of Object.entries(written)) {
        // 标题以「拦下」开头的删不掉，先改名
        const renamed = await service.from(table).update({ title: '用完了' }).in('id', ids);
        const removed = await service.from(table).delete().in('id', ids);
        if (renamed.error ?? removed.error) throw renamed.error ?? removed.error;
      }
      const entityIds = Object.values(written).flat();
      for (const table of ['rx_change', 'rx_change_history']) {
        const { error } = await service.from(table).delete().in('entityId', entityIds);
        if (error) throw error;
      }
    } finally {
      for (const database of databases) await database.disconnectAll();
    }
  });

  it.each([
    ['编号是自动生成的', undefined],
    ['编号由应用指定、没有换', `us250-${runId}`]
  ])('AC#4：移除账户数据之后重新连接，写的全部入库，没有一条当成推过的（%s）', async (_, clientId) => {
    const identity = { scope: SUPABASE_URL, subject: TEST_USER_ID };
    const context = { userId: TEST_USER_ID, ...(clientId && { clientId }) };
    const rx = openDatabase(Todo, 'IDBBatchAtomicVFS', { identity, context });
    await rx.connect('wa-sqlite');
    const before = [await create(rx, Todo, '移除之前 1'), await create(rx, Todo, '移除之前 2')];
    const allPushed = { pushed: 2, rejected: 0, failed: 0, failures: [] };
    expect(await rx.syncManager.push()).toMatchObject(allPushed);
    await rx.disconnectAll();

    expect(await removeAiaoRxIdentityData({ identity, databases: [rx] })).toMatchObject({ status: 'removed' });
    await rx.connect('wa-sqlite');
    const after = [await create(rx, Todo, '移除之后 1'), await create(rx, Todo, '移除之后 2')];

    expect(await rx.syncManager.push()).toMatchObject(allPushed);
    expect(await remoteTitles('todos', [...before, ...after])).toEqual([
      ...['移除之前 1', '移除之前 2', '移除之后 1', '移除之后 2']
    ]);
    expect((await logOf(after)).map(({ type, entityId }) => [type, entityId])).toEqual(after.map(id => ['INSERT', id]));
  });

  it('AC#8：触发器丢掉、改回、拦下的写入都报被拒，本机换回数据库里的样子', async () => {
    const rx = openDatabase(SilentWriteProbe, 'MemoryAsyncVFS', {});
    await rx.connect('wa-sqlite');
    const repository = rx.entityManager.getRepository(SilentWriteProbe);
    const find = (id: string) => firstValueFrom(repository.get(id as SilentWriteProbe['id']));
    const [dropped, restored, blocked] = [
      await create(rx, SilentWriteProbe, '原来的 1'),
      await create(rx, SilentWriteProbe, '原来的 2'),
      await create(rx, SilentWriteProbe, '拦下删除')
    ];
    expect(await rx.syncManager.push()).toMatchObject({ pushed: 3, rejected: 0, failed: 0, failures: [] });

    const neverStored = await create(rx, SilentWriteProbe, '丢掉的新建');
    await Object.assign(await find(dropped), { title: '丢掉的修改' }).save();
    await Object.assign(await find(restored), { title: '改回原样' }).save();
    await (await find(blocked)).remove();
    const accepted = await create(rx, SilentWriteProbe, '照常的新建');
    expect(await rx.syncManager.push()).toMatchObject({ pushed: 1, rejected: 4, failed: 0, failures: [] });

    const refused = rx.syncState.snapshot.lastRejections.map(({ entityId, op, reason }) => [entityId, op, reason]);
    expect(refused).toHaveLength(4);
    expect(refused).toEqual(
      expect.arrayContaining([
        [neverStored, 'INSERT', 'denied'],
        [dropped, 'UPDATE', 'denied'],
        [restored, 'UPDATE', 'denied'],
        [blocked, 'DELETE', 'denied']
      ])
    );
    const kept = ['原来的 1', '原来的 2', '拦下删除', '照常的新建'];
    const all = [neverStored, dropped, restored, blocked, accepted];
    expect(await remoteTitles('silent_write_probe', all)).toEqual([...kept].sort());
    const local = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] } }));
    expect(local.map(({ title }) => title).sort()).toEqual([...kept].sort());
    // 改回原样的那条，触发器还是动了更新时间：这一点变化照记，不算推送方的
    const log = await logOf(all);
    expect(log.filter(({ type }) => type === 'INSERT').map(({ entityId }) => entityId)).toEqual([
      ...[dropped, restored, blocked, accepted]
    ]);
    expect(log.filter(({ type }) => type !== 'INSERT')).toEqual([
      { type: 'UPDATE', entityId: restored, clientId: null, patch: { updatedAt: expect.any(String) } }
    ]);

    expect(await rx.syncManager.push()).toMatchObject({ pushed: 0, rejected: 0, failed: 0, failures: [] });
  });
});
