/**
 * @fileoverview 唯一约束的重放次序契约套件：一批折叠过的增删改整批落库时，只要终态合法就不该撞唯一约束。
 *
 * 切分支、撤销重做、合并、导入、恢复与拉取交给适配器的都是**折叠后的净变更**：同一行只剩最后的样子，
 * 当初是按什么先后改成这样的已经看不出来。两个后端的唯一索引都逐行即时检查，次序由适配器定：
 *
 * - 让出旧值的更新先于占用它的插入（「改名，再新建一条同名的」）；
 * - 接力的更新从链尾往链头写（C 让出、B 接手、A 再接手）；
 * - 互换：无论什么次序都要经过重复的中间态，也得能落下去。
 *
 * SQLite family 与 PGlite 各跑一份。
 */

import {
  AiaoRxUniqueHandoverError,
  AiaoRxUniqueViolationError,
  getAiaoRxChangeKey,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  type AiaoRx,
  type EntityType,
  type IAiaoRxChange,
  type LocalAiaoRxAdapter,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { describeReparentWriteOrder } from './reparent-write-order.suite.js';
import { describeReplayedRemoval } from './replayed-removal.suite.js';
import type { CheckConstraintSuiteFactory, CheckConstraintSuiteVersionManager } from './types.js';
import {
  UniqueOrderBadge,
  UniqueOrderDevice,
  uniqueOrderFixtures,
  UniqueOrderNode,
  UniqueOrderPlace,
  UniqueOrderTag
} from './unique-write-order.fixtures.js';

type TagValues = Pick<UniqueOrderTag, 'name' | 'list' | 'position'>;

/** 库里的一行：id、name、list、position */
type TagRow = [id: string, name: string, list: string, position: number];

type WriteOne = (row: UniqueOrderTag) => Promise<unknown>;

/** 一段历史：在已有的行上依次保存或删除；每一步都是合法的单次写入 */
interface Scenario {
  readonly title: string;
  readonly initial: readonly TagValues[];
  readonly edit: (rows: UniqueOrderTag[], save: WriteOne, remove: WriteOne) => Promise<void>;
  /** 同一段历史折叠之后的净变更：按下标改哪几行、删哪一行，另外新建哪一行 */
  readonly net: {
    readonly updates: ReadonlyArray<readonly [number, Partial<TagValues>]>;
    readonly remove?: number;
    readonly insert?: TagValues;
  };
}

const tag = (name: string, position: number, list = 'L'): TagValues => ({ name, list, position });

const SCENARIOS: readonly Scenario[] = [
  {
    title: '改名之后新建一条同名的',
    initial: [tag('办公', 1)],
    edit: async ([office], save) => {
      office.name = '旧办公';
      await save(office);
      await save(new UniqueOrderTag(tag('办公', 2)));
    },
    net: { updates: [[0, { name: '旧办公' }]], insert: tag('办公', 2) }
  },
  {
    title: '删掉之后新建一条同名的',
    initial: [tag('办公', 1)],
    edit: async ([office], save, remove) => {
      await remove(office);
      await save(new UniqueOrderTag(tag('办公', 2)));
    },
    net: { updates: [], remove: 0, insert: tag('办公', 2) }
  },
  {
    title: '三条记录接力改名',
    initial: [tag('A', 1), tag('B', 2), tag('C', 3)],
    edit: async ([a, b, c], save) => {
      // A 最先被动过：折叠之后它排在让出名字的 B 前面
      a.position = 10;
      await save(a);
      b.position = 20;
      await save(b);
      c.name = 'D';
      await save(c);
      b.name = 'C';
      await save(b);
      a.name = 'B';
      await save(a);
    },
    net: {
      updates: [
        [0, { name: 'B', position: 10 }],
        [1, { name: 'C', position: 20 }],
        [2, { name: 'D' }]
      ]
    }
  },
  {
    title: '两条记录互换唯一值',
    initial: [tag('A', 1), tag('B', 2)],
    edit: async ([a, b], save) => {
      a.name = '临时';
      await save(a);
      b.name = 'A';
      await save(b);
      a.name = 'B';
      await save(a);
    },
    net: {
      updates: [
        [0, { name: 'B' }],
        [1, { name: 'A' }]
      ]
    }
  },
  {
    title: '两条记录互换复合唯一键里的位置',
    initial: [tag('A', 1), tag('B', 2)],
    edit: async ([a, b], save) => {
      a.position = 99;
      await save(a);
      b.position = 1;
      await save(b);
      a.position = 2;
      await save(a);
    },
    net: {
      updates: [
        [0, { position: 2 }],
        [1, { position: 1 }]
      ]
    }
  }
];

const localAdapterOf = async (rx: AiaoRx): Promise<LocalAiaoRxAdapter> =>
  (await rx.getAdapter(rx.config.sync.local!.adapter)) as unknown as LocalAiaoRxAdapter;

/** 库里全部标签，按 id 排，只取参与唯一约束的列 */
const tagsOf = async (rx: AiaoRx): Promise<TagRow[]> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const table = executor.tableRef(UniqueOrderTag);
    const { rows } = await executor.query(`SELECT "id", "name", "list", "position" FROM ${table} ORDER BY "id"`);
    return rows.map(row => [...row] as TagRow);
  }, false);
};

