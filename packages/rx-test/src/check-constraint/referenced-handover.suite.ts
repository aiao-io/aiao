/**
 * @fileoverview 被外键引用着的唯一值换手，下级跟着改、被清空、不让改的各种样子：写进去的要与改的那一台一样，
 * 写不对的整批拒绝、一行不动；变更日志里没有平台用过的临时值。
 *
 * 由 `unique-write-order.suite.ts` 一起跑。
 */

import {
  AiaoRxChange,
  AiaoRxUniqueHandoverError,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  getAiaoRxChangeKey,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  type AiaoRx,
  type AiaoRxEntityId,
  type EntityBase,
  type EntityType,
  type IAiaoRxChange,
  type IRepository,
  type LocalAiaoRxAdapter,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import {
  HandoverBox,
  HandoverDepot,
  HandoverDept,
  HandoverGoods,
  HandoverKid,
  HandoverLine,
  HandoverLock,
  HandoverNil,
  HandoverNode,
  HandoverOrder,
  HandoverPlug,
  HandoverRemark,
  HandoverRoom,
  HandoverRoster,
  HandoverSticker,
  HandoverTag,
  HandoverVan,
  referencedHandoverFixtures
} from './referenced-handover.fixtures.js';
import type { CheckConstraintSuiteFactory, CheckConstraintSuiteVersionManager } from './types.js';

type Values = Record<string, unknown>;
/** 一次实体事件里带的几行 */
type EventRows = readonly { entity: string; id: AiaoRxEntityId; patch: Values | null }[];
/** 名字 → 哪个实体、哪几列 */
type Rows = Readonly<Record<string, readonly [EntityType, Values]>>;
/** 一步修改：改几列、删掉（`null`），或新建一行 */
type Edit = readonly [name: string, values: Values | null] | readonly [name: string, Type: EntityType, values: Values];

interface Scenario {
  readonly title: string;
  readonly rows: Rows;
  /** 逐步保存；级联改动由数据库做，最后的样子就是标准答案 */
  readonly edits: readonly Edit[];
  /** 切回主线、再切过去（与合并），哪一趟要拒绝；默认都写得成 */
  readonly refused?: readonly ('back' | 'forth')[];
  /** 照普通次序可能就写对了：级联与写入各记一条日志，不合并 */
  readonly logsCascades?: boolean;
}

const at = (site: string | null, slot: string | null): Values => ({ site, slot });
const line = (code: string | null, number: number | null): Values => ({ code, number });

const SCENARIOS: readonly Scenario[] = [
  {
    title: '自引用的编号接力，各自挂着的上级不变（1）',
    rows: {
      a: [HandoverDept, { code: 'A', parentCode: null }],
      b: [HandoverDept, { code: 'B', parentCode: 'A' }],
      x: [HandoverDept, { code: 'X', parentCode: null }]
    },
    edits: [
      ['a', { parentCode: 'X' }],
      ['x', { code: 'tmp' }],
      ['b', { parentCode: null }],
      ['b', { code: 'B2' }],
      ['x', { code: 'B' }],
      ['a', { code: 'X' }]
    ]
  },
  {
    title: '标签换到别的房间，原来的房间改号（4a）',
    rows: { r1: [HandoverRoom, at('S', 'x')], r2: [HandoverRoom, at('S', 'y')], t: [HandoverTag, at('S', 'x')] },
    edits: [
      ['t', { slot: 'y' }],
      ['r1', { slot: 'z' }]
    ]
  },
  {
    title: '插座换到别的房间，原来的房间改号，再装一个新的（4b）',
    rows: { r1: [HandoverRoom, at('S', 'z')], r3: [HandoverRoom, at('S', 'y')], p6: [HandoverPlug, at('S', 'z')] },
    edits: [
      ['p6', { slot: 'y' }],
      ['r1', { slot: 'w' }],
      ['p12', HandoverPlug, at('S', 'w')]
    ]
  },
  {
    title: '订单行与备注各自换地方，三层都对得上（planning-M2）',
    rows: {
      p1: [HandoverOrder, { code: 't' }],
      p2: [HandoverOrder, { code: 'q' }],
      p3: [HandoverOrder, { code: 'r' }],
      m1: [HandoverLine, line('q', 3)],
      m2: [HandoverLine, line('r', 3)],
      c2: [HandoverRemark, line(null, null)]
    },
    edits: [
      ['c2', line('r', 3)],
      ['m1', { code: 't' }],
      ['p2', { code: 's' }],
      ['m2', { code: 's' }]
    ]
  },
  {
    title: '两间房互换，跟着改的、清空的、不在这一批里的（3）',
    rows: {
      a: [HandoverRoom, at('S', '1')],
      b: [HandoverRoom, at('S', '2')],
      stays: [HandoverGoods, at('S', '1')],
      returns: [HandoverGoods, at('S', '1')],
      tag: [HandoverTag, at('S', '2')]
    },
    edits: [
      ['a', { slot: 'tmp' }],
      ['b', { slot: '1' }],
      ['a', { slot: '2' }],
      ['returns', { slot: '1' }],
      ['fresh', HandoverGoods, at('S', '2')]
    ]
  },
  {
    title: '两张订单互换编号，下面两层都跟着',
    rows: {
      a: [HandoverOrder, { code: 'A' }],
      b: [HandoverOrder, { code: 'B' }],
      la: [HandoverLine, line('A', 1)],
      lb: [HandoverLine, line('B', 1)],
      ra: [HandoverRemark, line('A', 1)],
      rb: [HandoverRemark, line('B', 1)]
    },
    edits: [
      ['a', { code: 'tmp' }],
      ['b', { code: 'A' }],
      ['a', { code: 'B' }],
      ['ra', line('A', 1)]
    ]
  },
  {
    title: '挂着就不让改号的，先摘下、换完再挂上',
    rows: {
      a: [HandoverRoom, at('S', '1')],
      b: [HandoverRoom, at('S', '2')],
      k: [HandoverLock, at('S', '1')]
    },
    edits: [
      ['k', at(null, null)],
      ['a', { slot: 'tmp' }],
      ['b', { slot: '1' }],
      ['a', { slot: '2' }],
      ['k', at('S', '1')]
    ]
  },
  {
    title: '与编号无关的 CHECK 不妨碍互换（5a）',
    rows: {
      a: [HandoverDepot, { code: 'A', email: 'a@x', phone: null }],
      b: [HandoverDepot, { code: 'B', email: 'b@x', phone: null }],
      van: [HandoverVan, { code: 'A' }]
    },
    edits: [
      ['a', { code: 'tmp' }],
      ['b', { code: 'A' }],
      ['a', { code: 'B' }]
    ]
  },
  {
    title: '同一条 CHECK 管着的几列一起换（5b）',
    rows: {
      a: [HandoverRoster, { line: 'L', shift: 'day', crew: 1 }],
      b: [HandoverRoster, { line: 'L', shift: 'night', crew: 9 }]
    },
    edits: [
      ['b', { line: 'tmp' }],
      ['a', { shift: 'night', crew: 9 }],
      ['b', { line: 'L', shift: 'day', crew: 1 }]
    ]
  },
  {
    title: '自引用的部门互换编号：不写成自己的上级（planning-M4）',
    rows: { a: [HandoverDept, { code: 'A', parentCode: null }], b: [HandoverDept, { code: 'B', parentCode: null }] },
    edits: [
      ['b', { parentCode: 'A' }],
      ['a', { code: 'tmp' }],
      ['b', { code: 'A' }],
      ['a', { code: 'B' }]
    ],
    refused: ['back', 'forth']
  },
  {
    title: '下级接手旧上级的编号、旧上级删掉：贴纸不跟着没了（7）',
    rows: {
      a: [HandoverNode, { code: '1', parentId: null }],
      b: [HandoverNode, { code: '2', parentId: 'a' }],
      t: [HandoverSticker, { code: '1' }]
    },
    edits: [
      ['t', { code: null }],
      ['a', { code: 'old' }],
      ['b', { code: '1', parentId: null }],
      ['t', { code: '1' }],
      ['a', null]
    ],
    refused: ['forth']
  },
  {
    title: '临时值不占另一条被引用的键里的列（writers-M3）',
    rows: {
      a: [HandoverBox, { kind: 'k1', slot: 's', region: 'x' }],
      b: [HandoverBox, { kind: 'k2', slot: 's', region: 'y' }],
      kid: [HandoverKid, { kind: 'k1', slot: 's' }],
      na: [HandoverNil, { slot: 's', region: 'x' }],
      nb: [HandoverNil, { slot: 's', region: 'y' }]
    },
    edits: [
      ['a', { kind: 'k3' }],
      ['b', { kind: 'k1' }],
      ['a', { kind: 'k2' }]
    ],
    refused: ['back', 'forth']
  },
  {
    title: '房间接力改号，跟着的东西不挂到中途占过那个号的房间下面',
    rows: {
      a: [HandoverRoom, at('S', '1')],
      b: [HandoverRoom, at('S', '2')],
      goods: [HandoverGoods, at('S', '1')],
      moved: [HandoverGoods, at('S', '2')]
    },
    edits: [
      ['b', { slot: '3' }],
      ['a', { slot: '2' }],
      ['moved', { slot: '2' }]
    ],
    logsCascades: true
  },
  {
    title: '房间接力改号，挂着就不让改号的先摘下、改完再挂上',
    rows: {
      a: [HandoverRoom, at('S', '1')],
      b: [HandoverRoom, at('S', '2')],
      ka: [HandoverLock, at('S', '1')],
      kb: [HandoverLock, at('S', '2')]
    },
    edits: [
      ['ka', at(null, null)],
      ['kb', at(null, null)],
      ['b', { slot: '3' }],
      ['a', { slot: '2' }],
      ['ka', at('S', '2')],
      ['kb', at('S', '3')]
    ]
  },
  {
    title: '旧上级删掉、别人接手它的编号：贴纸留在原来的编号',
    rows: {
      a: [HandoverNode, { code: '1', parentId: null }],
      c: [HandoverNode, { code: '2', parentId: null }],
      t: [HandoverSticker, { code: '1' }]
    },
    edits: [
      ['t', { code: null }],
      ['a', null],
      ['c', { code: '1' }],
      ['t', { code: '1' }]
    ]
  },
  {
    title: '部门改编号，旧编号给了它的上级：不写成自己的上级',
    rows: { x: [HandoverDept, { code: 'X', parentCode: null }], y: [HandoverDept, { code: 'Y', parentCode: 'X' }] },
    edits: [
      ['y', { code: 'Z' }],
      ['x', { code: 'Y' }]
    ],
    refused: ['forth']
  }
];

/** 拉来的一批：服务端的级联改动不在里面 */
interface PulledScenario {
  readonly title: string;
  readonly rows: Rows;
  /** `null` 是删掉 */
  readonly batch: Readonly<Record<string, Values | null>>;
  /** 写成什么样；拒绝时不给 */
  readonly expected?: Readonly<Record<string, Values>>;
}

const PULLED: readonly PulledScenario[] = [
  {
    title: '不让改号的那一行自己先挪走，这台设备上跟着它的备注不断开（2）',
    rows: {
      p1: [HandoverRoom, at('S', 'a')],
      p2: [HandoverRoom, at('S', 'z')],
      k: [HandoverLock, at('S', 'a')],
      local: [HandoverGoods, at('S', 'a')]
    },
    batch: { k: { slot: 'z' }, p1: { slot: 'b' } },
    expected: { p1: at('S', 'b'), p2: at('S', 'z'), k: at('S', 'z'), local: at('S', 'b') }
  },
  {
    title: '订单改名，行号往后挪一位（planning-M1）',
    rows: {
      order: [HandoverOrder, { code: 'N1' }],
      l1: [HandoverLine, line('N1', 1)],
      l2: [HandoverLine, line('N1', 2)],
      l3: [HandoverLine, line('N1', 3)]
    },
    batch: { l1: line('N9', 2), l2: line('N9', 3), l3: line('N9', 4), order: { code: 'N9' } },
    expected: { order: { code: 'N9' }, l1: line('N9', 2), l2: line('N9', 3), l3: line('N9', 4) }
  },
  {
    title: '两张订单互换，新挂上去的备注不被中途带走（planning-M3）',
    rows: {
      p1: [HandoverOrder, { code: 'p' }],
      p2: [HandoverOrder, { code: 't' }],
      p3: [HandoverOrder, { code: 'r' }],
      m1: [HandoverLine, line('p', 2)],
      m2: [HandoverLine, line('p', 1)],
      c5: [HandoverRemark, line(null, null)]
    },
    batch: { c5: line('r', 1), p1: { code: 'r' }, p3: { code: 'p' }, m2: { code: 't' }, m1: line('r', 1) }
  },
  {
    title: '下级只写了外键的一列，上级改了另一列（writers-M1）',
    rows: { a: [HandoverRoom, at('S', '1')], b: [HandoverRoom, at('S', '2')], p: [HandoverGoods, at('S', '1')] },
    batch: { a: { site: 'S2' }, b: { site: 'S2' }, p: { slot: '2' } },
    expected: { a: at('S2', '1'), b: at('S2', '2'), p: at('S2', '2') }
  },
  {
    title: '下级没写外键，原来的号被别人接手（writers-M2）',
    rows: { a: [HandoverRoom, at('S', '1')], b: [HandoverRoom, at('S', '2')], p: [HandoverGoods, at('S', '1')] },
    batch: { a: { slot: '9' }, b: { slot: '1' }, p: { note: '改过' } },
    expected: { a: at('S', '9'), b: at('S', '1'), p: { ...at('S', '9'), note: '改过' } }
  },
  {
    title: '下级没写外键，原来的上级与别人互换',
    rows: { a: [HandoverRoom, at('S', '1')], b: [HandoverRoom, at('S', '2')], p: [HandoverGoods, at('S', '1')] },
    batch: { a: { slot: '2' }, b: { slot: '1' }, p: { note: '改过' } },
    expected: { a: at('S', '2'), b: at('S', '1'), p: { ...at('S', '2'), note: '改过' } }
  },
  {
    title: '下级要挂的号换了主人，说不清跟着谁',
    rows: { a: [HandoverRoom, at('S', '1')], b: [HandoverRoom, at('S', '2')], p: [HandoverGoods, at(null, null)] },
    batch: { a: { slot: '2' }, b: { slot: '1' }, p: at('S', '1') }
  },
  {
    title: '旧上级删掉、别人接手它的编号：写明留在那个编号的贴纸还在，没提到的跟着删',
    rows: {
      a: [HandoverNode, { code: '1', parentId: null }],
      c: [HandoverNode, { code: '2', parentId: null }],
      kept: [HandoverSticker, { code: '1' }],
      gone: [HandoverSticker, { code: '1' }]
    },
    batch: { a: null, c: { code: '1' }, kept: { code: '1' } },
    expected: { c: { code: '1', parentId: null }, kept: { code: '1' } }
  }
];

const localAdapterOf = async (rx: AiaoRx): Promise<LocalAiaoRxAdapter> =>
  (await rx.getAdapter(rx.config.sync.local!.adapter)) as unknown as LocalAiaoRxAdapter;

const ALL = { where: { combinator: 'and', rules: [] } } as const;

/** 一张表的全部行，按主键 */
const readRows = async (
  source: { getRepository(Type: EntityType): Pick<IRepository<EntityType>, 'find'> },
  Type: EntityType
): Promise<Map<string, EntityBase>> => {
  const rows = (await source.getRepository(Type).find(ALL)) as EntityBase[];
  return new Map(rows.map(row => [String(row.id), row]));
};

const errorOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error
  );

