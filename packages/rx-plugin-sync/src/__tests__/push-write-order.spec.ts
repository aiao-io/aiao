/**
 * @fileoverview 推送次序的纯函数：一段变更日志排成哪几步、每步里谁先谁后。真库上的结果见 `rx-adapter-pglite` 的同名用例。
 */
import {
  AiaoRxChange,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  OnDeleteAction,
  PropertyType,
  RelationKind
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { restatedAt } from '../pending-merge.js';
import { entryIdOf } from '../push-entries.js';
import { rowsToRead } from '../push-unique-values.js';
import { arrangePushSteps, type PushStep, type PushTable } from '../push-write-order.js';

const parentOf = <N extends Uncapitalize<string>, E extends Capitalize<string>>(
  name: N,
  mappedEntity: E,
  onDelete: OnDeleteAction
) =>
  ({ name, kind: RelationKind.MANY_TO_ONE, mappedEntity, mappedProperty: 'unused', nullable: true, onDelete }) as const;

const title = { name: 'title', type: PropertyType.string } as const;

@Entity({
  name: 'OrderFolder',
  properties: [title],
  relations: [parentOf('parent', 'OrderFolder', OnDeleteAction.CASCADE)]
})
class OrderFolder extends EntityBase {}

@Entity({
  name: 'OrderFile',
  properties: [title],
  relations: [parentOf('folder', 'OrderFolder', OnDeleteAction.CASCADE)]
})
class OrderFile extends EntityBase {}

@Entity({
  name: 'OrderNote',
  properties: [title],
  relations: [
    parentOf('folder', 'OrderFolder', OnDeleteAction.SET_NULL),
    parentOf('origin', 'OrderFolder', OnDeleteAction.SET_DEFAULT)
  ]
})
class OrderNote extends EntityBase {}

/** 名字唯一的上级：`tenant` + `code` 也唯一 */
@Entity({
  name: 'OrderShelf',
  properties: [
    { ...title, unique: true },
    { name: 'tenant', type: PropertyType.string },
    { name: 'code', type: PropertyType.string }
  ],
  indexes: [{ name: 'order_shelf_code', properties: ['tenant', 'code'], unique: true }],
  relations: [parentOf('parent', 'OrderShelf', OnDeleteAction.CASCADE)]
})
class OrderShelf extends EntityBase {}

@Entity({
  name: 'OrderBook',
  properties: [title],
  relations: [parentOf('shelf', 'OrderShelf', OnDeleteAction.CASCADE)]
})
class OrderBook extends EntityBase {}

/** 还有借条就不许删书架 */
@Entity({
  name: 'OrderLoan',
  properties: [title],
  relations: [parentOf('shelf', 'OrderShelf', OnDeleteAction.RESTRICT)]
})
class OrderLoan extends EntityBase {}

/** 用租户加编号两列引用书架，不引用它的 id */
@Entity({
  name: 'OrderLabel',
  properties: [
    { name: 'tenant', type: PropertyType.string },
    { name: 'shelfCode', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'order_label_shelf',
      properties: ['tenant', 'shelfCode'],
      mappedEntity: 'OrderShelf',
      mappedProperties: ['tenant', 'code']
    }
  ]
})
class OrderLabel extends EntityBase {}

/** 用租户加 id 两列引用书架 */
@Entity({
  name: 'OrderSeat',
  properties: [
    { name: 'tenant', type: PropertyType.string },
    { name: 'shelfId', type: PropertyType.uuid }
  ],
  foreignKeys: [
    {
      name: 'order_seat_shelf',
      properties: ['tenant', 'shelfId'],
      mappedEntity: 'OrderShelf',
      mappedProperties: ['tenant', 'id']
    }
  ]
})
class OrderSeat extends EntityBase {}

/** 空值也算重复的唯一索引 */
@Entity({
  name: 'OrderSlot',
  properties: [{ name: 'place', type: PropertyType.string, nullable: true }],
  indexes: [{ name: 'order_slot_place', properties: ['place'], unique: true, normalized: true }],
  relations: [parentOf('parent', 'OrderSlot', OnDeleteAction.CASCADE)]
})
class OrderSlot extends EntityBase {}

/** 唯一索引建在 JSON 里的一个键上：算不出一行占着什么值 */
@Entity({
  name: 'OrderTicket',
  properties: [{ name: 'extra', type: PropertyType.json }],
  indexes: [
    {
      ...{ name: 'order_ticket_code', unique: true },
      expression: { kind: 'jsonScalar', property: 'extra', key: 'code', dataType: 'string', jsonText: true }
    }
  ],
  relations: [parentOf('parent', 'OrderTicket', OnDeleteAction.CASCADE)]
})
class OrderTicket extends EntityBase {}

/** 同一个上级下面不能重名 */
@Entity({
  name: 'OrderTree',
  properties: [title],
  indexes: [{ name: 'order_tree_title', properties: ['parentId', 'title'], unique: true }],
  relations: [parentOf('parent', 'OrderTree', OnDeleteAction.CASCADE)]
})
class OrderTree extends EntityBase {}

/** 已发布的不能重名，草稿随意 */
@Entity({
  name: 'OrderDoc',
  properties: [
    title,
    { name: 'state', type: PropertyType.string },
    { name: 'reviewer', type: PropertyType.string, nullable: true },
    { name: 'author', type: PropertyType.string, nullable: true }
  ],
  indexes: [
    {
      ...{ name: 'order_doc_released', properties: ['title'], unique: true },
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }
    },
    {
      ...{ name: 'order_doc_own', properties: ['reviewer'], unique: true },
      where: { combinator: 'or', rules: [{ field: 'reviewer', operator: '=', ref: 'author' }] }
    }
  ]
})
class OrderDoc extends EntityBase {}

/** 置顶的不能重名 */
@Entity({
  name: 'OrderPin',
  properties: [title, { name: 'pinned', type: PropertyType.boolean }],
  indexes: [
    {
      ...{ name: 'order_pin_title', properties: ['title'], unique: true },
      where: { combinator: 'and', rules: [{ field: 'pinned', operator: '=', value: true }] }
    }
  ]
})
class OrderPin extends EntityBase {}

@Entity({
  name: 'OrderPage',
  properties: [title],
  relations: [parentOf('doc', 'OrderDoc', OnDeleteAction.CASCADE)]
})
class OrderPage extends EntityBase {}