const editDirectly = (rx: AiaoRx, scenario: Scenario, rows: UniqueOrderTag[]): Promise<void> =>
  scenario.edit(
    rows,
    row => rx.entityManager.save(row),
    row => rx.entityManager.remove(row)
  );

const changeKeyOf = (entityId: string, EntityType: EntityType = UniqueOrderTag) => {
  const { namespace, name } = getEntityMetadata(EntityType);
  return getAiaoRxChangeKey({ namespace, entity: name, entityId } as IAiaoRxChange);
};

type Values = Record<string, unknown>;

/** 交给 `mergeChanges` 的一批净变更；拉取没有前像可给 */
const batchOf = (
  EntityType: EntityType,
  { updates = [], inserts = [] }: { updates?: ReadonlyArray<readonly [string, Values]>; inserts?: readonly Values[] }
): SwitchVersionActions => ({
  deletes: new Map(),
  updates: new Map(updates.map(([id, patch]) => [changeKeyOf(id, EntityType), { patch, inversePatch: null }])),
  inserts: new Map(inserts.map(patch => [changeKeyOf(String(patch['id']), EntityType), { patch, inversePatch: null }]))
});

/** 按拉取的方式写入：不记变更日志 */
const pullInto = async (rx: AiaoRx, ...batches: readonly SwitchVersionActions[]): Promise<void> => {
  const adapter = await localAdapterOf(rx);
  await adapter.transaction(async executor => {
    for (const batch of batches) await executor.mergeChanges(batch, undefined, true);
  });
};

const errorOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error
  );

/** 库里一张表的几列，按 id 排 */
const readRows = async (rx: AiaoRx, EntityType: EntityType, columns: readonly string[]): Promise<unknown[][]> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const list = columns.map(column => `"${column}"`).join(', ');
    const { rows } = await executor.query(`SELECT ${list} FROM ${executor.tableRef(EntityType)} ORDER BY "id"`);
    return rows.map(row => [...row]);
  }, false);
};

