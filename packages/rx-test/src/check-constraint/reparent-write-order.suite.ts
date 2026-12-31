/**
 * @fileoverview 改挂与删除的重放次序：同一批里子行挪到别处、旧父行删掉，子行不能跟着旧父行一起没了。
 *
 * 交给适配器的是折叠后的净变更，看不出当初先挪后删。先删父行的话，外键动作落在还没挪走的子行上：`CASCADE` 把它一起删掉、
 * 后面的更新落空而且不报错；`RESTRICT` 在 PGlite 上当场报错，那条分支从此切不过去。
 *
 * 由 `unique-write-order.suite.ts` 一起跑：两种先后关系排在同一张图里。
 */

import {
  AiaoRxChange,
  compactChanges,
  ENTITY_LOCAL_REMOVE_EVENT,
  getAiaoRxChangeKey,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  type AiaoRx,
  type EntityType,
  type IAiaoRxChange,
  type LocalAiaoRxAdapter,
  type SwitchVersionActions
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { CheckConstraintSuiteFactory, CheckConstraintSuiteVersionManager } from './types.js';
import {
  ReparentCover,
  ReparentFile,
  reparentFixtures,
  ReparentFolder,
  ReparentLabel,
  ReparentNote,
  ReparentParcel,
  UniqueOrderPlace
} from './unique-write-order.fixtures.js';

type Row = InstanceType<EntityType>;
type Values = Record<string, unknown>;

/** 每一步都是合法的单次写入 */
interface Writer {
  readonly create: <T extends EntityType>(Type: T, values: Values) => Promise<InstanceType<T>>;
  readonly update: (row: Row, values: Values) => Promise<void>;
  readonly remove: (row: Row) => Promise<void>;
}

interface Scenario {
  readonly title: string;
  readonly seed: (writer: Writer) => Promise<Record<string, Row>>;
  readonly edit: (writer: Writer, rows: Record<string, Row>) => Promise<unknown>;
}

const folder = (title: string, parent?: Row): Values => ({ title, parentId: parent?.id ?? null });

/** 新旧两个文件夹，旧的下面放一行 `Type` */
const seedChild =
  (Type: EntityType) =>
  async ({ create }: Writer): Promise<Record<string, Row>> => {
    const from = await create(ReparentFolder, folder('旧'));
    const to = await create(ReparentFolder, folder('新'));
    return { from, to, child: await create(Type, { title: '子', folderId: from.id }) };
  };

const moveAndRemove: Scenario['edit'] = async ({ update, remove }, { from, to, child }) => {
  await update(child, { folderId: to.id });
  await remove(from);
};

const SCENARIOS: readonly Scenario[] = [
  { title: 'CASCADE：文件挪走，旧文件夹删掉', seed: seedChild(ReparentFile), edit: moveAndRemove },
  { title: 'RESTRICT：便签挪走，旧文件夹删掉', seed: seedChild(ReparentNote), edit: moveAndRemove },
  { title: 'SET NULL：标签挪走，旧文件夹删掉', seed: seedChild(ReparentLabel), edit: moveAndRemove },
  { title: '一对一：封面挪走，旧文件夹删掉', seed: seedChild(ReparentCover), edit: moveAndRemove },
  {
    title: '挪到同一批里新建的文件夹下面',
    seed: seedChild(ReparentFile),
    edit: async ({ create, update, remove }, { from, child }) => {
      const created = await create(ReparentFolder, folder('新建'));
      await update(child, { folderId: created.id });
      await remove(from);
    }
  },
  {
    title: '没挪走的文件照旧跟着旧文件夹删掉',
    seed: async writer => {
      const rows = await seedChild(ReparentFile)(writer);
      return { ...rows, stays: await writer.create(ReparentFile, { title: '留下的', folderId: rows['from'].id }) };
    },
    edit: moveAndRemove
  },
  {
    title: '多层：最里面的文件挪走，最外面的文件夹删掉，中间一层级联',
    seed: async ({ create }) => {
      const to = await create(ReparentFolder, folder('新'));
      const outer = await create(ReparentFolder, folder('外'));
      const middle = await create(ReparentFolder, folder('中', outer));
      const inner = await create(ReparentFolder, folder('内', middle));
      return { to, from: outer, child: await create(ReparentFile, { title: '子', folderId: inner.id }) };
    },
    edit: moveAndRemove
  },
  {
    title: '多层：中间的文件夹挪走，下面的文件跟着它留下',
    seed: async ({ create }) => {
      const to = await create(ReparentFolder, folder('新'));
      const outer = await create(ReparentFolder, folder('外'));
      const middle = await create(ReparentFolder, folder('中', outer));
      await create(ReparentFile, { title: '子', folderId: middle.id });
      return { to, outer, middle };
    },
    edit: async ({ update, remove }, { to, outer, middle }) => {
      await update(middle, { parentId: to.id });
      await remove(outer);
    }
  },
  {
    title: '树：节点提到最上层，旧上级删掉',
    seed: async ({ create }) => {
      const parent = await create(ReparentFolder, folder('上级'));
      return { parent, child: await create(ReparentFolder, folder('下级', parent)) };
    },
    edit: async ({ update, remove }, { parent, child }) => {
      await update(child, { parentId: null });
      await remove(parent);
    }
  },
  {
    title: '树：节点提到最上层，又接手旧上级的名字',
    seed: async ({ create }) => {
      const parent = await create(ReparentFolder, folder('上级'));
      return { parent, child: await create(ReparentFolder, folder('下级', parent)) };
    },
    edit: async ({ update, remove }, { parent, child }) => {
      await update(child, { parentId: null });
      await remove(parent);
      await update(child, { title: '上级' });
    }
  },
  {
    title: '挪走的文件接手同一批里删掉的另一个文件的名字',
    seed: async writer => {
      const rows = await seedChild(ReparentFile)(writer);
      return { ...rows, other: await writer.create(ReparentFile, { title: '另一个', folderId: rows['from'].id }) };
    },
    edit: async ({ update, remove }, { from, to, child, other }) => {
      await update(child, { folderId: to.id });
      await remove(other);
      await update(child, { title: '另一个' });
      await remove(from);
    }
  },
  {
    title: '一对一：封面挪到另一个文件夹，那里原来的封面删掉',
    seed: async writer => {
      const rows = await seedChild(ReparentCover)(writer);
      return { ...rows, other: await writer.create(ReparentCover, { title: '原来的', folderId: rows['to'].id }) };
    },
    edit: async ({ update, remove }, { from, to, child, other }) => {
      await remove(other);
      await update(child, { folderId: to.id });
      await remove(from);
    }
  },
  {
    title: '一个父行下的便签挪走一张、删掉一张，父行删掉',
    seed: async writer => {
      const rows = await seedChild(ReparentNote)(writer);
      return { ...rows, other: await writer.create(ReparentNote, { title: '删掉的', folderId: rows['from'].id }) };
    },
    edit: async ({ update, remove }, { from, to, child, other }) => {
      await update(child, { folderId: to.id });
      await remove(other);
      await remove(from);
    }
  },
  {
    title: 'RESTRICT：同一批里新建的文件夹和里面的便签',
    seed: async () => ({}),
    edit: async ({ create }) => {
      const created = await create(ReparentFolder, folder('新建'));
      await create(ReparentNote, { title: '子', folderId: created.id });
    }
  },
  {
    title: '复合外键：包裹换格子，旧格子删掉',
    seed: async ({ create }) => ({
      from: await create(UniqueOrderPlace, { site: '东', slot: '1' }),
      to: await create(UniqueOrderPlace, { site: '东', slot: '2' }),
      child: await create(ReparentParcel, { title: '子', site: '东', slot: '1' })
    }),
    edit: async ({ update, remove }, { from, child }) => {
      await update(child, { slot: '2' });
      await remove(from);
    }
  }
];

const localAdapterOf = async (rx: AiaoRx): Promise<LocalAiaoRxAdapter> =>
  (await rx.getAdapter(rx.config.sync.local!.adapter)) as unknown as LocalAiaoRxAdapter;

const MISSING_ID = '00000000-0000-7000-8000-000000000000';

const COLUMNS = new Map<EntityType, readonly string[]>([
  [ReparentFolder, ['id', 'title', 'parentId']],
  [ReparentFile, ['id', 'title', 'folderId']],
  [ReparentNote, ['id', 'title', 'folderId']],
  [ReparentLabel, ['id', 'title', 'folderId']],
  [ReparentCover, ['id', 'title', 'folderId']],
  [UniqueOrderPlace, ['id', 'site', 'slot']],
  [ReparentParcel, ['id', 'title', 'site', 'slot']]
]);

/** 全部业务表现在的样子 */
const stateOf = async (rx: AiaoRx): Promise<Record<string, unknown[][]>> => {
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => {
    const state: Record<string, unknown[][]> = {};
    for (const [Type, columns] of COLUMNS) {
      const list = columns.map(column => `"${column}"`).join(', ');
      const { rows } = await executor.query(`SELECT ${list} FROM ${executor.tableRef(Type)} ORDER BY "id"`);
      state[getEntityMetadata(Type).name] = rows.map(row => [...row]);
    }
    return state;
  }, false);
};