/** 两列外键，删上级时一起置空 */
@Entity({
  name: 'OrderTag',
  properties: [
    { name: 'tenant', type: PropertyType.string, nullable: true },
    { name: 'shelfCode', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'order_tag_shelf',
      properties: ['tenant', 'shelfCode'],
      mappedEntity: 'OrderShelf',
      mappedProperties: ['tenant', 'code'],
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class OrderTag extends EntityBase {}

/** 删上级时外键改成空或默认值；没有上级的几张也不能重名、一人名下只能有一张没有上级的 */
@Entity({
  name: 'OrderCard',
  properties: [title, { name: 'owner', type: PropertyType.string, nullable: true }],
  indexes: [
    { name: 'order_card_title', properties: ['folderId', 'title'], unique: true, normalized: true },
    { name: 'order_card_origin', properties: ['originId', 'title'], unique: true },
    { name: 'order_card_source', properties: ['sourceId', 'title'], unique: true },
    {
      ...{ name: 'order_card_owner', properties: ['owner'], unique: true },
      where: { combinator: 'and', rules: [{ field: 'boxId', operator: '=', value: null }] }
    }
  ],
  relations: [
    parentOf('folder', 'OrderFolder', OnDeleteAction.SET_NULL),
    parentOf('origin', 'OrderFolder', OnDeleteAction.SET_DEFAULT),
    parentOf('source', 'OrderFolder', OnDeleteAction.SET_NULL),
    parentOf('box', 'OrderFolder', OnDeleteAction.SET_NULL)
  ]
})
class OrderCard extends EntityBase {}

type Row = Record<string, unknown>;
interface ChangeOptions {
  readonly branchId?: string;
  readonly transactionId?: string;
  /** 拉取时补记的，不是动手改的 */
  readonly restated?: boolean;
}

/** 一串按先后发生的变更；编号就是次序，从 1 起 */
class Log {
  readonly #changes: AiaoRxChange[] = [];
  readonly #rows = new Map<string, Row>();

  /** 本机现在的一行：日志里没写到的字段从这里看 */
  now(id: string, values: Row): this {
    this.#rows.set(id, values);
    return this;
  }

  create(EntityClass: EntityType, id: string, values: Row = {}, options?: ChangeOptions): this {
    return this.#add(EntityClass, 'INSERT', id, { id, ...values }, null, options);
  }

  edit(EntityClass: EntityType, id: string, before: Row, after: Row, options?: ChangeOptions): this {
    return this.#add(EntityClass, 'UPDATE', id, after, before, options);
  }

  remove(EntityClass: EntityType, id: string, before: Row = {}, options?: ChangeOptions): this {
    return this.#add(EntityClass, 'DELETE', id, null, { id, ...before }, options);
  }

  /** 逐表的待推变更，表按给出的次序 */
  tables(...classes: readonly EntityType[]): PushTable[] {
    return classes.map(getEntityMetadata).map(metadata => ({
      metadata,
      localChanges: this.#changes.filter(({ entity }) => entity === metadata.name),
      currentRows: this.#rows
    }));
  }

  #add(
    EntityClass: EntityType,
    type: AiaoRxChange['type'],
    entityId: string,
    patch: Row | null,
    inversePatch: Row | null,
    { branchId = 'main', transactionId, restated = false }: ChangeOptions = {}
  ): this {
    const { namespace, name } = getEntityMetadata(EntityClass);
    const change = Object.create(AiaoRxChange.prototype) as AiaoRxChange;
    const id = this.#changes.length + 1;
    const updatedAt = new Date(Date.UTC(2026, 0) + id);
    Object.assign(change, {
      ...{ id, namespace, entity: name, entityId, type, patch, inversePatch, branchId },
      ...{ transactionId: transactionId ?? null, createdAt: restated ? restatedAt() : updatedAt, updatedAt }
    });
    this.#changes.push(change);
    return this;
  }
}

const VERBS = { inserts: '建', updates: '改', deletes: '删' } as const;

/** 每一步写了哪几行；空的步骤略去 */
const outlineOf = (steps: readonly PushStep<PushTable>[]): string[][] =>
  steps
    .map(({ entries }) => [...entries.values()].flat().map(entry => `${VERBS[entry.actionKind]} ${entryIdOf(entry)}`))
    .filter(lines => lines.length > 0);

const arrange = (log: Log, ...classes: readonly EntityType[]): string[][] =>
  outlineOf(arrangePushSteps(log.tables(...classes), ['main']));

describe('先删还是后删', () => {
  it('没有行离开的先删；有行离开的等它们到了新位置再删', () => {
    const log = new Log()
      .create(OrderFolder, '新')
      .edit(OrderFile, '文件', { folderId: '旧' }, { folderId: '新' })
      .remove(OrderFolder, '旧')
      .remove(OrderFolder, '空的');
    expect(arrange(log, OrderFolder, OrderFile)).toEqual([['删 空的'], ['建 新', '改 文件'], ['删 旧']]);
  });

  it('里层要最后才删，外层跟着等', () => {
    const log = new Log()
      .edit(OrderFile, '文件', { folderId: '里层' }, { folderId: null })
      .remove(OrderFolder, '里层', { parentId: '外层' })
      .remove(OrderFolder, '外层', { parentId: null });
    expect(arrange(log, OrderFolder, OrderFile)).toEqual([['改 文件'], ['删 里层', '删 外层']]);
  });

  it('挪了两次：远端可能还停在哪一处，经过的上级都等', () => {
    const log = new Log()
      .edit(OrderFile, '文件', { folderId: '一' }, { folderId: '二' })
      .edit(OrderFile, '文件', { folderId: '二' }, { folderId: '三' })
      .remove(OrderFolder, '一')
      .remove(OrderFolder, '二');
    expect(arrange(log, OrderFolder, OrderFile)).toEqual([['改 文件'], ['删 一', '删 二']]);
  });

  it('几个文件从同一个文件夹离开：文件夹删一次，它的上级也等', () => {
    const log = new Log()
      .edit(OrderFile, '一', { folderId: '里层' }, { folderId: '新' })
      .edit(OrderFile, '二', { folderId: '里层' }, { folderId: '新' })
      .remove(OrderFolder, '外层')
      .remove(OrderFolder, '里层', { parentId: '外层' });
    expect(arrange(log, OrderFolder, OrderFile)).toEqual([
      ['改 一', '改 二'],
      ['删 里层', '删 外层']
    ]);
  });

  it('外键是 SET NULL、SET DEFAULT 的不用等', () => {
    const log = new Log()
      .edit(OrderNote, '便签', { folderId: '旧', originId: '旧' }, { folderId: '新', originId: '新' })
      .remove(OrderFolder, '旧');
    expect(arrange(log, OrderFolder, OrderNote)).toEqual([['删 旧'], ['改 便签']]);
  });

  // 等它离开再删，会让「删掉照片、里面也有一个照片」每次都停在唯一冲突：里层要用的名字正占在外层身上
  it.each([
    ['空值也算重复的唯一索引里有它', 'folderId'],
    ['空值不算重复的唯一索引里有它', 'sourceId'],
    ['改成默认值，唯一索引里有它', 'originId'],
    ['唯一索引的条件看它', 'boxId']
  ])('外键是 SET NULL、SET DEFAULT，%s：一样不用等', (_, field) => {
    const log = new Log()
      .now('卡片', { title: '说明', owner: '甲' })
      .edit(OrderCard, '卡片', { [field]: '旧' }, { [field]: '新' })
      .remove(OrderFolder, '旧');
    expect(arrange(log, OrderFolder, OrderCard)).toEqual([['删 旧'], ['改 卡片']]);
  });

  it('几列的外键一起置空，会连累共用的那一列：和 CASCADE 一样等到最后', () => {
    const log = new Log()
      .edit(OrderTag, '标签', { shelfCode: 'A1' }, { shelfCode: 'B2' })
      .remove(OrderShelf, '旧书架', { title: '旧', tenant: '甲', code: 'A1' });
    expect(arrange(log, OrderShelf, OrderTag)).toEqual([['改 标签'], ['删 旧书架']]);
  });

  it('新建的行推过没推过认不出来（回执可能丢了）：它原来的位置照样算，旧上级后删', () => {
    const log = new Log()
      .create(OrderFile, '文件', { folderId: '旧' })
      .edit(OrderFile, '文件', { folderId: '旧' }, { folderId: '新' })
      .remove(OrderFolder, '旧');
    expect(arrange(log, OrderFolder, OrderFile)).toEqual([['建 文件'], ['删 旧']]);
  });

  it('外键引用的不是 id：按写了的那几列认出上级', () => {
    const log = new Log()
      .edit(OrderLabel, '标签', { shelfCode: 'A1' }, { shelfCode: 'B2' })
      .remove(OrderShelf, '旧书架', { title: '旧', tenant: '甲', code: 'A1' })
      .remove(OrderShelf, '别的书架', { title: '别的', tenant: '甲', code: 'C3' });
    expect(arrange(log, OrderShelf, OrderLabel)).toEqual([['删 别的书架'], ['改 标签'], ['删 旧书架']]);
  });

  it('外键里有 id 的只按 id 认上级：书架换过租户之后才挂上去、又连租户一起挪走的，照样等它', () => {
    const log = new Log()
      .edit(OrderShelf, '旧书架', { tenant: '甲' }, { tenant: '乙' })
      .edit(OrderSeat, '座位', { tenant: '甲', shelfId: '别处' }, { tenant: '乙', shelfId: '旧书架' })
      .edit(OrderSeat, '座位', { tenant: '乙', shelfId: '旧书架' }, { tenant: '丙', shelfId: '新书架' })
      .remove(OrderShelf, '旧书架', { title: '旧', tenant: '乙', code: null });
    expect(arrange(log, OrderShelf, OrderSeat)).toEqual([['改 座位'], ['删 旧书架']]);
  });

  it('复合外键有一列是空的，就没有引用谁', () => {
    const log = new Log()
      .edit(OrderLabel, '标签', { tenant: '甲', shelfCode: null }, { tenant: '乙', shelfCode: 'B2' })
      .remove(OrderShelf, '没有编号的书架', { title: '旧', tenant: '甲', code: null });
    expect(arrange(log, OrderShelf, OrderLabel)).toEqual([['删 没有编号的书架'], ['改 标签']]);
  });

  it('同一张表里先删下级', () => {
    const log = new Log()
      .remove(OrderFolder, '外', { parentId: null })
      .remove(OrderFolder, '中', { parentId: '外' })
      .remove(OrderFolder, '里一', { parentId: '中' })
      .remove(OrderFolder, '里二', { parentId: '中' });
    expect(arrange(log, OrderFolder)).toEqual([['删 里一', '删 里二', '删 中', '删 外']]);
  });

  it('谁离开了谁，交给调用方：该离开的没走成，上级就不能删', () => {
    const log = new Log()
      .edit(OrderFile, '文件', { folderId: '里层' }, { folderId: '新' })
      .remove(OrderFolder, '里层', { parentId: '外层' })
      .remove(OrderFolder, '外层');
    const steps = arrangePushSteps(log.tables(OrderFolder, OrderFile), ['main']);
    expect(steps.map(({ action, leaves }) => [action, leaves !== undefined])).toEqual([
      ['DELETE', false],
      ['INSERT', false],
      ['DELETE', true]
    ]);
    const left = [...steps[2].leaves!].map(([child, parents]) => [entryIdOf(child), parents.map(entryIdOf)]);
    expect(left).toEqual([
      ['文件', ['里层']],
      ['里层', ['外层']]
    ]);
  });
});

describe('写入的先后', () => {
  it('新行排在引用它的写入前面，不论先建的是哪个', () => {
    const log = new Log()
      .create(OrderFolder, '里', { parentId: null })
      .create(OrderFolder, '外', { parentId: null })
      .edit(OrderFolder, '里', { parentId: null }, { parentId: '外' })
      .edit(OrderFolder, '原有的', { parentId: null }, { parentId: '里' })
      .edit(OrderFolder, '只改名', { title: '旧' }, { title: '新' });
    expect(arrange(log, OrderFolder)).toEqual([['改 只改名', '建 外', '建 里', '改 原有的']]);
  });

  it('要挪进新行的修改紧跟着那一行，它让出的名字后面的新建才用得上', () => {
    const log = new Log()
      .create(OrderShelf, '外层', { title: 'X' })
      .edit(OrderShelf, '原有的', { title: 'A' }, { title: 'B' })
      .edit(OrderShelf, '原有的', { parentId: null }, { parentId: '外层' })
      .create(OrderShelf, '接手', { title: 'A' })
      .create(OrderShelf, '别的', { title: 'K' });
    expect(arrange(log, OrderShelf)).toEqual([['建 外层', '改 原有的', '建 接手', '建 别的']]);
  });

  it('修改之间接连换名字：先让出的在前', () => {
    const log = new Log()
      .edit(OrderShelf, '三', { title: 'C' }, { title: 'D' })
      .edit(OrderShelf, '二', { title: 'B' }, { title: 'C' })
      .edit(OrderShelf, '一', { title: 'A' }, { title: 'B' })
      .create(OrderShelf, '新', { title: 'A' });
    const reversed = new Log()
      .edit(OrderShelf, '一', { title: 'A' }, { title: '临时' })
      .edit(OrderShelf, '二', { title: 'B' }, { title: 'A' })
      .edit(OrderShelf, '一', { title: '临时' }, { title: 'B2' });
    expect(arrange(log, OrderShelf)).toEqual([['改 三', '改 二', '改 一', '建 新']]);
    expect(arrange(reversed, OrderShelf)).toEqual([['改 一', '改 二']]);
  });

  it('新行中途用过的名字远端没见过：别的新行接手它，不算换手，上级照样在前', () => {
    const together = { transactionId: '一' };
    const log = new Log()
      .create(OrderShelf, '外', { title: '1' })
      .create(OrderShelf, '中', { title: '2', parentId: '外' })
      .create(OrderShelf, '里', { title: '3', parentId: '中' })
      .edit(OrderShelf, '里', { title: '3' }, { title: '4' }, together)
      .edit(OrderShelf, '中', { title: '2' }, { title: '3' }, together)
      .edit(OrderShelf, '外', { title: '1' }, { title: '2' }, together);
    expect(arrange(log, OrderShelf)).toEqual([['建 外', '建 中', '建 里']]);
    const separate = new Log()
      .create(OrderShelf, '里', { title: '无题' })
      .edit(OrderShelf, '里', { title: '无题' }, { title: '小说' })
      .create(OrderShelf, '外', { title: '无题' })
      .edit(OrderShelf, '里', { parentId: null }, { parentId: '外' });
    expect(arrange(separate, OrderShelf)).toEqual([['建 外', '建 里']]);
  });

  it('换手与外键绕成一圈又切不开：圈里照外键的先后，圈外的换手照旧', () => {
    const together = { transactionId: '一' };
    const log = new Log()
      .edit(OrderShelf, '接力二', { title: 'C' }, { title: 'D' }, together)
      .edit(OrderShelf, '接力一', { title: 'B' }, { title: 'C' }, together)
      .edit(OrderShelf, '原有的', { title: 'A' }, { title: 'A2' }, together)
      .create(OrderShelf, '新', { title: 'A' }, together)
      .edit(OrderShelf, '原有的', { parentId: null }, { parentId: '新' }, together);
    expect(arrange(log, OrderShelf)).toEqual([['改 接力二', '改 接力一', '建 新', '改 原有的']]);
  });

  it('新行互相引用：都排得进去，不会转圈', () => {
    const log = new Log().create(OrderFolder, '一', { parentId: '二' }).create(OrderFolder, '二', { parentId: '一' });
    expect(arrange(log, OrderFolder)[0].toSorted()).toEqual(['建 一', '建 二']);
  });

  it('一条 5,000 层的引用链排得开', () => {
    const log = new Log();
    for (let level = 0; level < 5000; level += 1) log.create(OrderFolder, `${level}`, { parentId: `${level + 1}` });
    const [ordered] = arrange(log, OrderFolder);
    expect(ordered.slice(0, 2)).toEqual(['建 4999', '建 4998']);
    expect(ordered).toHaveLength(5000);
  });
});

describe('唯一值要等最后才删的行让出来', () => {
  /** 新书架顶替旧书架：书搬过去，旧的删掉，再改成旧名字 */
  const takeOver = (name: string, transactions: readonly (string | undefined)[] = []): Log =>
    new Log()
      .create(OrderShelf, '新', { title: '临时', tenant: '甲', code: 'N' }, { transactionId: transactions[0] })
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' }, { transactionId: transactions[1] })
      .remove(OrderShelf, '旧', { title: '历史', tenant: '甲', code: 'O' }, { transactionId: transactions[2] })
      .edit(OrderShelf, '新', { title: '临时' }, { title: name }, { transactionId: transactions[3] });

  const CUT = [['建 新', '改 书'], ['删 旧'], ['改 新']];
  const WHOLE = [['建 新', '改 书'], ['删 旧']];

  it('在日志上切开，旧的删掉之后再用它的名字', () => {
    expect(arrange(takeOver('历史'), OrderShelf, OrderBook)).toEqual(CUT);
  });

  it('不撞名就不切', () => {
    expect(arrange(takeOver('别的'), OrderShelf, OrderBook)).toEqual(WHOLE);
  });

  it.each([
    ['History', 'HISTORY'],
    ['ΟΔΟΣ', 'οδος'],
    ['οδοσ', 'ΟΔΟΣ']
  ])('只差大小写也当作同一个名字：%s、%s', (former, next) => {
    const log = new Log()
      .create(OrderShelf, '新', { title: 'tmp' })
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' })
      .remove(OrderShelf, '旧', { title: former })
      .edit(OrderShelf, '新', { title: 'tmp' }, { title: next });
    expect(arrange(log, OrderShelf, OrderBook)).toEqual(CUT);
  });

  it('旧的还没删就用上了只差大小写的名字：索引分大小写，本来就不撞，不切', () => {
    const log = new Log()
      .create(OrderShelf, '新', { title: 'HISTORY' })
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' })
      .remove(OrderShelf, '旧', { title: 'History' });
    expect(arrange(log, OrderShelf, OrderBook)).toEqual(WHOLE);
  });

  it('算不出一行占着什么唯一值：旧的删掉之后才写的，一律当作可能要用', () => {
    const log = new Log()
      .edit(OrderTicket, '下级', { parentId: '旧' }, { parentId: null })
      .remove(OrderTicket, '旧', { extra: { code: 'A1' } })
      .create(OrderTicket, '新', { extra: { code: 'A1' } });
    expect(arrange(log, OrderTicket)).toEqual([['改 下级'], ['删 旧'], ['建 新']]);
  });

  it('让出与用上在同一个事务里：一个事务不拆到两段，不切', () => {
    expect(arrange(takeOver('历史', ['一', '一', '一', '一']), OrderShelf, OrderBook)).toEqual(WHOLE);
  });

  it('用上名字的那个事务在让出之后才开始：切在事务开头，事务不拆开', () => {
    const log = new Log()
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '别处' })
      .remove(OrderShelf, '旧', { title: '历史' })
      .create(OrderBook, '新书', { shelfId: '新' }, { transactionId: '二' })
      .create(OrderShelf, '新', { title: '历史' }, { transactionId: '二' });
    expect(arrange(log, OrderShelf, OrderBook)).toEqual([['改 书'], ['删 旧'], ['建 新', '建 新书']]);
  });

  describe('让出与用上在同一个事务里，别的步骤在事务外面：事务不拆开，整个放进后一段或前一段', () => {
    const together = { transactionId: '一' };

    it('书先搬走：前面的先推，事务里再先删后建', () => {
      const log = new Log()
        .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '别处' })
        .remove(OrderShelf, '旧', { title: '历史' }, together)
        .create(OrderShelf, '新', { title: '历史' }, together);
      expect(arrange(log, OrderShelf, OrderBook)).toEqual([['改 书'], ['删 旧'], ['建 新']]);
    });

    it('先换名，后来才搬书、删旧的：先推换名', () => {
      const log = new Log()
        .edit(OrderShelf, '旧', { title: '历史' }, { title: '历史-旧' }, together)
        .create(OrderShelf, '新', { title: '历史' }, together)
        .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' })
        .remove(OrderShelf, '旧', { title: '历史-旧' });
      expect(arrange(log, OrderShelf, OrderBook)).toEqual([['改 旧', '建 新'], ['改 书'], ['删 旧']]);
    });

    it('先换名，后来才挪进去', () => {
      const log = new Log()
        .edit(OrderShelf, '旧', { title: '历史' }, { title: '历史-旧' }, together)
        .create(OrderShelf, '新', { title: '历史' }, together)
        .edit(OrderShelf, '旧', { parentId: null }, { parentId: '新' });
      expect(arrange(log, OrderShelf)).toEqual([['改 旧', '建 新'], ['改 旧']]);
    });
  });

  describe('切不开时，只等着整行重写的行离开的上级先删', () => {
    const together = { transactionId: '一' };
    /** 一个事务里连上级带下级一起删掉，用原来的 id 重建下级，新的上级用旧名字 */
    const reimport = (EntityClass: EntityType): Log =>
      new Log()
        .remove(EntityClass, '下级', { shelfId: '旧' }, together)
        .remove(OrderShelf, '旧', { title: '历史' }, together)
        .create(OrderShelf, '新', { title: '历史' }, together)
        .create(EntityClass, '下级', { shelfId: '新' }, together);

    it('删掉重建的下级：先删上级，再整行写回来', () => {
      expect(arrange(reimport(OrderBook), OrderShelf, OrderBook)).toEqual([['删 旧'], ['建 新', '建 下级']]);
    });

    it('没有别的行接手名字：照旧等下级离开，它万一被拒，和上级都还在', () => {
      const log = new Log()
        .remove(OrderBook, '下级', { shelfId: '旧' }, together)
        .remove(OrderShelf, '旧', { title: '历史' }, together)
        .create(OrderBook, '下级', { shelfId: '别处' }, together);
      expect(arrange(log, OrderShelf, OrderBook)).toEqual([['建 下级'], ['删 旧']]);
    });

    it('外键是 RESTRICT：下级在，上级就删不掉，不先删；从没推送过的下级，远端没有它', () => {
      expect(arrange(reimport(OrderLoan), OrderShelf, OrderLoan)).toEqual([['建 新', '建 下级'], ['删 旧']]);
      const created = new Log()
        .create(OrderLoan, '下级', { shelfId: '旧' }, together)
        .edit(OrderLoan, '下级', { shelfId: '旧' }, { shelfId: '新' }, together)
        .remove(OrderShelf, '旧', { title: '历史' }, together)
        .create(OrderShelf, '新', { title: '历史' }, together);
      expect(arrange(created, OrderShelf, OrderLoan)).toEqual([['删 旧'], ['建 新', '建 下级']]);
    });

    it('有别的行从重建的那一行下面挪走：先删会把它一起带走，照旧等', () => {
      const log = new Log()
        .edit(OrderBook, '书', { shelfId: '里' }, { shelfId: '别处' }, together)
        .remove(OrderShelf, '里', { title: 'D', parentId: '外' }, together)
        .remove(OrderShelf, '外', { title: '历史', parentId: null }, together)
        .create(OrderShelf, '新', { title: '历史', parentId: null }, together)
        .create(OrderShelf, '里', { title: 'E', parentId: '新' }, together);
      expect(arrange(log, OrderShelf, OrderBook)).toEqual([['建 新', '建 里', '改 书'], ['删 外']]);
    });
  });

  it('多列一起唯一：每一列都对得上才算撞', () => {
    const replaced = (tenant: string, code: string): Log =>
      new Log()
        .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' })
        .remove(OrderShelf, '旧', { title: '一', tenant: '甲', code: 'A1' })
        .create(OrderShelf, '新', { title: '二', tenant, code });
    expect(arrange(replaced('甲', 'A1'), OrderShelf, OrderBook)).toEqual([['改 书'], ['删 旧'], ['建 新']]);
    expect(arrange(replaced('乙', 'A1'), OrderShelf, OrderBook)).toEqual(WHOLE);
    expect(arrange(replaced('甲', 'B2'), OrderShelf, OrderBook)).toEqual(WHOLE);
  });

  it('空值不算重复，除非索引把空值也算进去', () => {
    const emptied = (EntityClass: EntityType, values: Row): Log =>
      new Log()
        .edit(EntityClass, '下级', { parentId: '旧' }, { parentId: null })
        .remove(EntityClass, '旧', values)
        .create(EntityClass, '新', values);
    expect(arrange(emptied(OrderShelf, { title: null, tenant: null, code: null }), OrderShelf)).toEqual([
      ['改 下级', '建 新'],
      ['删 旧']
    ]);
    expect(arrange(emptied(OrderSlot, { place: null }), OrderSlot)).toEqual([['改 下级'], ['删 旧'], ['建 新']]);
  });

  it('旧的删掉之后，同一个事务里先用别的名字，另一个事务里才改成旧名字：切在改名之前', () => {
    const log = new Log()
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' }, { transactionId: '一' })
      .remove(OrderShelf, '旧', { title: '历史' }, { transactionId: '一' })
      .create(OrderShelf, '新', { title: '历史（新）' }, { transactionId: '一' })
      .edit(OrderShelf, '新', { title: '历史（新）' }, { title: '历史' });
    expect(arrange(log, OrderShelf, OrderBook)).toEqual([['建 新', '改 书'], ['删 旧'], ['改 新']]);
  });

  it('算不出占着什么值的，同一个事务里写过别的，后面单独写的照样看', () => {
    const log = new Log()
      .edit(OrderTicket, '下级', { parentId: '旧' }, { parentId: null }, { transactionId: '一' })
      .remove(OrderTicket, '旧', { extra: { code: 'A1' } }, { transactionId: '一' })
      .create(OrderTicket, '新', { extra: { code: 'B1' } }, { transactionId: '一' })
      .edit(OrderTicket, '新', { extra: { code: 'B1' } }, { extra: { code: 'A1' } });
    expect(arrange(log, OrderTicket)).toEqual([['改 下级', '建 新'], ['删 旧'], ['改 新']]);
  });

  it('要用的名字占在「删掉后用原来的 id 重建」的行身上：在删掉之后切开', () => {
    const underNew = new Log()
      .remove(OrderShelf, '里', { title: 'D', parentId: '外' }, { transactionId: '一' })
      .remove(OrderShelf, '外', { title: 'H', parentId: null }, { transactionId: '一' })
      .create(OrderShelf, '接手', { title: 'D', parentId: null })
      .create(OrderShelf, '里', { title: 'E', parentId: '接手' });
    expect(arrange(underNew, OrderShelf)).toEqual([
      ['删 里', '删 外'],
      ['建 接手', '建 里']
    ]);
    const swapped = new Log()
      .remove(OrderShelf, '里', { title: 'D', parentId: '外' }, { transactionId: '一' })
      .remove(OrderShelf, '外', { title: 'H', parentId: null }, { transactionId: '一' })
      .edit(OrderShelf, '别的', { title: 'Y' }, { title: 'D' })
      .create(OrderShelf, '里', { title: 'Y', parentId: null });
    expect(arrange(swapped, OrderShelf)).toEqual([
      ['删 里', '删 外'],
      ['改 别的', '建 里']
    ]);
  });

  it('算不出占着什么值的，用原来的 id 重建过也算让出过', () => {
    const log = new Log()
      .remove(OrderTicket, '里', { extra: { code: 'D' }, parentId: '外' }, { transactionId: '一' })
      .remove(OrderTicket, '外', { extra: { code: 'H' }, parentId: null }, { transactionId: '一' })
      .create(OrderTicket, '接手', { extra: { code: 'D' }, parentId: null })
      .create(OrderTicket, '里', { extra: { code: 'E' }, parentId: '接手' });
    expect(arrange(log, OrderTicket)).toEqual([
      ['删 里', '删 外'],
      ['建 接手', '建 里']
    ]);
  });

  it('原有的行改名让出，再挪进占了旧名字的新行：两条互相等，在新建之前切开', () => {
    const log = new Log()
      .edit(OrderShelf, '原有的', { title: '历史' }, { title: '历史-旧' })
      .create(OrderShelf, '新', { title: '历史' })
      .edit(OrderShelf, '原有的', { parentId: null }, { parentId: '新' });
    expect(arrange(log, OrderShelf)).toEqual([['改 原有的'], ['建 新', '改 原有的']]);
  });

  it('经过临时名字互换：切一刀就推得完', () => {
    const log = new Log()
      .edit(OrderShelf, '一', { title: 'A' }, { title: '临时' })
      .edit(OrderShelf, '二', { title: 'B' }, { title: 'A' })
      .edit(OrderShelf, '一', { title: '临时' }, { title: 'B' });
    expect(arrange(log, OrderShelf)).toEqual([['改 一'], ['改 二', '改 一']]);
  });

  it('多列一起唯一、只写了其中几列：没写到的看本机现在的行，真重名才切', () => {
    const moveBack = (title: string): Log =>
      new Log()
        .now('文件', { title, parentId: '项目' })
        .edit(OrderTree, '文件', { parentId: '子目录' }, { parentId: '项目' })
        .remove(OrderTree, '子目录', { title: '资料', parentId: '项目' });
    expect(arrange(moveBack('别的'), OrderTree)).toEqual([['改 文件'], ['删 子目录']]);

    const replaced = (title: string): Log =>
      new Log()
        .now('顶替', { title, parentId: '项目' })
        .edit(OrderTree, '下级', { parentId: '子目录' }, { parentId: '别处' })
        .remove(OrderTree, '子目录', { title: '资料', parentId: '项目' })
        .edit(OrderTree, '顶替', { parentId: '别处' }, { parentId: '项目' });
    expect(arrange(replaced('资料'), OrderTree)).toEqual([['改 下级'], ['删 子目录'], ['改 顶替']]);
    expect(arrange(replaced('别的'), OrderTree)).toEqual([['改 下级', '改 顶替'], ['删 子目录']]);
  });

  describe('只在满足条件时才唯一', () => {
    const page = [{ docId: '旧' }, { docId: '新' }] as const;
    const released = { title: '甲', state: 'released' };

    it('旧的删掉之后，新的才改成满足条件', () => {
      const edited = new Log()
        .now('新', { title: '甲', state: 'released' })
        .edit(OrderPage, '页', ...page)
        .remove(OrderDoc, '旧', released)
        .edit(OrderDoc, '新', { state: 'draft' }, { state: 'released' });
      expect(arrange(edited, OrderDoc, OrderPage)).toEqual([['改 页'], ['删 旧'], ['改 新']]);
      const created = new Log()
        .create(OrderDoc, '新', { title: '甲', state: 'draft' })
        .edit(OrderPage, '页', ...page)
        .remove(OrderDoc, '旧', released)
        .edit(OrderDoc, '新', { state: 'draft' }, { state: 'released' });
      expect(arrange(created, OrderDoc, OrderPage)).toEqual([['建 新', '改 页'], ['删 旧'], ['改 新']]);
    });

    it('旧的先改成不满足条件：让出发生在那一条，切在新建之前', () => {
      const log = new Log()
        .edit(OrderDoc, '旧', { state: 'released' }, { state: 'archived' })
        .create(OrderDoc, '新', released)
        .edit(OrderPage, '页', ...page)
        .remove(OrderDoc, '旧', { title: '甲', state: 'archived' });
      expect(arrange(log, OrderDoc, OrderPage)).toEqual([['改 旧'], ['建 新', '改 页'], ['删 旧']]);
    });

    it('两边不同时满足条件：同名也不切', () => {
      const log = new Log()
        .edit(OrderPage, '页', ...page)
        .remove(OrderDoc, '旧', { title: '甲', state: 'draft' })
        .create(OrderDoc, '新', released);
      expect(arrange(log, OrderDoc, OrderPage)).toEqual([['建 新', '改 页'], ['删 旧']]);
    });

    it.each([
      [true, false],
      [1, 0]
    ])('条件看布尔，变更里写成 %s 与 %s：先取消置顶的在前', (on, off) => {
      const log = new Log()
        .now('旧', { title: '甲', pinned: off })
        .now('新', { title: '甲', pinned: on })
        .edit(OrderPin, '新', { note: 1 }, { note: 2 })
        .edit(OrderPin, '旧', { pinned: on }, { pinned: off })
        .edit(OrderPin, '新', { pinned: off }, { pinned: on });
      expect(arrange(log, OrderPin)).toEqual([['改 旧', '改 新']]);
    });

    it('条件拿两列互相比：有一列是空的就不满足', () => {
      const replaced = (author: string | null): Log =>
        new Log()
          .edit(OrderPage, '页', ...page)
          .remove(OrderDoc, '旧', { title: '一', state: 'draft', reviewer: '王', author })
          .create(OrderDoc, '新', { title: '二', state: 'draft', reviewer: '王', author: '王' });
      expect(arrange(replaced('王'), OrderDoc, OrderPage)).toEqual([['改 页'], ['删 旧'], ['建 新']]);
      expect(arrange(replaced(null), OrderDoc, OrderPage)).toEqual([['建 新', '改 页'], ['删 旧']]);
    });
  });

  it('移动在前一段、删除在后一段：后一段仍然知道谁离开了它', () => {
    const log = new Log()
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '别处' })
      .edit(OrderShelf, '旧', { title: '历史' }, { title: '旧历史' })
      .create(OrderShelf, '新', { title: '历史' })
      .remove(OrderShelf, '旧', { title: '旧历史' });
    const steps = arrangePushSteps(log.tables(OrderShelf, OrderBook), ['main']);
    expect(outlineOf(steps)).toEqual([['改 旧', '改 书'], ['删 旧'], ['建 新']]);
    const removing = steps.find(({ leaves }) => leaves !== undefined)!;
    expect([...removing.leaves!].map(([child, parents]) => [entryIdOf(child), parents.map(entryIdOf)])).toEqual([
      ['书', ['旧']]
    ]);
  });
});