/** 一张表的全部索引定义，数据库自己的写法 */
const indexesOf = async (rx: AiaoRx, EntityType: EntityType): Promise<unknown[][]> => {
  const read = (executor: TransactionExecutor) => {
    const names = [...executor.tableRef(EntityType).matchAll(/"([^"]+)"/g)].map(([, name]) => name);
    if (names.length === 1) {
      return executor.query(
        `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name`,
        names
      );
    }
    return executor.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname`,
      names
    );
  };
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => (await read(executor)).rows.map(row => [...row]), false);
};

/** 把一段历史的净变更拼成交给 `mergeChanges` 的动作；拉取没有前像可给 */
const netActionsOf = ({ net }: Scenario, rows: readonly UniqueOrderTag[]): SwitchVersionActions => {
  const actions: SwitchVersionActions = { deletes: new Map(), inserts: new Map(), updates: new Map() };
  for (const [index, patch] of net.updates) {
    actions.updates.set(changeKeyOf(rows[index].id), { patch: { ...patch }, inversePatch: null });
  }
  if (net.remove !== undefined) {
    actions.deletes.set(changeKeyOf(rows[net.remove].id), { patch: null, inversePatch: null });
  }
  if (net.insert) {
    const inserted = new UniqueOrderTag(net.insert);
    actions.inserts.set(changeKeyOf(inserted.id), { patch: { id: inserted.id, ...net.insert }, inversePatch: null });
  }
  return actions;
};

/**
 * 唯一约束的重放次序契约。
 *
 * @param options.factory - 被测 adapter 的接入点
 */
export const runUniqueWriteOrderSuite = ({ factory }: { factory: CheckConstraintSuiteFactory }): void => {
  /** 建一个空库，用完关掉 */
  const withEmptyDatabase = async (
    run: (rx: AiaoRx, versionManager: CheckConstraintSuiteVersionManager) => Promise<void>
  ): Promise<void> => {
    const { rx, versionManager, dispose } = await factory.createDatabase({
      dbName: `unique-order-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entities: uniqueOrderFixtures,
      history: true
    });
    if (!versionManager) throw new Error('runner 没有按 history: true 交回 versionManager');
    try {
      await run(rx, versionManager);
    } finally {
      await dispose();
    }
  };

  /** 存下几行，交回它们 */
  const seed = async <T extends EntityType>(rx: AiaoRx, EntityType: T, values: readonly Values[]) => {
    const rows = values.map(value => Object.assign(new EntityType(), value) as InstanceType<T>);
    for (const row of rows) await rx.entityManager.save(row);
    return rows;
  };

  /** 建库、铺好起始行，用完关掉 */
  const withDatabase = async (
    scenario: Scenario,
    run: (rx: AiaoRx, versionManager: CheckConstraintSuiteVersionManager, rows: UniqueOrderTag[]) => Promise<void>
  ): Promise<void> => {
    await withEmptyDatabase(async (rx, versionManager) => {
      const rows = scenario.initial.map(values => new UniqueOrderTag(values));
      for (const row of rows) await rx.entityManager.save(row);
      await run(rx, versionManager, rows);
    });
  };

  describeReparentWriteOrder(factory);
  describeReplayedRemoval(factory);

  describe(`唯一约束的重放次序（${factory.name}）`, () => {
    for (const scenario of SCENARIOS) {
      it(`切走再切回：${scenario.title}`, () =>
        withDatabase(scenario, async (rx, versionManager, rows) => {
          const initial = await tagsOf(rx);
          await versionManager.createBranch('unique_order');
          await versionManager.switchBranch('unique_order');
          await editDirectly(rx, scenario, rows);
          const edited = await tagsOf(rx);

          await versionManager.switchBranch(MAIN_BRANCH_ID);
          expect(await tagsOf(rx)).toEqual(initial);
          await versionManager.switchBranch('unique_order');
          expect(await tagsOf(rx)).toEqual(edited);
        }));

      for (const strategy of ['squash', 'normal'] as const) {
        it(`合并（${strategy}）：${scenario.title}`, () =>
          withDatabase(scenario, async (rx, versionManager, rows) => {
            await versionManager.createBranch('unique_order');
            await versionManager.switchBranch('unique_order');
            await editDirectly(rx, scenario, rows);
            const edited = await tagsOf(rx);
            await versionManager.switchBranch(MAIN_BRANCH_ID);

            await versionManager.mergeBranch('unique_order', { strategy });
            expect(await tagsOf(rx)).toEqual(edited);
          }));
      }

      it(`同一事务写入后整组撤销再重做：${scenario.title}`, () =>
        withDatabase(scenario, async (rx, versionManager, rows) => {
          const initial = await tagsOf(rx);
          const adapter = await localAdapterOf(rx);
          await adapter.transaction(executor =>
            scenario.edit(
              rows,
              row => executor.saveMany([row]),
              row => executor.removeMany([row])
            )
          );
          const edited = await tagsOf(rx);

          await versionManager.history().undo();
          expect(await tagsOf(rx)).toEqual(initial);
          await versionManager.history().redo();
          expect(await tagsOf(rx)).toEqual(edited);
        }));

      it(`按拉取的方式整批写入（不记变更日志）：${scenario.title}`, () =>
        withDatabase(scenario, async (rx, _versionManager, rows) => {
          const adapter = await localAdapterOf(rx);
          await adapter.transaction(executor => executor.mergeChanges(netActionsOf(scenario, rows), undefined, true));
          const patched = rows.map((row, index): TagValues => {
            const patch = scenario.net.updates.find(([target]) => target === index)?.[1];
            return { name: row.name, list: row.list, position: row.position, ...patch };
          });
          const expected = patched.filter((_values, index) => index !== scenario.net.remove);
          if (scenario.net.insert) expected.push(scenario.net.insert);
          const byName = (a: TagValues, b: TagValues) => (a.name < b.name ? -1 : 1);
          const written = (await tagsOf(rx)).map(([, name, list, position]) => tag(name, position, list));
          expect(written.sort(byName)).toEqual(expected.sort(byName));
        }));
    }

    it('树：旧节点改名并挪到同一批新建的同名父节点下面', () =>
      withEmptyDatabase(async (rx, versionManager) => {
        const [office] = await seed(rx, UniqueOrderNode, [{ title: '办公' }]);
        const read = () => readRows(rx, UniqueOrderNode, ['id', 'title', 'parentId']);
        const initial = await read();
        await versionManager.createBranch('unique_order');
        await versionManager.switchBranch('unique_order');
        office.title = '旧办公';
        await rx.entityManager.save(office);
        const [parent] = await seed(rx, UniqueOrderNode, [{ title: '办公' }]);
        office.parentId = parent.id;
        await rx.entityManager.save(office);
        const edited = await read();

        await versionManager.switchBranch(MAIN_BRANCH_ID);
        expect(await read()).toEqual(initial);
        await versionManager.switchBranch('unique_order');
        expect(await read()).toEqual(edited);
      }));

    it('互换的行同时改挂到下一批才写进来的父节点：外键按整笔事务算', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderNode, [{ title: 'A' }, { title: 'B' }]);
        const parent = new UniqueOrderNode({ title: '父节点' });
        await pullInto(
          rx,
          batchOf(UniqueOrderNode, {
            updates: [
              [a.id, { title: 'B', parentId: parent.id }],
              [b.id, { title: 'A' }]
            ]
          }),
          batchOf(UniqueOrderNode, { inserts: [{ id: parent.id, title: '父节点', parentId: null }] })
        );
        const titles = Object.fromEntries(await readRows(rx, UniqueOrderNode, ['id', 'title']));
        expect(titles).toEqual({ [a.id]: 'B', [b.id]: 'A', [parent.id]: '父节点' });
        const again = errorOf(rx.entityManager.save(new UniqueOrderNode({ title: 'A' })));
        expect(await again, '索引要重建回来').toBeInstanceOf(AiaoRxUniqueViolationError);
      }));

    it('让出旧值与占用旧值分在两批里', () =>
      withEmptyDatabase(async rx => {
        const [office] = await seed(rx, UniqueOrderTag, [tag('办公', 1)]);
        const next = new UniqueOrderTag(tag('办公', 2));
        await pullInto(
          rx,
          batchOf(UniqueOrderTag, { updates: [[office.id, { name: '旧办公' }]] }),
          batchOf(UniqueOrderTag, { inserts: [{ id: next.id, ...tag('办公', 2) }] })
        );
        expect(Object.fromEntries(await readRows(rx, UniqueOrderTag, ['id', 'name']))).toEqual({
          [office.id]: '旧办公',
          [next.id]: '办公'
        });
      }));

    it('条件唯一：在用的换成另一条，索引列没变也落得下去；在用的两条互换编号', () =>
      withEmptyDatabase(async rx => {
        const [current, next, other] = await seed(rx, UniqueOrderDevice, [
          { code: 'X1', active: true },
          { code: 'x1', active: false },
          { code: 'Y1', active: true }
        ]);
        const read = async () => Object.fromEntries(await readRows(rx, UniqueOrderDevice, ['id', 'code']));
        await pullInto(
          rx,
          batchOf(UniqueOrderDevice, {
            updates: [
              [next.id, { active: true }],
              [current.id, { active: false }]
            ]
          })
        );
        await pullInto(
          rx,
          batchOf(UniqueOrderDevice, {
            updates: [
              [next.id, { code: 'Y1' }],
              [other.id, { code: 'x1' }]
            ]
          })
        );
        expect(await read()).toEqual({ [current.id]: 'X1', [next.id]: 'Y1', [other.id]: 'x1' });
      }));

    // 两个后端的 lower() 认的字母不一样多：SQLite 只管 ASCII，PG 逐字转小写；JS 的 toLowerCase() 与哪个都不完全相同
    it('不分大小写的索引，非 ASCII 字母：库里算两个值的写得进去，算同一个值的报唯一冲突', () =>
      withEmptyDatabase(async rx => {
        const codes = async () => (await readRows(rx, UniqueOrderDevice, ['code'])).flat().sort();
        const [accented, greek] = await seed(rx, UniqueOrderDevice, [
          { code: 'É', active: true },
          { code: 'ΑΣ', active: true }
        ]);
        const adapter = await localAdapterOf(rx);
        const { rows } = await adapter.transaction(
          executor => executor.query(`SELECT CASE WHEN lower('É') = lower('é') THEN 1 ELSE 0 END`),
          false
        );
        const sameLetter = Number(rows[0][0]) === 1;
        const insertOf = (code: string) => ({ id: new UniqueOrderDevice({ code }).id, code, active: true });

        await pullInto(
          rx,
          batchOf(UniqueOrderDevice, { inserts: [insertOf('ασ')], updates: [[greek.id, { code: 'x' }]] })
        );
        expect(await codes()).toEqual(['x', 'É', 'ασ'].sort());

        const recased = batchOf(UniqueOrderDevice, {
          inserts: [insertOf('É')],
          updates: [[accented.id, { code: 'é' }]]
        });
        const failure = await errorOf(pullInto(rx, recased));
        if (sameLetter) expect(failure).toBeInstanceOf(AiaoRxUniqueViolationError);
        else expect(failure).toBeUndefined();
        expect(await codes()).toEqual((sameLetter ? ['x', 'É', 'ασ'] : ['x', 'É', 'é', 'ασ']).sort());
      }));

    it.each([
      [
        '属性与复合索引',
        UniqueOrderTag,
        [tag('A', 1), tag('B', 2)],
        { name: 'B', position: 2 },
        { name: 'A', position: 1 }
      ],
      [
        '带条件、不分大小写的索引',
        UniqueOrderDevice,
        [
          { code: 'A', active: true },
          { code: 'B', active: true }
        ],
        { code: 'b' },
        { code: 'a' }
      ]
    ] as const)('互换之后索引定义与原来逐字相同：%s', (_title, EntityType, initial, first, second) =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, EntityType as EntityType<object, { id: string }>, initial);
        const before = await indexesOf(rx, EntityType);
        await pullInto(
          rx,
          batchOf(EntityType, {
            updates: [
              [a.id, first],
              [b.id, second]
            ]
          })
        );
        expect(await indexesOf(rx, EntityType)).toEqual(before);
      })
    );

    it('互换写到一半失败：数据与索引都没变', () =>
      withEmptyDatabase(async rx => {
        const [a, b, c] = await seed(rx, UniqueOrderTag, [tag('A', 1), tag('B', 2), tag('C', 3)]);
        const read = () => readRows(rx, UniqueOrderTag, ['id', 'name', 'list', 'position']);
        const [rows, indexes] = [await read(), await indexesOf(rx, UniqueOrderTag)];
        const failure = await errorOf(
          pullInto(
            rx,
            batchOf(UniqueOrderTag, {
              updates: [
                [a.id, { name: 'B' }],
                [b.id, { name: 'A' }],
                [c.id, { position: -1 }]
              ]
            })
          )
        );
        expect(failure).toMatchObject({ name: 'AiaoRxCheckViolationError' });
        expect(await read()).toEqual(rows);
        expect(await indexesOf(rx, UniqueOrderTag)).toEqual(indexes);
      }));

    it('互换的同一批里另有真重复：报唯一冲突，数据与索引都没变', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderTag, [tag('A', 1), tag('B', 2)]);
        const read = () => readRows(rx, UniqueOrderTag, ['id', 'name', 'list', 'position']);
        const [rows, indexes] = [await read(), await indexesOf(rx, UniqueOrderTag)];
        const duplicate = new UniqueOrderTag(tag('A', 9));
        const failure = await errorOf(
          pullInto(
            rx,
            batchOf(UniqueOrderTag, {
              updates: [
                [a.id, { name: 'B' }],
                [b.id, { name: 'A' }]
              ],
              inserts: [{ id: duplicate.id, ...tag('A', 9) }]
            })
          )
        );
        expect(failure).toBeInstanceOf(AiaoRxUniqueViolationError);
        expect(failure).toMatchObject({ entity: 'UniqueOrderTag', fields: ['name'] });
        expect(await read()).toEqual(rows);
        expect(await indexesOf(rx, UniqueOrderTag)).toEqual(indexes);
      }));

    it('互换失败、调用方接住错误照样提交：数据与索引都还是原来的', () =>
      withEmptyDatabase(async rx => {
        const [a, b, c] = await seed(rx, UniqueOrderTag, [tag('A', 1), tag('B', 2), tag('C', 3)]);
        const read = () => readRows(rx, UniqueOrderTag, ['id', 'name', 'list', 'position']);
        const [rows, indexes] = [await read(), await indexesOf(rx, UniqueOrderTag)];
        const adapter = await localAdapterOf(rx);
        const broken = batchOf(UniqueOrderTag, {
          updates: [
            [a.id, { name: 'B' }],
            [b.id, { name: 'A' }],
            [c.id, { position: -1 }]
          ]
        });
        // 接住之后提交：SQLite 提交成功，PG 的事务已经作废、提交等于回滚
        await errorOf(adapter.transaction(executor => errorOf(executor.mergeChanges(broken, undefined, true))));
        expect(await read()).toEqual(rows);
        expect(await indexesOf(rx, UniqueOrderTag)).toEqual(indexes);
      }));

    it('互换的行改挂到始终没有写进来的父节点：整个事务回滚，数据与索引都还是原来的', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderNode, [{ title: 'A' }, { title: 'B' }]);
        const read = () => readRows(rx, UniqueOrderNode, ['id', 'title', 'parentId']);
        const [rows, indexes] = [await read(), await indexesOf(rx, UniqueOrderNode)];
        const missing = new UniqueOrderNode({ title: '没写进来' });
        const swap = batchOf(UniqueOrderNode, {
          updates: [
            [a.id, { title: 'B', parentId: missing.id }],
            [b.id, { title: 'A' }]
          ]
        });
        expect(await errorOf(pullInto(rx, swap))).toBeInstanceOf(Error);
        expect(await read()).toEqual(rows);
        expect(await indexesOf(rx, UniqueOrderNode)).toEqual(indexes);
      }));

    it('互换之后、父节点写进来之前又写了重复的值：最迟提交时报唯一冲突，整个事务回滚', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderNode, [{ title: 'A' }, { title: 'B' }]);
        const read = () => readRows(rx, UniqueOrderNode, ['id', 'title', 'parentId']);
        const [rows, indexes] = [await read(), await indexesOf(rx, UniqueOrderNode)];
        const [parent, duplicate] = [new UniqueOrderNode({ title: '父' }), new UniqueOrderNode({ title: 'A' })];
        const failure = await errorOf(
          pullInto(
            rx,
            batchOf(UniqueOrderNode, {
              updates: [
                [a.id, { title: 'B', parentId: parent.id }],
                [b.id, { title: 'A' }]
              ]
            }),
            batchOf(UniqueOrderNode, {
              inserts: [
                { id: duplicate.id, title: 'A', parentId: null },
                { id: parent.id, title: '父', parentId: null }
              ]
            })
          )
        );
        expect(failure).toBeInstanceOf(AiaoRxUniqueViolationError);
        expect(failure).toMatchObject({ entity: 'UniqueOrderNode', fields: ['title'] });
        expect(await read()).toEqual(rows);
        expect(await indexesOf(rx, UniqueOrderNode)).toEqual(indexes);
      }));

    it('没有换手、真的重复：报归一后的唯一冲突，写明实体与字段', () =>
      withEmptyDatabase(async rx => {
        const [, b] = await seed(rx, UniqueOrderTag, [tag('A', 1), tag('B', 2)]);
        const renamed = await errorOf(pullInto(rx, batchOf(UniqueOrderTag, { updates: [[b.id, { name: 'A' }]] })));
        expect(renamed).toBeInstanceOf(AiaoRxUniqueViolationError);
        expect(renamed).toMatchObject({ entity: 'UniqueOrderTag', fields: ['name'] });
        const added = new UniqueOrderTag(tag('C', 2));
        const inserted = await errorOf(
          pullInto(rx, batchOf(UniqueOrderTag, { inserts: [{ id: added.id, ...tag('C', 2) }] }))
        );
        expect(inserted).toBeInstanceOf(AiaoRxUniqueViolationError);
        expect(inserted).toMatchObject({ entity: 'UniqueOrderTag', fields: ['list', 'position'] });
      }));

    it('互换之后，同一事务里后面的重复写入当场被拒', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderTag, [tag('A', 1), tag('B', 2)]);
        const adapter = await localAdapterOf(rx);
        let refused: unknown;
        await errorOf(
          adapter.transaction(async executor => {
            await executor.mergeChanges(
              batchOf(UniqueOrderTag, {
                updates: [
                  [a.id, { name: 'B' }],
                  [b.id, { name: 'A' }]
                ]
              }),
              undefined,
              true
            );
            refused = await errorOf(executor.saveMany([new UniqueOrderTag(tag('A', 9))]));
            throw new Error('到此为止');
          })
        );
        expect(refused).toBeInstanceOf(AiaoRxUniqueViolationError);
      }));

    it('索引被外键引用着：改名后新建同名照样行，互换说清拆不了的是什么、怎么绕开', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderPlace, [
          { site: 'S', slot: '1' },
          { site: 'S', slot: '2' }
        ]);
        const next = new UniqueOrderPlace({ site: 'S', slot: '1' });
        await pullInto(
          rx,
          batchOf(UniqueOrderPlace, {
            updates: [[a.id, { slot: '3' }]],
            inserts: [{ id: next.id, site: 'S', slot: '1' }]
          })
        );
        const failure = await errorOf(
          pullInto(
            rx,
            batchOf(UniqueOrderPlace, {
              updates: [
                [a.id, { slot: '2' }],
                [b.id, { slot: '3' }]
              ]
            })
          )
        );
        expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
        for (const part of ['UniqueOrderPlace', 'site_slot', a.id, b.id, 'booking_place', '临时值']) {
          expect(String(failure)).toContain(part);
        }
      }));

    it('表达式唯一索引：改名后新建同名照样行，互换说清是哪条索引、哪条记录、怎么绕开', () =>
      withEmptyDatabase(async rx => {
        const [a, b] = await seed(rx, UniqueOrderBadge, [{ ext: { code: 'A' } }, { ext: { code: 'B' } }]);
        const next = new UniqueOrderBadge({ ext: { code: 'A' } });
        await pullInto(
          rx,
          batchOf(UniqueOrderBadge, {
            updates: [[a.id, { ext: { code: 'C' } }]],
            inserts: [{ id: next.id, ext: { code: 'A' } }]
          })
        );
        const failure = await errorOf(
          pullInto(
            rx,
            batchOf(UniqueOrderBadge, {
              updates: [
                [a.id, { ext: { code: 'B' } }],
                [b.id, { ext: { code: 'C' } }]
              ]
            })
          )
        );
        expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
        for (const part of ['UniqueOrderBadge', 'ext_code', a.id, '临时值']) expect(String(failure)).toContain(part);
      }));

    it('saveMany：改名后新建同名与接力改名落得下去，互换仍报唯一冲突', () =>
      withEmptyDatabase(async rx => {
        const adapter = await localAdapterOf(rx);
        const [office, store] = await seed(rx, UniqueOrderTag, [tag('办公', 1), tag('仓储', 2)]);
        const names = async () => (await readRows(rx, UniqueOrderTag, ['name'])).flat().sort();

        office.name = '旧办公';
        await adapter.saveMany([new UniqueOrderTag(tag('办公', 3)), office]);
        expect(await names()).toEqual(['仓储', '办公', '旧办公'].sort());

        office.name = '仓储';
        store.name = '库房';
        await adapter.saveMany([office, store]);
        expect(await names()).toEqual(['仓储', '办公', '库房'].sort());

        office.name = '库房';
        store.name = '仓储';
        const failure = await errorOf(adapter.saveMany([office, store]));
        expect(failure).toBeInstanceOf(AiaoRxUniqueViolationError);
        expect(failure).toMatchObject({ entity: 'UniqueOrderTag', fields: ['name'] });
      }));
  });
};
