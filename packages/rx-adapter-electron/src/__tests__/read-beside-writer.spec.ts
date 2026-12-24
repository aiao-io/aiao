/**
 * @fileoverview 另一个窗口占着写锁时，本窗口的读照样返回；写仍要拿写锁。
 *
 * @remarks
 * 两条连接都是真的 `node:sqlite`，开同一个库文件：一条由适配器持有，另一条直接发 `BEGIN IMMEDIATE;` 占住写锁。
 */

import {
  AiaoRx,
  ENTITY_LOCAL_CREATE_EVENT,
  SyncType,
  type AiaoRxEntityLocalCreatedEventData,
  type EntityType
} from '@aiao/rx';
import { MAX_BATCH_WAIT_MS } from '@aiao/rx-adapter-sqlite-core';
import type {
  DesktopHostChangeEventMessage,
  DesktopHostTransport,
  DesktopSqliteClient
} from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { AiaoRxAdapterElectron } from '../AiaoRxAdapterElectron.js';
import { ADAPTER_NAME } from '../electron-adapter.interface.js';
import {
  createElectronWorktreeAdapter,
  electronAdapterFactory,
  stopElectronTestHost
} from './electron-adapter-factory.js';

/** 读必须在这段时间里返回；撞写锁时宿主自己就要等满 5 秒。 */
const READ_DEADLINE_MS = 3_000;

const cleanups: Array<() => Promise<unknown> | unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

afterAll(() => stopElectronTestHost());

/** 变更通知先扣在传输层，放行之前适配器不会回查。 */
const gateChanges = (transport: DesktopHostTransport) => {
  const held: Array<() => void> = [];
  let open = false;
  const gated: DesktopHostTransport = {
    request: payload => transport.request(payload),
    subscribe: listener =>
      transport.subscribe(message => {
        if (open) listener(message);
        else held.push(() => listener(message));
      })
  };
  const release = (): void => {
    open = true;
    for (const deliver of held.splice(0)) deliver();
  };
  return { gated, release };
};