/** 一个装着几行的库，行都按名字取 */
class NamedRows {
  readonly #rx: AiaoRx;
  readonly #rows = new Map<string, readonly [Type: EntityType, id: string]>();

  constructor(rx: AiaoRx) {
    this.#rx = rx;
  }

  async seed(rows: Rows): Promise<void> {
    for (const [name, [Type, values]] of Object.entries(rows)) await this.apply([name, Type, values]);
  }

  /** 做一步修改，自成一个事务 */
  apply(edit: Edit): Promise<void> {
    return this.applyTogether([edit]);
  }

  /** 几步修改放进同一个事务，撤销时是一整组 */
  async applyTogether(edits: readonly Edit[]): Promise<void> {
    const adapter = await localAdapterOf(this.#rx);
    await adapter.transaction(async executor => {
      for (const edit of edits) await this.#write(executor, edit);
    });
  }

  /** 全部行现在的样子，按名字 */
  async state(): Promise<Record<string, Values>> {
    const state: Record<string, Values> = {};
    for (const [name, [Type, id]] of this.#rows) {
      const row = (await this.#read(Type)).get(id) as unknown as Values | undefined;
      const { propertyMap, foreignKeyNames } = getEntityMetadata(Type);
      const fields = [...propertyMap.keys(), ...foreignKeyNames].filter(field => !BOOKKEEPING.has(field));
      if (row) state[name] = Object.fromEntries(fields.map(field => [field, row[field] ?? null]));
    }
    return state;
  }

  /**
   * 做 `work` 期间发出的实体事件：一次事件里每一行只出现一次，带的补丁是做完之后库里的值。
   * 换手中途退回重写时，回滚掉的那一趟不能跟着发出来。
   *
   * 只能包住重放之后的重放：普通保存的事件由触发器异步送达，紧跟着保存做的话会混进来。
   */
  async expectCleanEvents(work: () => Promise<void>): Promise<void> {
    const batches: EventRows[] = [];
    const collect = (event: object): void => void batches.push((event as { entities: EventRows }).entities);
    const types = [ENTITY_LOCAL_CREATE_EVENT, ENTITY_LOCAL_UPDATE_EVENT, ENTITY_LOCAL_REMOVE_EVENT] as const;
    for (const type of types) this.#rx.addEventListener(type, collect);
    try {
      await work();
    } finally {
      for (const type of types) this.#rx.removeEventListener(type, collect);
    }
    const state = await this.state();
    const names = new Map([...this.#rows].map(([name, [, id]]) => [id, name]));
    for (const batch of batches) {
      const keys = batch.map(({ entity, id }) => `${entity} ${String(id)}`);
      expect(keys, '一次事件里一行只出现一次').toEqual([...new Set(keys)]);
      for (const { id, patch } of batch) {
        const stored = state[names.get(String(id)) ?? ''];
        if (!stored || !patch) continue;
        const written = Object.keys(patch).filter(field => field in stored);
        expect(patch, '事件带的是最终值').toMatchObject(Object.fromEntries(written.map(f => [f, stored[f]])));
      }
    }
  }

  /** 按拉取的方式写入一批更新与删除：不记变更日志 */
  async pull(batch: Readonly<Record<string, Values | null>>): Promise<void> {
    const actions: SwitchVersionActions = { deletes: new Map(), updates: new Map(), inserts: new Map() };
    for (const [name, patch] of Object.entries(batch)) {
      const [Type, entityId] = this.#rows.get(name)!;
      const { namespace, name: entity } = getEntityMetadata(Type);
      const key = getAiaoRxChangeKey({ namespace, entity, entityId } as IAiaoRxChange);
      actions[patch ? 'updates' : 'deletes'].set(key, { patch, inversePatch: null });
    }
    const adapter = await localAdapterOf(this.#rx);
    await adapter.transaction(executor => executor.mergeChanges(actions, undefined, true));
  }

  /** 主线上记下的变更 */
  async changesOnMain(): Promise<AiaoRxChange[]> {
    const adapter = await localAdapterOf(this.#rx);
    return adapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: MAIN_BRANCH_ID }] }
    });
  }

  async #read(Type: EntityType): Promise<Map<string, EntityBase>> {
    return readRows(await localAdapterOf(this.#rx), Type);
  }

  /** 先重新读，级联改动已经改过的列才算得对 */
  async #write(executor: TransactionExecutor, [name, ...edit]: Edit): Promise<void> {
    if (edit.length === 2) {
      const [Type, values] = edit;
      const row = Object.assign(new Type() as EntityBase, this.#resolve(values));
      await executor.saveMany([row]);
      this.#rows.set(name, [Type, String(row.id)]);
      return;
    }
    const [Type, id] = this.#rows.get(name)!;
    const row = (await readRows(executor, Type)).get(id)!;
    const [values] = edit;
    if (values) await executor.saveMany([Object.assign(row, this.#resolve(values))]);
    else await executor.removeMany([row]);
  }

  /** `parentId` 写的是名字 */
  #resolve(values: Values): Values {
    const parent = this.#rows.get(String(values['parentId']));
    return parent ? { ...values, parentId: parent[1] } : values;
  }
}

const BOOKKEEPING = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']);

/**
 * 被外键引用着的唯一值换手的重放契约。
 *
 * @param factory - 被测 adapter 的接入点
 */
export const describeReferencedHandover = (factory: CheckConstraintSuiteFactory): void => {
  const withDatabase = async (
    run: (rows: NamedRows, versionManager: CheckConstraintSuiteVersionManager) => Promise<void>
  ): Promise<void> => {
    const { rx, versionManager, dispose } = await factory.createDatabase({
      dbName: `referenced-handover-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entities: referencedHandoverFixtures,
      history: true
    });
    if (!versionManager) throw new Error('runner 没有按 history: true 交回 versionManager');
    try {
      await run(new NamedRows(rx), versionManager);
    } finally {
      await dispose();
    }
  };

  /** 写得成的与 `expected` 相同；该拒绝的报换手错误，一行不动 */
  const expectOutcome = async (
    rows: NamedRows,
    work: () => Promise<unknown>,
    expected: Record<string, Values> | undefined
  ): Promise<void> => {
    const before = await rows.state();
    const failure = await errorOf(work());
    if (expected === undefined) expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
    else expect(failure).toBeUndefined();
    expect(await rows.state()).toEqual(expected ?? before);
  };

  describe(`被外键引用着的唯一值换手（${factory.name}）`, () => {
    it.each(SCENARIOS)('$title', ({ rows: seed, edits, refused = [], logsCascades = false }) =>
      withDatabase(async (rows, versionManager) => {
        await rows.seed(seed);
        const initial = await rows.state();
        await versionManager.createBranch('edited');
        await versionManager.switchBranch('edited');
        for (const edit of edits) await rows.apply(edit);
        const edited = await rows.state();

        await expectOutcome(
          rows,
          () => versionManager.switchBranch(MAIN_BRANCH_ID),
          refused.includes('back') ? undefined : initial
        );
        if (refused.includes('back')) return;
        const wanted = refused.includes('forth') ? undefined : edited;
        await expectOutcome(rows, () => versionManager.switchBranch('edited'), wanted);
        if (wanted) await versionManager.switchBranch(MAIN_BRANCH_ID);

        const logged = (await rows.changesOnMain()).length;
        await expectOutcome(rows, () => versionManager.mergeBranch('edited', { strategy: 'squash' }), wanted);
        const changes = (await rows.changesOnMain()).slice(logged);
        if (!wanted) expect(changes).toEqual([]);
        // 临时值是「原值~uuid」
        expect(JSON.stringify(changes)).not.toMatch(/~[0-9a-f-]{36}/);
        if (logsCascades) return;
        const touched = changes.map(({ entity, entityId }) => `${entity} ${entityId}`);
        expect(new Set(touched).size, '一行只记一条').toBe(touched.length);
      })
    );

    it.each(SCENARIOS)('整组撤销再重做：$title', ({ rows: seed, edits, refused = [] }) =>
      withDatabase(async (rows, versionManager) => {
        await rows.seed(seed);
        const initial = await rows.state();
        await rows.applyTogether(edits);
        const edited = await rows.state();

        const isStuck = refused.includes('back');
        await expectOutcome(rows, () => versionManager.history().undo(), isStuck ? undefined : initial);
        if (isStuck) return;
        const wanted = refused.includes('forth') ? undefined : edited;
        await expectOutcome(rows, () => rows.expectCleanEvents(() => versionManager.history().redo()), wanted);
      })
    );

    it.each(PULLED)('拉取：$title', ({ rows: seed, batch, expected }) =>
      withDatabase(async rows => {
        await rows.seed(seed);
        await expectOutcome(
          rows,
          () => rows.pull(batch),
          expected &&
            Object.fromEntries(Object.entries(expected).map(([name, values]) => [name, withNote(name, seed, values)]))
        );
      })
    );

    // SQLite 把 RESTRICT 也推迟到提交时；PostgreSQL 当场拦下，占不了临时值
    it('拉取：互换的房间上另有本机的锁挂着，写不进去的点名外键，照说的摘下就写得进去（10）', () =>
      withDatabase(async rows => {
        await rows.seed({
          a: [HandoverRoom, at('S', '1')],
          b: [HandoverRoom, at('S', '2')],
          k: [HandoverLock, at('S', '1')]
        });
        const before = await rows.state();
        const swap = () => rows.pull({ a: { slot: '2' }, b: { slot: '1' } });
        const swapped = { a: at('S', '2'), b: at('S', '1') };
        if (factory.name !== 'pglite') {
          await swap();
          expect(await rows.state()).toEqual({ ...swapped, k: at('S', '1') });
          return;
        }

        const failure = await errorOf(swap());
        expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
        expect((failure as Error).message).toMatch(/外键 HandoverLock_by_site_slot\w* 不让改.*不再引用它们/);
        expect(await rows.state()).toEqual(before);
        await rows.apply(['k', at(null, null)]);
        await swap();
        await rows.apply(['k', at('S', '1')]);
        expect(await rows.state()).toEqual({ ...swapped, k: at('S', '1') });
      }));
  });
};

/** 没写 `note` 的补成空，好整行比较 */
const withNote = (name: string, seed: Rows, values: Values): Values =>
  seed[name][0] === HandoverGoods ? { note: null, ...values } : values;
