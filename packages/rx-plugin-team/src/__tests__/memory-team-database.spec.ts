/**
 * US-334 AC#12：`./testing` 的内存库装上扩展——扩展状态与平台状态在同一份事务副本里，一起提交、一起丢弃；检查与推导钩子拿到的
 * 应用存储是冻结的；`lockLog` 记下每个事务依次拿到的锁；`serialize` 让并发的事务排队。
 */
import type { TeamHookReads } from '../server/extension.js';
import type { TeamAppMode } from '../server/pull-store.js';
import { MemoryTeamDatabase, type MemoryTeamExtension } from '../testing/memory-team-database.js';
import { rootCommit } from './commit-fixtures.js';
import { deskMemory, deskRules, type DeskState, type DeskTx } from './extension-fixtures.js';
import { admin, author, merger, PriceDesk, prices, priceSchema, priceUnit, reviewer } from './pull-fixtures.js';

/** 应用自己的状态：一张笔记表。 */
interface Notes {
  notes: string[];
}

/** 应用在一个事务里的存储：读写这份副本，读模式下副本是冻结的。 */
class NotesTx {
  readonly #draft: Notes;
  readonly mode: TeamAppMode;
  readonly reads: TeamHookReads;

  constructor(draft: Notes, reads: TeamHookReads, mode: TeamAppMode) {
    this.#draft = draft;
    this.reads = reads;
    this.mode = mode;
  }

  add(note: string): void {
    this.#draft.notes.push(note);
  }

  list(): readonly string[] {
    return this.#draft.notes;
  }
}

const notes: MemoryTeamExtension<NotesTx, Notes> = {
  state: { notes: [] },
  attach: (draft, reads, mode) => new NotesTx(draft, reads, mode)
};

const pull = {
  pullId: 'p1',
  sourceRef: 'tasks/t',
  title: 't',
  authorId: author,
  state: 'open' as const,
  revision: 1,
  candidateId: null,
  mergeCommitId: null,
  mergedBy: null,
  autoMerge: null,
  createdAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z'
};