const uniqueDbName = (): string => `read-beside-writer-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const openDatabase = async (dbName = uniqueDbName(), entities: EntityType[] = [Todo]) => {
  const rx = new AiaoRx({ dbName, entities, sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None } });
  let releaseChanges = (): void => undefined;
  rx.adapter(ADAPTER_NAME, async db => {
    const { transport } = createElectronWorktreeAdapter(db).options;
    const { gated, release } = gateChanges(transport!);
    releaseChanges = release;
    return new AiaoRxAdapterElectron(db, { transport: gated, batchTimeout: 1 });
  });
  const adapter = await rx.connect(ADAPTER_NAME);
  cleanups.push(() => rx.disconnectAll());
  return { rx, adapter, releaseChanges: () => releaseChanges() };
};

/** 开第二条连接并占住写锁；用例结束时放开。 */
const holdWriteLock = async (rx: AiaoRx): Promise<DesktopSqliteClient> => {
  const writer = await electronAdapterFactory.createClient<DesktopSqliteClient>(rx.config.dbName);
  let holding = false;
  cleanups.push(async () => {
    if (holding) await writer.execute('ROLLBACK;');
    await writer.disconnect();
  });
  await writer.execute('BEGIN IMMEDIATE;');
  holding = true;
  const execute = writer.execute.bind(writer);
  writer.execute = async (sql, bindings) => {
    const result = await execute(sql, bindings);
    if (/^(COMMIT|ROLLBACK)/.test(sql)) holding = false;
    return result;
  };
  return writer;
};

const beforeDeadline = async <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('读等在写锁后面')), READ_DEADLINE_MS);
  });
  // 输掉的那次读要等写锁放开才有结果，报错不该变成未处理的拒绝
  work.catch(() => undefined);
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
};

const addTodo = async (adapter: AiaoRxAdapterElectron, title: string): Promise<Todo> => {
  const todo = new Todo();
  todo.title = title;
  await adapter.getRepository(Todo).create(todo);
  return todo;
};

const titlesOf = async (adapter: AiaoRxAdapterElectron): Promise<string[]> => {
  const rows = await adapter.getRepository(Todo).find({ where: { combinator: 'and', rules: [] } });
  return rows.map(row => row.title).sort();
};

describe('另一条连接占着写锁', () => {
  it('仓库读马上返回，读到的是已提交的数据', async () => {
    const { rx, adapter } = await openDatabase();
    const todo = await addTodo(adapter, 'committed');
    const writer = await holdWriteLock(rx);
    await writer.execute(`UPDATE "public$todos" SET title = 'uncommitted'`);

    await expect(beforeDeadline(titlesOf(adapter))).resolves.toEqual(['committed']);
    await expect(beforeDeadline(adapter.getRepository(Todo).get(todo.id))).resolves.toMatchObject({ id: todo.id });
    await expect(
      beforeDeadline(adapter.getRepository(Todo).count({ where: { combinator: 'and', rules: [] } }))
    ).resolves.toBe(1);

    await writer.execute('COMMIT;');
    await expect(titlesOf(adapter)).resolves.toEqual(['uncommitted']);
  });

  it('readQuery 与 getMetadataByIds 马上返回', async () => {
    const { rx, adapter } = await openDatabase();
    const todo = await addTodo(adapter, 'committed');
    await holdWriteLock(rx);

    const result = await beforeDeadline(adapter.readQuery('SELECT title FROM "public$todos"'));
    expect(result.results[0].rows).toEqual([['committed']]);
    const metadata = await beforeDeadline(firstValueFrom(adapter.getMetadataByIds('Todo', [todo.id])));
    expect([...metadata.keys()]).toEqual([todo.id]);
  });

  it('写入之后的变更回查不等写锁，实体事件照常派发', async () => {
    const { rx, adapter, releaseChanges } = await openDatabase();
    const created = new Promise<AiaoRxEntityLocalCreatedEventData>(resolve => {
      rx.addEventListener(ENTITY_LOCAL_CREATE_EVENT, event => {
        const change = event.entities.find(item => item.entity === 'Todo');
        if (change) resolve(change);
      });
    });
    const todo = await addTodo(adapter, 'committed');
    await holdWriteLock(rx);
    releaseChanges();

    await expect(beforeDeadline(created)).resolves.toMatchObject({ id: todo.id, type: 'INSERT' });
  });

  it('写仍要拿写锁：对方放开之前不落库，放开之后完成', async () => {
    const { rx, adapter } = await openDatabase();
    const writer = await holdWriteLock(rx);

    let settled = false;
    const saving = addTodo(adapter, 'waiting').finally(() => (settled = true));
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(settled).toBe(false);
    const seen = await writer.execute('SELECT count(*) FROM "public$todos"');
    expect(seen.results[0].rows).toEqual([[0]]);

    await writer.execute('COMMIT;');
    await saving;
    await expect(titlesOf(adapter)).resolves.toEqual(['waiting']);
  });
});

describe('宿主把变更事件转发给另一个窗口', () => {
  it('收到就重查，读到的是新数据：事件不早于提交', async () => {
    const dbName = uniqueDbName();
    const { rx, adapter: writer } = await openDatabase(dbName);
    const { adapter: reader } = await openDatabase(dbName);
    expect(reader.databaseName).toBe(writer.databaseName);
    const countTodos = () => reader.getRepository(Todo).count({ where: { combinator: 'and', rules: [] } });
    const counts: number[] = [];
    // 测试宿主把每条事件发给所有订阅者，等同于主进程把 postChange 收到的事件转发出去
    const stop = createElectronWorktreeAdapter(rx).options.transport!.subscribe(message => {
      const { event } = message as DesktopHostChangeEventMessage;
      if (event.tableName === 'rx$rx_change') void countTodos().then(count => counts.push(count));
    });
    cleanups.push(stop);

    await writer.transaction(async executor => {
      // 同一个进程里有两个实例登记了 Todo，要由写入的那个实例来建
      await executor.getRepository(Todo).create(rx.entityManager.instantiate(Todo, { title: 'forwarded' }));
      // 最后一次写入到提交之间还有别的等待，比派发的最长等待更久
      await new Promise(resolve => setTimeout(resolve, MAX_BATCH_WAIT_MS * 2));
    });

    await expect.poll(() => counts.length, { timeout: READ_DEADLINE_MS }).toBeGreaterThan(0);
    expect(counts).toEqual(counts.map(() => 1));
  });
});

describe('同一条连接', () => {
  it('写事务失败整体回滚，之后的读看不到其中任何一行', async () => {
    const { adapter } = await openDatabase();

    const failing = adapter.transaction(async executor => {
      const todo = new Todo();
      todo.title = 'half';
      await executor.getRepository(Todo).create(todo);
      throw new Error('stop');
    });

    await expect(failing).rejects.toThrow('stop');
    await expect(titlesOf(adapter)).resolves.toEqual([]);
  });

  it('事务进行中时外部的读排在它后面，看不到未提交的数据', async () => {
    const { adapter } = await openDatabase();
    const order: string[] = [];
    let reading: Promise<string[]> | undefined;

    await adapter.transaction(async executor => {
      const todo = new Todo();
      todo.title = 'inside';
      await executor.getRepository(Todo).create(todo);
      reading = titlesOf(adapter).finally(() => order.push('read'));
      await new Promise(resolve => setTimeout(resolve, 50));
      order.push('body');
      await executor.query(`UPDATE "public$todos" SET title = 'final'`);
    });

    // 读到的是提交之后的标题：排在事务后面，而不是插进来看见 'inside'
    await expect(reading).resolves.toEqual(['final']);
    expect(order).toEqual(['body', 'read']);
  });

  it('读事务里误写了数据：后面出错时整体回滚，不留半笔', async () => {
    const { adapter } = await openDatabase();

    const failing = adapter.runInReadTransaction(async executor => {
      await executor.query(`INSERT INTO "public$todos" (id, title, completed, "createdAt", "updatedAt")
        VALUES ('00000000-0000-4000-8000-000000000001', 'stray', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`);
      throw new Error('stop');
    });

    await expect(failing).rejects.toThrow('stop');
    await expect(titlesOf(adapter)).resolves.toEqual([]);
  });
});