const directWriter = (rx: AiaoRx): Writer => ({
  create: async (Type, values) => {
    const row = Object.assign(new Type(), values) as InstanceType<typeof Type>;
    await rx.entityManager.save(row);
    return row;
  },
  update: async (row, values) => {
    await rx.entityManager.save(Object.assign(row, values));
  },
  remove: async row => {
    await rx.entityManager.remove(row);
  }
});

const changeKeyOf = (row: Row): string => {
  const { namespace, name } = getEntityMetadata(row.constructor as EntityType);
  return getAiaoRxChangeKey({ namespace, entity: name, entityId: row.id } as IAiaoRxChange);
};

/** 按拉取的方式写入一批：不记变更日志 */
const pullInto = async (rx: AiaoRx, actions: SwitchVersionActions): Promise<void> => {
  const adapter = await localAdapterOf(rx);
  await adapter.transaction(executor => executor.mergeChanges(actions, undefined, true));
};

/** 一条分支上记下的变更折叠成净变更，和拉取落库前做的一样 */
const netChangesOn = async (rx: AiaoRx, branchId: string): Promise<SwitchVersionActions> => {
  const adapter = await localAdapterOf(rx);
  const changes = await adapter.getRepository(AiaoRxChange).find({
    where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branchId }] }
  });
  return compactChanges(changes);
};