describe('MemoryTeamDatabase：扩展状态随事务提交与回滚', () => {
  it('扩展的写与平台的写一起提交；状态的初值是扩展给的副本', async () => {
    const database = new MemoryTeamDatabase<NotesTx, Notes>({ extension: notes });
    expect(database.state.extension).toEqual({ notes: [] });
    await database.transaction(async (store, app) => {
      app.write().add('first');
      await store.insertPull(prices, pull);
    });
    expect(database.state.extension.notes).toEqual(['first']);
    expect(notes.state.notes).toEqual([]);
    expect(database.state.pulls['acme|prices|p1']).toMatchObject({ pullId: 'p1' });
  });

  it('事务体抛错或失败注入：扩展的写与平台的写一起丢弃', async () => {
    const database = new MemoryTeamDatabase<NotesTx, Notes>({ extension: notes });
    const before = structuredClone(database.state);
    await expect(
      database.transaction(async (store, app) => {
        app.write().add('lost');
        await store.insertPull(prices, pull);
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    database.failOn('readPull');
    await expect(
      database.transaction(async (store, app) => {
        app.write().add('lost');
        await store.readPull(prices, 'p1', false);
      })
    ).rejects.toThrow('injected failure in readPull');
    expect(database.state).toEqual(before);
  });

  it('读模式交出冻结的副本：看得到本事务先前的写，自己写即抛 TypeError；钩子的平台读法也受失败注入', async () => {
    const database = new MemoryTeamDatabase<NotesTx, Notes>({ extension: notes });
    const seen = await database.transaction(async (_store, app) => {
      app.write().add('written');
      const view = app.read();
      expect(view.mode).toBe('read');
      expect(() => view.add('sneaky')).toThrow(TypeError);
      return view.list();
    });
    expect(seen).toEqual(['written']);
    database.failOn('readTrunk');
    await expect(database.transaction(async (_store, app) => app.read().reads.readTrunk(prices))).rejects.toThrow(
      'injected failure in readTrunk'
    );
  });

  it('不装扩展：应用存储是 undefined，状态里扩展为 undefined', async () => {
    const database = new MemoryTeamDatabase();
    expect(database.state.extension).toBeUndefined();
    expect(await database.transaction(async (_store, app) => [app.read(), app.write()])).toEqual([
      undefined,
      undefined
    ]);
  });
});

describe('MemoryTeamDatabase：lockLog 与 serialize', () => {
  it('上传：成员行、引用；建根时再加分区的根', async () => {
    const desk = new PriceDesk();
    await desk.upload(author, 'main', null, [rootCommit('root')]);
    expect(desk.database.lockLog.at(-1)).toEqual([
      { lock: 'member', key: author },
      { lock: 'ref', key: 'main' },
      { lock: 'root', key: 'acme|prices' }
    ]);
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    expect(desk.database.lockLog.at(-1)).toEqual([
      { lock: 'member', key: author },
      { lock: 'ref', key: 'tasks/t' }
    ]);
  });

  it('合并：团队行、调用者、PR 行、审核者、两条引用（按名字排序）', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const created = await desk.create(author, 'tasks/t');
    await desk.candidate(author, created.pullId);
    await desk.approve(reviewer, created.pullId);
    await desk.merge(merger, created.pullId);
    expect(desk.database.lockLog.at(-1)).toEqual([
      { lock: 'team', key: 'acme' },
      { lock: 'member', key: merger },
      { lock: 'pull', key: created.pullId },
      { lock: 'member', key: reviewer },
      { lock: 'ref', key: 'main' },
      { lock: 'ref', key: 'tasks/t' }
    ]);
  });

  it('serialize：并发的第二个事务等第一个提交之后才开始，看得到它的写', async () => {
    const run = async (database: MemoryTeamDatabase) => {
      const { promise: gate, resolve: open } = Promise.withResolvers<void>();
      const first = database.transaction(async store => {
        await gate;
        await store.insertPull(prices, pull);
      });
      const second = database.transaction(store => store.readPull(prices, 'p1', false));
      open();
      await first;
      return second;
    };
    expect(await run(new MemoryTeamDatabase())).toBeNull();
    expect(await run(new MemoryTeamDatabase({ serialize: true }))).toMatchObject({ pullId: 'p1' });
  });

  it('serialize：同一操作 ID 的两个请求同时到达，只执行一次（afterCommand 一次），两个响应相同', async () => {
    const twice = async (serialize: boolean) => {
      const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory, serialize });
      const plain = new PriceDesk(prices, database);
      await plain.register(admin, priceSchema);
      await plain.upload(author, 'main', null, [rootCommit('root')]);
      await plain.task(author, 't', [priceUnit('insert', 't', { id: 't', sku: 't', amount: 1 })]);
      // 建 PR 之前的检查让出一次事件循环：两个请求的事务真的交错
      const slow = { ...deskRules(), beforeOpenPull: () => new Promise<void>(resolve => setTimeout(resolve, 10)) };
      const desk = new PriceDesk(prices, database, slow);
      const options = { operationId: 'op-twice', meta: { ticket: 'T' } };
      const results = await Promise.all([
        desk.create(author, 'tasks/t', options),
        desk.create(author, 'tasks/t', options)
      ]);
      return { results, log: database.state.extension.log, pulls: Object.keys(database.state.pulls) };
    };
    const serialized = await twice(true);
    expect(serialized.results[1]).toEqual(serialized.results[0]);
    expect(serialized.log).toEqual(['create:op-twice']);
    expect(serialized.pulls).toHaveLength(1);
    // 不排队时两个事务都看不到对方的回执，各建一个 PR，后提交的副本覆盖先提交的：这正是 serialize 要排除的
    const raced = await twice(false);
    expect(raced.results[1].pullId).not.toBe(raced.results[0].pullId);
  });
});