describe('切开时，补记的行编号在最后，前面的却用得着它', () => {
  const restated = { restated: true };
  /** 新书架顶替旧书架，在最后一步之前切开；与补记的行各不相干 */
  const takeOver = (log: Log): Log =>
    log
      .create(OrderShelf, '新', { title: '临时' })
      .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '新' })
      .remove(OrderShelf, '旧', { title: '历史' })
      .edit(OrderShelf, '新', { title: '临时' }, { title: '历史' });
  const stepsOf = (log: Log): PushStep<PushTable>[] =>
    arrangePushSteps(log.tables(OrderFolder, OrderFile, OrderShelf, OrderBook), ['main']);
  /** 某一行写下的是什么，按推送的先后 */
  const writtenTo = (log: Log, id: string): unknown[] =>
    stepsOf(log)
      .flatMap(({ entries }) => [...entries.values()].flat())
      .filter(entry => entryIdOf(entry) === id)
      .map(({ action }) => action.patch);

  it('别人删掉、本机留着的文件夹重新建：放在里面的在前一段，它也在前一段', () => {
    const log = takeOver(new Log().create(OrderFile, '文件', { folderId: '夹' })).create(
      OrderFolder,
      '夹',
      {},
      restated
    );
    expect(outlineOf(stepsOf(log))).toEqual([['建 夹', '建 文件', '建 新', '改 书'], ['删 旧'], ['改 新']]);
  });

  it('外层跟着里层：里层先补记，外层后补记', () => {
    const log = takeOver(new Log().create(OrderFile, '文件', { folderId: '里' }))
      .create(OrderFolder, '里', { parentId: '外' }, restated)
      .create(OrderFolder, '外', { parentId: '最外' }, restated)
      .create(OrderFolder, '最外', {}, restated);
    expect(outlineOf(stepsOf(log))).toEqual([
      ['建 最外', '建 外', '建 里', '建 文件', '建 新', '改 书'],
      ['删 旧'],
      ['改 新']
    ]);
  });

  it('没有谁用得着它：留在原处', () => {
    const log = takeOver(new Log()).create(OrderFolder, '夹', {}, restated);
    expect(outlineOf(stepsOf(log))).toEqual([['建 新', '改 书'], ['删 旧'], ['建 夹', '改 新']]);
  });

  it('文件放进去又挪走，文件夹后来删了：放进去的那一段里它在，挪走之后再删', () => {
    const log = takeOver(new Log().create(OrderFile, '文件', { folderId: '夹' }))
      .create(OrderFolder, '夹', {}, restated)
      .edit(OrderFile, '文件', { folderId: '夹' }, { folderId: null })
      .remove(OrderFolder, '夹');
    expect(outlineOf(stepsOf(log))).toEqual([
      ['建 夹', '建 文件', '建 新', '改 书'],
      ['删 旧'],
      ['改 文件', '改 新'],
      ['删 夹']
    ]);
  });

  describe('本机也改过它：照抄的改动和新建的不拆开', () => {
    /** 书架 `甲` 改成 `next`；先前有新书放在里面 */
    const renamed = (log: Log, next: Row): Log =>
      log.create(OrderShelf, '架', { title: '甲' }, restated).edit(OrderShelf, '架', { title: '甲' }, next);

    it('改名之后，别的新行接手了它原来的名字', () => {
      const log = takeOver(
        new Log().create(OrderBook, '新书', { shelfId: '架' }).create(OrderShelf, '接手', { title: '甲' })
      );
      renamed(log, { title: '乙' });
      expect(outlineOf(stepsOf(log))).toEqual([
        ['建 接手', '建 新', '建 架', '改 书', '建 新书'],
        ['删 旧'],
        ['改 新']
      ]);
      expect(writtenTo(log, '架')).toEqual([{ id: '架', title: '乙' }]);
    });

    it('照抄的改动和别的改动原来在同一个事务里：跟着新建的，不跟着那个事务', () => {
      const together = { transactionId: '一' };
      const log = takeOver(new Log().create(OrderFolder, '同时建的', {}, together))
        .create(OrderFolder, '夹', { parentId: null }, restated)
        .edit(OrderFolder, '夹', { parentId: null }, { parentId: '同时建的' }, together);
      expect(outlineOf(stepsOf(log))).toEqual([['建 同时建的', '建 新', '改 书'], ['删 旧'], ['建 夹', '改 新']]);
      expect(writtenTo(log, '夹')).toEqual([{ id: '夹', parentId: '同时建的' }]);
    });

    it('补记之后才改的不算照抄的：等着旧行让出名字，照旧切开', () => {
      const log = new Log()
        .create(OrderBook, '新书', { shelfId: '架' })
        .create(OrderShelf, '架', { title: '甲' }, restated)
        .edit(OrderBook, '书', { shelfId: '旧' }, { shelfId: '架' })
        .remove(OrderShelf, '旧', { title: '历史' })
        .edit(OrderShelf, '架', { title: '甲' }, { title: '历史' });
      expect(outlineOf(stepsOf(log))).toEqual([['建 架', '改 书', '建 新书'], ['删 旧'], ['改 架']]);
    });

    it('它要的名字、要去的上级都在放东西进去之后才有：从那里起到有了为止不切开', () => {
      const named = takeOver(new Log().create(OrderBook, '新书', { shelfId: '架' })).edit(
        OrderShelf,
        '让出',
        { title: '乙' },
        { title: '丙' }
      );
      expect(outlineOf(stepsOf(renamed(named, { title: '乙' })))).toEqual([
        ['改 让出', '建 新', '建 架', '改 书', '建 新书'],
        ['删 旧']
      ]);
      const moved = takeOver(new Log().create(OrderBook, '新书', { shelfId: '架' })).create(OrderShelf, '上级', {
        title: '丁'
      });
      expect(outlineOf(stepsOf(renamed(moved, { parentId: '上级' })))).toEqual([
        ['建 新', '建 上级', '建 架', '改 书', '建 新书'],
        ['删 旧']
      ]);
    });

    it('不切开的只有那几条：在它们之后的照样切', () => {
      const log = takeOver(
        new Log()
          .create(OrderBook, '新书', { shelfId: '架' })
          .edit(OrderShelf, '让出', { title: '乙' }, { title: '丙' })
      );
      expect(outlineOf(stepsOf(renamed(log, { title: '乙' })))).toEqual([
        ['改 让出', '建 新', '建 架', '改 书', '建 新书'],
        ['删 旧'],
        ['改 新']
      ]);
    });
  });

  describe('别人重新建回来、本机不要，再删一次的', () => {
    it('本机一直当它不在：最先删，它的名字前一段就用得上', () => {
      const log = takeOver(new Log().create(OrderShelf, '接手', { title: '甲' })).remove(
        OrderShelf,
        '再删',
        { title: '甲' },
        restated
      );
      expect(outlineOf(stepsOf(log))).toEqual([['删 再删'], ['建 接手', '建 新', '改 书'], ['删 旧'], ['改 新']]);
    });

    it('有书要从它里面挪走：等书挪走再删', () => {
      const log = takeOver(new Log())
        .edit(OrderBook, '里面的', { shelfId: '再删' }, { shelfId: '别处' })
        .remove(OrderShelf, '再删', { title: '甲' }, restated);
      expect(outlineOf(stepsOf(log))).toEqual([['建 新', '改 书'], ['删 旧'], ['改 新', '改 里面的'], ['删 再删']]);
    });
  });
});

