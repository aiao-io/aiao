/**
 * @fileoverview PGlite 用 IndexedDB 存储时，同步的一批已经提交、却没写进 IndexedDB（`DURABILITY_LOST`）。
 *
 * 行、游标与回执都在库里，所以结果、撤销边界与待推计数按已提交结算；重试既不重发，也不漏。
 */
import {
  AiaoRx,
  AiaoRxPartialSyncError,
  Entity,
  ENTITY_STATIC_TYPES,
  EntityBase,
  PropertyType,
  SyncType,
  type PullResult,
  type RemoteChange,
  type UUID
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import type { Observable } from 'rxjs';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { pgliteIdbDatabaseName } from '../backup/pglite-restore-fs.js';
import { exhaustQuota } from './quota-fixture.js';
import {
  applied,
  newScript,
  rejected,
  SCRIPTED_REMOTE_ADAPTER,
  ScriptedRemote,
  type RemoteScript
} from './scripted-remote-fixture.js';

@Entity({ name: 'SyncNote', properties: [{ name: 'text', type: PropertyType.string }] })
class SyncNote extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare text: string;
}

@Entity({ name: 'SyncTag', properties: [{ name: 'text', type: PropertyType.string }] })
class SyncTag extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare text: string;
}

interface Synced {
  readonly rx: AiaoRx;
  readonly script: RemoteScript;
  /** 从此刻起写不进 IndexedDB */
  exhaust(): void;
  restore(): void;
  /** 远端每交回一页变更之后调用：远端往返已经结束，本地事务还没开始 */
  onPulled: ((page: number) => void) | undefined;
}

const everything = { where: { combinator: 'and', rules: [] } } as const;
const instances: AiaoRx[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

const open = async (script: RemoteScript = newScript(), dbName = `sync-${crypto.randomUUID()}`): Promise<Synced> => {
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'tester', clientId: 'me' },
    entities: [SyncNote, SyncTag],
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
  });
  let quota: ReturnType<typeof exhaustQuota> | undefined;
  let pages = 0;
  const synced: Synced = {
    rx,
    script,
    exhaust: () => void (quota ??= exhaustQuota({ storage: pgliteIdbDatabaseName(rx.config.dbName) })),
    restore: () => {
      quota?.restore();
      quota = undefined;
    },
    onPulled: undefined
  };
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'idb' }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => {
    const remote = new ScriptedRemote(db, script);
    const pullChanges = remote.pullChanges.bind(remote);
    remote.pullChanges = async (...args) => {
      const changes = await pullChanges(...args);
      if (changes.length > 0) synced.onPulled?.(++pages);
      return changes;
    };
    return remote;
  });
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginHistory);
  instances.push(rx);
  await rx.connect('pglite');
  await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  return synced;
};

/** 别的客户端推到远端的一条新建 */
const remoteInsert = (id: number, entity: string, text: string): RemoteChange => {
  const entityId = crypto.randomUUID();
  const now = new Date();
  return {
    id,
    namespace: 'public',
    entity,
    entityId,
    branchId: 'main',
    type: 'INSERT',
    clientId: 'other',
    createdAt: now,
    updatedAt: now,
    transactionId: null,
    localId: id,
    patch: { id: entityId, text, createdAt: now, updatedAt: now },
    inversePatch: null
  } as unknown as RemoteChange;
};

const latest = <T>(stream$: Observable<T>): (() => T | undefined) => {
  let value: T | undefined;
  const subscription = stream$.subscribe(next => (value = next));
  onTestFinished(() => subscription.unsubscribe());
  return () => value;
};

const textsOf = async (rx: AiaoRx, EntityType: typeof SyncNote | typeof SyncTag): Promise<string[]> => {
  const adapter = await rx.getAdapter('pglite');
  const rows = await adapter.getRepository(EntityType as typeof SyncNote).find(everything);
  return rows.map(row => row.text).sort();
};

