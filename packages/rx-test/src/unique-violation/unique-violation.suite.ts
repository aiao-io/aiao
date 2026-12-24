/**
 * @fileoverview 唯一冲突归一的契约套件（US-105 AC#3 / #4 / #6 / #16）。
 *
 * SQLite family 与 PGlite 各跑一份，全部走真实引擎：
 * - 每种唯一约束在新增、修改、批量新增、批量修改四条写入路径上都归一成 `AiaoRxUniqueViolationError`，
 *   `namespace` / `entity` / `fields` 两端相同；
 * - 主键冲突与高级唯一索引原样抛出；
 * - 被拒的写入不改动库里已有的记录。
 */

import { AiaoRxUniqueViolationError, type AiaoRx, type EntityType } from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { generateTestDbName } from '../testing/generate-test-db-name.js';
import {
  UniqueViolationAdvanced,
  uniqueViolationFixtures,
  UniqueViolationItem,
  UniqueViolationSlot
} from './fixtures.js';
import type { UniqueViolationSuiteDatabase, UniqueViolationSuiteFactory } from './types.js';

/** 两行只在被测约束上相撞：`taken` 是已有行的值，`incoming` 是新行的值（缺省与 `taken` 相同）。 */
interface ConflictCase {
  readonly name: string;
  readonly fields: readonly string[];
  readonly taken: Partial<UniqueViolationItem>;
  readonly incoming?: Partial<UniqueViolationItem>;
}

/** 外键用例要引用真实存在的行，建库后才有 id，用占位标出要替换的字段。 */
const SLOT_FIELDS = ['slotId', 'badgeId'] as const;

const CONFLICTS: readonly ConflictCase[] = [
  { name: '唯一属性', fields: ['label'], taken: { label: '办公设备' } },
  { name: '联合唯一索引', fields: ['category', 'code'], taken: { category: 'A', code: '01' } },
  { name: '条件唯一索引', fields: ['batch'], taken: { batch: 'B-1', state: 'released' } },
  {
    name: 'normalized 唯一索引（大小写不同也算重复）',
    fields: ['title', 'variant'],
    taken: { title: 'ReadMe', variant: null },
    incoming: { title: 'readme', variant: null }
  },
  {
    name: 'normalized 的条件唯一索引',
    fields: ['alias'],
    taken: { alias: 'Main', state: 'released' },
    incoming: { alias: 'main', state: 'released' }
  },
  { name: '一对一外键（自定义列名）', fields: ['slotId'], taken: { slotId: 'slot' } },
  { name: 'unique 的多对一外键', fields: ['badgeId'], taken: { badgeId: 'slot' } }
];

/** 写入被拒的错误；写入成功时用例失败。 */
const rejectionOf = async (write: Promise<unknown>): Promise<unknown> => {
  try {
    await write;
  } catch (error) {
    return error;
  }
  return expect.unreachable('重复的写入应当被拒绝');
};

const expectUniqueViolation = (error: unknown, fields: readonly string[]): void => {
  expect(error).toBeInstanceOf(AiaoRxUniqueViolationError);
  expect(error).toMatchObject({
    namespace: 'unique-violation-fixtures',
    entity: 'UniqueViolationItem',
    field: fields[0],
    fields
  });
  const { cause, message } = error as AiaoRxUniqueViolationError;
  expect(cause).toBeInstanceOf(Error);
  expect(message).toBe(cause.message);
};

/** 主键冲突的原文：SQLite 报 `表.id`（撞上含主键的索引时后面还有别的列），PG 报 `表_pkey`。 */
const PRIMARY_KEY_CONFLICT = /UNIQUE constraint failed: \S+\.id(?:, \S+)?$|unique constraint "\w+_pkey"/;
/** 显式 `method` 的唯一索引冲突的原文：SQLite 报 `表.code`，PG 报索引名。 */
const ADVANCED_INDEX_CONFLICT = /UNIQUE constraint failed: \S+\.code$|unique constraint "sx_\w+"/;

/** 引擎的原始唯一冲突：错误类没有归一，消息仍是数据库的原文，撞的就是用例指定的那条约束。 */
const expectRawUniqueConflict = (error: unknown, conflict: RegExp): void => {
  expect(error).not.toBeInstanceOf(AiaoRxUniqueViolationError);
  expect((error as Error).message).toMatch(conflict);
};