describe('变更很多时不逐行比', () => {
  const COUNT = 1000;

  /** 拿出来比一次就记一次的值 */
  const countedValues = () => {
    let compared = 0;
    const of = (text: string) => ({
      toJSON: () => {
        compared += 1;
        return text;
      }
    });
    return { of, compared: () => compared };
  };

  it('外键引用的不是 id', () => {
    const values = countedValues();
    const tenant = values.of('甲');
    const log = new Log();
    for (let index = 0; index < COUNT; index += 1) {
      const code = `${index}`;
      log
        .edit(OrderLabel, `标签${index}`, { tenant, shelfCode: values.of(code) }, { shelfCode: '别处' })
        .remove(OrderShelf, `书架${index}`, { tenant, code: values.of(code) });
    }
    const [writes, removals] = arrange(log, OrderShelf, OrderLabel);
    expect([writes.length, removals.length]).toEqual([COUNT, COUNT]);
    expect(values.compared()).toBeLessThan(COUNT * 50);
  });

  it('唯一约束的头一列人人相同', () => {
    const values = countedValues();
    const tenant = values.of('甲');
    const log = new Log();
    for (let index = 0; index < COUNT; index += 1) {
      log
        .edit(OrderBook, `书${index}`, { shelfId: `旧${index}` }, { shelfId: '别处' })
        .remove(OrderShelf, `旧${index}`, { tenant, code: values.of(`旧${index}`) })
        .create(OrderShelf, `新${index}`, { tenant, code: values.of(`新${index}`) });
    }
    const [writes, removals] = arrange(log, OrderShelf, OrderBook);
    expect([writes.length, removals.length]).toEqual([COUNT * 2, COUNT]);
    expect(values.compared()).toBeLessThan(COUNT * 50);
  });

  it('同一个上级下面挪回很多行、又删掉很多行，名字各不相同：不切，也不逐对比', () => {
    const values = countedValues();
    const log = new Log();
    for (let index = 0; index < COUNT; index += 1) {
      const name = values.of(`文件${index}`);
      log
        .now(`文件${index}`, { title: name, parentId: '项目' })
        .edit(OrderTree, `文件${index}`, { parentId: `子${index}` }, { parentId: '项目' })
        .remove(OrderTree, `子${index}`, { title: values.of(`子${index}`), parentId: '项目' });
    }
    const steps = arrange(log, OrderTree);
    expect(steps.map(({ length }) => length)).toEqual([COUNT, COUNT]);
    expect(values.compared()).toBeLessThan(COUNT * 50);
  });

  it('很多行各自和另一行绕成一圈：每一对只切一刀', () => {
    const log = new Log();
    for (let index = 0; index < COUNT; index += 1) {
      log
        .edit(OrderShelf, `原有${index}`, { title: `名${index}` }, { title: `旧${index}` })
        .create(OrderShelf, `新${index}`, { title: `名${index}` })
        .edit(OrderShelf, `原有${index}`, { parentId: null }, { parentId: `新${index}` });
    }
    expect(arrange(log, OrderShelf).length).toBe(COUNT + 1);
  });

  it('一个新书架下面有十五万本新书，又有一处换名：排得完', { timeout: 60_000 }, () => {
    const log = new Log()
      .edit(OrderShelf, '旧', { title: '历史' }, { title: '旧历史' })
      .create(OrderShelf, '新', { title: '历史' });
    for (let index = 0; index < 150_000; index += 1) log.create(OrderBook, `书${index}`, { shelfId: '新' });
    const [writes, ...rest] = arrange(log, OrderShelf, OrderBook);
    expect(writes.slice(0, 3)).toEqual(['改 旧', '建 新', '建 书0']);
    expect([writes.length, rest]).toEqual([150_002, []]);
  });

  it('一个事务里很多处顶替：看变更的次数随行数增长，不随行数的平方', { timeout: 60_000 }, () => {
    /** 排一次，编号被读了多少次 */
    const readsOf = (count: number): number => {
      const log = new Log();
      const options = { transactionId: '一起' };
      for (let index = 0; index < count; index += 1) {
        const [old, fresh] = [`旧${index}`, `新${index}`];
        log
          .edit(OrderBook, `书${index}`, { shelfId: old }, { shelfId: fresh }, options)
          .remove(OrderShelf, old, { title: `名${index}` }, options)
          .create(OrderShelf, fresh, { title: `名${index}` }, options);
      }
      const tables = log.tables(OrderShelf, OrderBook);
      let reads = 0;
      for (const change of tables.flatMap(({ localChanges }) => localChanges)) {
        const { id } = change;
        Object.defineProperty(change, 'id', {
          get: () => {
            reads += 1;
            return id;
          }
        });
      }
      expect(outlineOf(arrangePushSteps(tables, ['main'])).map(({ length }) => length)).toEqual([count * 2, count]);
      return reads;
    };
    expect(readsOf(2000) / readsOf(500)).toBeLessThan(6);
  });

  it('有唯一字段的表，同一行攒了二十万次改动：排得完，还是一条', { timeout: 60_000 }, () => {
    const log = new Log();
    for (let index = 0; index < 200_000; index += 1) log.edit(OrderShelf, '甲', { note: index }, { note: index + 1 });
    const steps = arrangePushSteps(log.tables(OrderShelf), ['main']);
    const entries = steps.flatMap(step => [...step.entries.values()].flat());
    expect(entries.map(({ actionKind, action }) => [actionKind, action.patch])).toEqual([
      ['updates', { note: 200_000 }]
    ]);
  });

  it('同一个名字接连换手：中间的都抵消掉，只剩几步', () => {
    const log = new Log();
    for (let index = 0; index < COUNT; index += 1) {
      const [current, next] = [`书架${index}`, `书架${index + 1}`];
      log
        .create(OrderShelf, next, { title: `临时${index}` })
        .edit(OrderBook, '书', { shelfId: current }, { shelfId: next })
        .remove(OrderShelf, current, { title: '历史' })
        .edit(OrderShelf, next, { title: `临时${index}` }, { title: '历史' });
    }
    const steps = arrange(log, OrderShelf, OrderBook);
    expect(steps.at(-1)).toEqual([`改 书架${COUNT}`]);
    expect(steps.length).toBeLessThan(50);
  });

  it('两组书架交错着接连换手：对半切，看变更的次数随长度增长，不随长度的平方', () => {
    /** 排一次，旧值被读了多少次 */
    const readsOf = (count: number): number => {
      const log = new Log();
      for (let index = 0; index < count; index += 1) {
        for (const name of ['甲', '乙']) {
          const [current, next] = [`${name}${index}`, `${name}${index + 1}`];
          log
            .edit(OrderBook, `书${name}`, { shelfId: current }, { shelfId: '别处' })
            .remove(OrderShelf, current, { title: name })
            .create(OrderShelf, next, { title: name })
            .edit(OrderBook, `书${name}`, { shelfId: '别处' }, { shelfId: next });
        }
      }
      const tables = log.tables(OrderShelf, OrderBook);
      let reads = 0;
      for (const change of tables.flatMap(({ localChanges }) => localChanges)) {
        const { inversePatch } = change;
        Object.defineProperty(change, 'inversePatch', {
          get: () => {
            reads += 1;
            return inversePatch;
          }
        });
      }
      arrangePushSteps(tables, ['main']);
      return reads;
    };
    expect(readsOf(400) / readsOf(100)).toBeLessThan(6);
  });
});