const sentIds = (script: RemoteScript): number[] => script.calls.flatMap(call => call.changes.map(change => change.id));

const rejectionOf = (operation: Promise<unknown>): Promise<unknown> =>
  operation.then(
    () => expect.unreachable('预期失败，却成功了'),
    (error: unknown) => error
  );

/** 写一条本地变更，等它进撤销列表；返回撤销项数 */
const withUndoableNote = async ({ rx }: Synced): Promise<() => number | undefined> => {
  const undoCount = latest(rx.versionManager.history().undoCount$);
  await new SyncNote({ text: 'mine' }).save();
  await vi.waitFor(() => expect(undoCount()).toBe(1));
  return undoCount;
};

/** 部分完成，原因是没写进持久存储 */
const expectPartial = (error: unknown, progress: Partial<PullResult>): void => {
  expect(error).toBeInstanceOf(AiaoRxPartialSyncError);
  const { cause, result } = error as AiaoRxPartialSyncError<PullResult>;
  expect(cause).toMatchObject({ code: 'DURABILITY_LOST' });
  expect(result).toMatchObject({ persistedProgress: true, historyInvalidated: true, ...progress });
};

describe('推送：远端已经收下，回执提交了却没写进 IndexedDB', () => {
  it('按已提交结算：被拒清单照报，待推归零，不能再撤销；重试不重发', async () => {
    const db = await open(newScript(change => (change.entity === 'SyncTag' ? rejected(change) : applied(change))));
    const { rx, script } = db;
    const undoCount = await withUndoableNote(db);
    await new SyncTag({ text: 'refused' }).save();
    const pushable = latest(rx.versionManager.pushableCount$);
    await vi.waitFor(() => expect(pushable()).toBe(2));
    script.beforeReply = async () => db.exhaust();

    const result = await rx.syncManager.push();

    expect(result).toMatchObject({ pushed: 1, rejected: 1, failed: 0 });
    expect(result.failures.map(({ error }) => (error as { code?: string }).code)).toContain('DURABILITY_LOST');
    expect(rx.syncState.snapshot.lastRejections).toHaveLength(1);
    await vi.waitFor(() => expect({ pushable: pushable(), undo: undoCount() }).toEqual({ pushable: 0, undo: 0 }));

    script.beforeReply = undefined;
    db.restore();
    const sent = sentIds(script);
    expect(await rx.syncManager.push()).toMatchObject({ pushed: 0, rejected: 0, failed: 0, failures: [] });
    expect(sentIds(script)).toEqual(sent);
    expect(await textsOf(rx, SyncTag)).toEqual([]);
  });

  it('单仓推送：同一口径，错误仍是 DURABILITY_LOST', async () => {
    const db = await open();
    const undoCount = await withUndoableNote(db);
    const pushable = latest(db.rx.versionManager.pushableCount$);
    db.script.beforeReply = async () => db.exhaust();

    const error = await rejectionOf(db.rx.syncManager.pushRepository('public', 'SyncNote'));

    db.script.beforeReply = undefined;
    db.restore();
    expect(error).toBeInstanceOf(AiaoRxPartialSyncError);
    expect(error).toMatchObject({ cause: { code: 'DURABILITY_LOST' }, result: { pushed: 1, failed: 0 } });
    await vi.waitFor(() => expect({ pushable: pushable(), undo: undoCount() }).toEqual({ pushable: 0, undo: 0 }));
    expect(await db.rx.syncManager.pushRepository('public', 'SyncNote')).toMatchObject({ pushed: 0, success: true });
    expect(sentIds(db.script)).toHaveLength(1);
  });

  it('一直写不进去：不往远端发，免得记不下回执、每次重试都重发', async () => {
    const db = await open();
    await new SyncNote({ text: 'before' }).save();
    await db.rx.syncManager.push();
    db.script.calls.length = 0;
    db.exhaust();
    expect(await rejectionOf(new SyncNote({ text: 'mine' }).save())).toMatchObject({ code: 'DURABILITY_LOST' });

    const outcome = await db.rx.syncManager.push().then(
      result => result.failures.map(({ error }) => error),
      (error: unknown) => [error]
    );

    expect(outcome).toEqual([expect.objectContaining({ code: 'STORAGE_NOT_WRITABLE' })]);
    expect(sentIds(db.script)).toEqual([]);
    db.restore();
    expect(await db.rx.syncManager.push()).toMatchObject({ pushed: 1, failures: [] });
    expect(sentIds(db.script)).toHaveLength(1);
  });
});