const countRows = async (rx: AiaoRx, EntityClass: EntityType, where: Record<string, unknown>): Promise<number> => {
  const local = await rx.getAdapter(rx.config.sync.local!.adapter);
  const rules = Object.entries(where).map(([field, value]) => ({ field, operator: '=', value }));
  return local.getRepository(EntityClass).count({ where: { combinator: 'and', rules } } as never);
};

/**
 * 运行唯一冲突归一的契约套件。
 *
 * @param options - `factory` 是被测 adapter 的接入点
 */
export const runUniqueViolationSuite = ({ factory }: { readonly factory: UniqueViolationSuiteFactory }): void => {
  describe(`唯一冲突归一（${factory.name}）`, () => {
    let database: UniqueViolationSuiteDatabase;
    let rx: AiaoRx;
    let slotId: string;
    let sequence: number;

    beforeEach(async () => {
      database = await factory.createDatabase({
        dbName: generateTestDbName('unique_violation'),
        entities: uniqueViolationFixtures
      });
      rx = database.rx;
      sequence = 0;
      const slot = new UniqueViolationSlot({ label: '工位' });
      await rx.entityManager.save(slot);
      slotId = slot.id;
    });

    afterEach(async () => {
      await database.dispose();
    });

    /** 把外键占位换成真实存在的行。 */
    const resolve = (values: Partial<UniqueViolationItem>): Partial<UniqueViolationItem> => ({
      ...values,
      ...Object.fromEntries(SLOT_FIELDS.filter(field => values[field]).map(field => [field, slotId]))
    });

    /** 与其他行都不重复的一行，只覆盖用例关心的字段。 */
    const item = (values: Partial<UniqueViolationItem> = {}): UniqueViolationItem => {
      sequence += 1;
      return new UniqueViolationItem({
        label: `label-${sequence}`,
        title: `title-${sequence}`,
        // normalized 把 NULL 当空串比较：不填的话，两条 released 行会先撞上别名的约束
        alias: `alias-${sequence}`,
        ...resolve(values)
      });
    };

    const seed = async (values: Partial<UniqueViolationItem> = {}): Promise<UniqueViolationItem> => {
      const entity = item(values);
      await rx.entityManager.save(entity);
      return entity;
    };

    describe.each(CONFLICTS)('$name', ({ fields, taken, incoming = taken }) => {
      it('新增重复记录', async () => {
        await seed(taken);

        expectUniqueViolation(await rejectionOf(rx.entityManager.save(item(incoming))), fields);
        expect(await countRows(rx, UniqueViolationItem, {})).toBe(1);
      });

      it('把已保存的记录改成重复', async () => {
        await seed(taken);
        const other = await seed();
        const { label, title } = other;
        Object.assign(other, resolve(incoming));

        expectUniqueViolation(await rejectionOf(rx.entityManager.save(other)), fields);
        // 库里那一行还是改之前的样子
        expect(await countRows(rx, UniqueViolationItem, { id: other.id, label, title })).toBe(1);
      });

      it('批量新增：整批被拒', async () => {
        await seed(taken);

        const error = await rejectionOf(rx.entityManager.saveMany([item(), item(incoming)]));

        expectUniqueViolation(error, fields);
        expect(await countRows(rx, UniqueViolationItem, {})).toBe(1);
      });

      it('批量修改：整批被拒', async () => {
        await seed(taken);
        const first = await seed();
        const second = await seed();
        const { title } = first;
        first.title = `${title}-edited`;
        Object.assign(second, resolve(incoming));

        expectUniqueViolation(await rejectionOf(rx.entityManager.saveMany([first, second])), fields);
        expect(await countRows(rx, UniqueViolationItem, { id: first.id, title })).toBe(1);
      });
    });

    it('同时保存两条同名记录：恰好一条成功，另一条报唯一冲突', async () => {
      const results = await Promise.allSettled([
        rx.entityManager.save(item({ label: '办公设备' })),
        rx.entityManager.save(item({ label: '办公设备' }))
      ]);

      const rejected = results.filter(result => result.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expectUniqueViolation(rejected[0].reason, ['label']);
      expect(await countRows(rx, UniqueViolationItem, { label: '办公设备' })).toBe(1);
    });

    it('同一批里两条新记录互相重复：整批被拒', async () => {
      const error = await rejectionOf(
        rx.entityManager.saveMany([item({ label: '办公设备' }), item({ label: '办公设备' })])
      );

      expectUniqueViolation(error, ['label']);
      expect(await countRows(rx, UniqueViolationItem, {})).toBe(0);
    });

    describe('适配器直调 saveMany', () => {
      /** 不经 `entityManager`：各适配器的 `saveMany` 可以有自己的写入语句，归一不能漏在那里。 */
      const adapterSaveMany = async (entities: UniqueViolationItem[]): Promise<unknown> => {
        const local = await rx.getAdapter(rx.config.sync.local!.adapter);
        return local.saveMany(entities);
      };

      it.each([
        { name: '唯一属性', fields: ['label'], taken: { label: '办公设备' } },
        { name: '联合唯一索引', fields: ['category', 'code'], taken: { category: 'A', code: '01' } }
      ])('$name：归一到全部字段，整批被拒', async ({ fields, taken }) => {
        await seed(taken);

        expectUniqueViolation(await rejectionOf(adapterSaveMany([item(), item(taken)])), fields);
        expect(await countRows(rx, UniqueViolationItem, {})).toBe(1);
      });

      it('重复主键：原样抛出，不改写已有的那一行', async () => {
        const { id, label } = await seed();
        const duplicate = item();
        Reflect.set(duplicate, 'id', id);

        expectRawUniqueConflict(await rejectionOf(adapterSaveMany([item(), duplicate])), PRIMARY_KEY_CONFLICT);
        expect(await countRows(rx, UniqueViolationItem, {})).toBe(1);
        expect(await countRows(rx, UniqueViolationItem, { id, label })).toBe(1);
      });
    });

    describe('原样抛出', () => {
      const withId = (id: string): UniqueViolationItem => {
        const entity = item();
        Reflect.set(entity, 'id', id);
        return entity;
      };

      it('主键冲突：新增', async () => {
        const { id } = await seed();
        expectRawUniqueConflict(await rejectionOf(rx.entityManager.save(withId(id))), PRIMARY_KEY_CONFLICT);
      });

      it('主键冲突：批量新增', async () => {
        const { id } = await seed();
        expectRawUniqueConflict(
          await rejectionOf(rx.entityManager.saveMany([item(), withId(id)])),
          PRIMARY_KEY_CONFLICT
        );
      });

      it('主键冲突同时撞上含主键的联合唯一索引：新增与批量新增', async () => {
        const duplicate = (): UniqueViolationSlot => {
          const slot = new UniqueViolationSlot({ label: '工位' });
          Reflect.set(slot, 'id', slotId);
          return slot;
        };

        expectRawUniqueConflict(await rejectionOf(rx.entityManager.save(duplicate())), PRIMARY_KEY_CONFLICT);
        expectRawUniqueConflict(
          await rejectionOf(rx.entityManager.saveMany([new UniqueViolationSlot({ label: '备用' }), duplicate()])),
          PRIMARY_KEY_CONFLICT
        );
        expect(await countRows(rx, UniqueViolationSlot, {})).toBe(1);
      });

      it('显式声明 method 的唯一索引：新增、修改、批量新增与批量修改', async () => {
        const advanced = async (code: string): Promise<UniqueViolationAdvanced> => {
          const entity = new UniqueViolationAdvanced({ code });
          await rx.entityManager.save(entity);
          return entity;
        };
        await advanced('A');
        const second = await advanced('B');
        const third = await advanced('C');
        const expectRaw = async (write: Promise<unknown>): Promise<void> =>
          expectRawUniqueConflict(await rejectionOf(write), ADVANCED_INDEX_CONFLICT);

        await expectRaw(rx.entityManager.save(new UniqueViolationAdvanced({ code: 'A' })));
        await expectRaw(
          rx.entityManager.saveMany([
            new UniqueViolationAdvanced({ code: 'A' }),
            new UniqueViolationAdvanced({ code: 'D' })
          ])
        );
        second.code = 'A';
        await expectRaw(rx.entityManager.save(second));
        third.code = 'E';
        await expectRaw(rx.entityManager.saveMany([third, second]));
        expect(await countRows(rx, UniqueViolationAdvanced, {})).toBe(3);
      });
    });
  });
};