/**
 * 改挂与删除的重放次序契约。
 *
 * @param factory - 被测 adapter 的接入点
 */
export const describeReparentWriteOrder = (factory: CheckConstraintSuiteFactory): void => {
  const withDatabase = async (
    run: (rx: AiaoRx, versionManager: CheckConstraintSuiteVersionManager, writer: Writer) => Promise<void>
  ): Promise<void> => {
    const { rx, versionManager, dispose } = await factory.createDatabase({
      dbName: `reparent-order-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entities: reparentFixtures,
      history: true
    });
    if (!versionManager) throw new Error('runner 没有按 history: true 交回 versionManager');
    try {
      await run(rx, versionManager, directWriter(rx));
    } finally {
      await dispose();
    }
  };

  /** 铺好起始行，在 `reparent` 分支上改完，交回改前改后的样子；当前分支留在 `reparent` */
  const editOnBranch = async (
    { seed, edit }: Scenario,
    rx: AiaoRx,
    versionManager: CheckConstraintSuiteVersionManager,
    writer: Writer
  ) => {
    const rows = await seed(writer);
    const initial = await stateOf(rx);
    await versionManager.createBranch('reparent');
    await versionManager.switchBranch('reparent');
    await edit(writer, rows);
    return { initial, edited: await stateOf(rx) };
  };

  describe(`改挂与删除的重放次序（${factory.name}）`, () => {
    for (const scenario of SCENARIOS) {
      it(`切走再切回：${scenario.title}`, () =>
        withDatabase(async (rx, versionManager, writer) => {
          const { initial, edited } = await editOnBranch(scenario, rx, versionManager, writer);
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          expect(await stateOf(rx)).toEqual(initial);
          await versionManager.switchBranch('reparent');
          expect(await stateOf(rx)).toEqual(edited);
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          expect(await stateOf(rx)).toEqual(initial);
        }));

      for (const strategy of ['squash', 'normal'] as const) {
        it(`合并（${strategy}）：${scenario.title}`, () =>
          withDatabase(async (rx, versionManager, writer) => {
            const { edited } = await editOnBranch(scenario, rx, versionManager, writer);
            await versionManager.switchBranch(MAIN_BRANCH_ID);
            await versionManager.mergeBranch('reparent', { strategy });
            expect(await stateOf(rx)).toEqual(edited);
          }));
      }

      it(`同一事务写入后整组撤销再重做：${scenario.title}`, () =>
        withDatabase(async (rx, versionManager, writer) => {
          const rows = await scenario.seed(writer);
          const initial = await stateOf(rx);
          const adapter = await localAdapterOf(rx);
          await adapter.transaction(executor =>
            scenario.edit(
              {
                create: async (Type, values) => {
                  const row = Object.assign(new Type(), values) as InstanceType<typeof Type>;
                  await executor.saveMany([row]);
                  return row;
                },
                update: async (row, values) => {
                  await executor.saveMany([Object.assign(row, values)]);
                },
                remove: async row => {
                  await executor.removeMany([row]);
                }
              },
              rows
            )
          );
          const edited = await stateOf(rx);

          await versionManager.history().undo();
          expect(await stateOf(rx)).toEqual(initial);
          await versionManager.history().redo();
          expect(await stateOf(rx)).toEqual(edited);
        }));

      it(`按拉取的方式整批写入（不记变更日志）：${scenario.title}`, () =>
        withDatabase(async (rx, versionManager, writer) => {
          const { edited } = await editOnBranch(scenario, rx, versionManager, writer);
          const net = await netChangesOn(rx, 'reparent');
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          await pullInto(rx, net);
          expect(await stateOf(rx)).toEqual(edited);
        }));
    }

    it('RESTRICT：文件夹和里面的便签都要删，变更里文件夹写在前面', () =>
      withDatabase(async (rx, _versionManager, { create }) => {
        const removed = await create(ReparentFolder, folder('旧'));
        const note = await create(ReparentNote, { title: '子', folderId: removed.id });
        const gone = { patch: null, inversePatch: null };
        await pullInto(rx, {
          deletes: new Map([
            [changeKeyOf(removed), gone],
            [changeKeyOf(note), gone]
          ]),
          updates: new Map(),
          inserts: new Map()
        });
        const state = await stateOf(rx);
        expect(state['ReparentFolder']).toEqual([]);
        expect(state['ReparentNote']).toEqual([]);
      }));

    it('变更里只写了最外层的删除：中间一层照旧级联，挪走的文件留下', () =>
      withDatabase(async (rx, _versionManager, { create }) => {
        const to = await create(ReparentFolder, folder('新'));
        const outer = await create(ReparentFolder, folder('外'));
        const inner = await create(ReparentFolder, folder('内', outer));
        const moved = await create(ReparentFile, { title: '挪走的', folderId: inner.id });
        await create(ReparentFile, { title: '留下的', folderId: inner.id });

        await pullInto(rx, {
          deletes: new Map([[changeKeyOf(outer), { patch: null, inversePatch: null }]]),
          updates: new Map([[changeKeyOf(moved), { patch: { folderId: to.id }, inversePatch: null }]]),
          inserts: new Map()
        });
        const state = await stateOf(rx);
        expect(state['ReparentFolder']).toEqual([[to.id, '新', null]]);
        expect(state['ReparentFile']).toEqual([[moved.id, '挪走的', to.id]]);
      }));

    it('挪走的一行写不进去：整批失败，旧父行和子行都还在', () =>
      withDatabase(async (rx, _versionManager, { create }) => {
        const from = await create(ReparentFolder, folder('旧'));
        const moved = await create(ReparentFile, { title: '子', folderId: from.id });
        const before = await stateOf(rx);

        const failure = await pullInto(rx, {
          deletes: new Map([[changeKeyOf(from), { patch: null, inversePatch: null }]]),
          updates: new Map([[changeKeyOf(moved), { patch: { folderId: MISSING_ID }, inversePatch: null }]]),
          inserts: new Map()
        }).then(
          () => undefined,
          (error: unknown) => error
        );
        expect(failure).toBeInstanceOf(Error);
        expect(await stateOf(rx)).toEqual(before);
      }));

    it('推迟的删除照样发出事件，带着删除时那一行的样子', () =>
      withDatabase(async (rx, versionManager, writer) => {
        const { from, to, child } = await seedChild(ReparentFile)(writer);
        const empty = await writer.create(ReparentFolder, folder('空的'));
        await versionManager.createBranch('reparent');
        await versionManager.switchBranch('reparent');
        await writer.update(child, { folderId: to.id });
        await writer.remove(from);
        await writer.remove(empty);
        await versionManager.switchBranch(MAIN_BRANCH_ID);
        const removed: unknown[] = [];
        rx.addEventListener(ENTITY_LOCAL_REMOVE_EVENT, ({ entities }) => {
          removed.push(...entities.map(({ id, inversePatch }) => [id, (inversePatch as Values)['title']]));
        });
        await versionManager.switchBranch('reparent');
        expect(removed).toEqual(
          expect.arrayContaining([
            [from.id, '旧'],
            [empty.id, '空的']
          ])
        );
        expect(removed).toHaveLength(2);
      }));
  });
};