describe('排次序之前要读哪几行', () => {
  const read = (EntityClass: EntityType, log: Log): string[] => {
    const [{ metadata, localChanges }] = log.tables(EntityClass);
    return rowsToRead(metadata, localChanges).map(String);
  };
  const move = { from: { parentId: '甲' }, to: { parentId: '乙' } } as const;

  it('几列一起唯一、只写了其中几列的才读；写全的、新建的、删除的日志里都看得到', () => {
    const log = new Log()
      .edit(OrderTree, '只挪了', move.from, move.to)
      .edit(OrderTree, '挪了又改名', move.from, move.to)
      .edit(OrderTree, '挪了又改名', { title: '旧' }, { title: '新' })
      .create(OrderTree, '新建', { title: '新', parentId: '乙' })
      .remove(OrderTree, '删除', { title: '旧', parentId: '甲' });
    expect(read(OrderTree, log)).toEqual(['只挪了']);
  });

  it('只有一行碰到唯一的那几列：没有谁能接手，不读', () => {
    expect(read(OrderTree, new Log().edit(OrderTree, '只挪了', move.from, move.to))).toEqual([]);
  });

  it('条件里用到的字段也要看得到；两行碰到的是不同的约束，不读', () => {
    const renamed = new Log().edit(OrderDoc, '一', { title: '旧' }, { title: '新' });
    expect(read(OrderDoc, renamed.edit(OrderDoc, '二', { author: '甲' }, { author: '乙' }))).toEqual([]);
    expect(read(OrderDoc, renamed.edit(OrderDoc, '三', { title: '新' }, { title: '别的' }))).toEqual(['一', '三']);
  });

  it('只看一列的唯一约束，写了就看得到：不读', () => {
    const log = new Log()
      .edit(OrderSlot, '一', { place: '甲' }, { place: '乙' })
      .edit(OrderSlot, '二', { place: '丙' }, { place: '甲' });
    expect(read(OrderSlot, log)).toEqual([]);
  });
});