describe('拉取：这一批提交了，却没写进 IndexedDB', () => {
  it('整库拉取：抛部分完成、带上这一批，撤销边界推进；重试不再重放', async () => {
    const db = await open();
    const { rx, script } = db;
    const undoCount = await withUndoableNote(db);
    script.log.push(remoteInsert(101, 'SyncNote', 'theirs'), remoteInsert(102, 'SyncTag', 'tag'));
    db.onPulled = () => db.exhaust();

    const error = await rejectionOf(rx.syncManager.pull());

    expectPartial(error, { pulled: 2, applied: 2 });
    await vi.waitFor(() => expect(undoCount()).toBe(0));
    db.onPulled = undefined;
    db.restore();
    expect(await rx.syncManager.pull()).toMatchObject({ pulled: 0, applied: 0, failures: [] });
    expect(await textsOf(rx, SyncNote)).toEqual(['mine', 'theirs']);
    expect(await textsOf(rx, SyncTag)).toEqual(['tag']);
  });

  it('拉到排空时第二轮没写进去：两轮都算，剩下的重试时接着拉', async () => {
    const db = await open();
    const { rx, script } = db;
    script.log.push(...[101, 102, 103].map(id => remoteInsert(id, 'SyncNote', `r${id}`)));
    db.onPulled = page => page === 2 && db.exhaust();

    const error = await rejectionOf(rx.syncManager.pull({ fetchAll: true, limit: 1 }));

    expectPartial(error, { applied: 2, hasMore: true });
    db.onPulled = undefined;
    db.restore();
    expect(await rx.syncManager.pull({ fetchAll: true, limit: 1 })).toMatchObject({ applied: 1, hasMore: false });
    expect(await textsOf(rx, SyncNote)).toEqual(['r101', 'r102', 'r103']);
  });

  it('单仓拉取：同一口径', async () => {
    const db = await open();
    const undoCount = await withUndoableNote(db);
    db.script.log.push(remoteInsert(101, 'SyncNote', 'theirs'));
    db.onPulled = () => db.exhaust();

    const error = await rejectionOf(db.rx.syncManager.pullRepository('public', 'SyncNote'));

    expectPartial(error, { pulled: 1, applied: 1 });
    await vi.waitFor(() => expect(undoCount()).toBe(0));
    db.onPulled = undefined;
    db.restore();
    expect(await db.rx.syncManager.pullRepository('public', 'SyncNote')).toMatchObject({ applied: 0 });
  });
});

describe('没写进 IndexedDB 就刷新', () => {
  it('行与游标一起丢，重新拉取补得回来', async () => {
    const script = newScript();
    const dbName = `sync-${crypto.randomUUID()}`;
    const db = await open(script, dbName);
    script.log.push(remoteInsert(101, 'SyncNote', 'theirs'));
    db.onPulled = () => db.exhaust();
    await rejectionOf(db.rx.syncManager.pull());
    instances.splice(instances.indexOf(db.rx), 1);
    await db.rx.disconnectAll().catch(() => undefined);
    db.restore();

    const reopened = await open(script, dbName);

    expect(await textsOf(reopened.rx, SyncNote)).toEqual([]);
    expect(await reopened.rx.syncManager.pull()).toMatchObject({ applied: 1 });
    expect(await textsOf(reopened.rx, SyncNote)).toEqual(['theirs']);
  });
});