describe('几条分支', () => {
  it('先推完祖先再推子分支', () => {
    const log = new Log()
      .create(OrderFolder, '夹')
      .remove(OrderFolder, '夹', {}, { branchId: 'work' })
      .create(OrderFile, '文件', {}, { branchId: 'work' });
    const steps = arrangePushSteps(log.tables(OrderFolder, OrderFile), ['work', 'main']);
    expect(outlineOf(steps)).toEqual([['建 夹'], ['删 夹'], ['建 文件']]);
  });

  it('两条同根的子分支：根先推完，两条子分支各推各的', () => {
    const log = new Log()
      .create(OrderFolder, '根')
      .create(OrderFolder, '左', {}, { branchId: 'left' })
      .create(OrderFile, '右', {}, { branchId: 'right' });
    const steps = arrangePushSteps(log.tables(OrderFile, OrderFolder), ['right', 'left', 'main']);
    expect(outlineOf(steps)).toEqual([['建 根'], ['建 左'], ['建 右']]);
  });

  it('新建又删掉的互相抵消，一步都不剩', () => {
    const log = new Log().create(OrderFolder, '夹').remove(OrderFolder, '夹');
    expect(arrangePushSteps(log.tables(OrderFolder), ['main'])).toEqual([]);
    expect(arrangePushSteps([], [])).toEqual([]);
  });

  it('混进了别的分支的变更：报错', () => {
    const log = new Log().create(OrderFolder, '夹', {}, { branchId: '别的' });
    expect(() => arrangePushSteps(log.tables(OrderFolder), ['main'])).toThrow('is on branch 别的');
  });
});
