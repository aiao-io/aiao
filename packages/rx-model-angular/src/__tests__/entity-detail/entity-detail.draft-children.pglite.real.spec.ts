/**
 * 新建父记录时，关系页签里加进来又移除的子记录：保存父记录之后不进库（真实 PGlite）。
 *
 * 一对多的子记录是新建的草稿，移除后不该落库；多对多是从已有记录里选的，移除只解除关联，那条记录本身不动。
 * 表格引擎是替身，只用来触发行上的删除图标与勾选；对话框、关系与数据库都是真的。
 * 用例名与断言与 React / Vue 两端逐条相同。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  getEntityStatus,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityType
} from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import type { FormFieldConfig } from '@aiao/rx-model';
import { ApplicationRef, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, type Observable } from 'rxjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetailComponent } from '../../entity-detail/entity-detail';
import { getListTablesIn, type FakeListTable } from '../testing/fake-vtable';
import { acceptOuterDates } from '../testing/outer-date';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

const DIALOG = '.cdk-dialog-container';

/** 等界面随真实引擎收敛：全量并行时单次写入可能要十几秒，上限与用例时限同口径 */
function settled<T>(check: () => T): Promise<T> {
  return vi.waitFor(check, { timeout: process.env['CI'] ? 60_000 : 20_000 });
}

@Entity({
  name: 'DraftOrder',
  namespace: 'draft_children',
  tableName: 'draft_order',
  properties: [{ name: 'name', type: PropertyType.string, required: true, unique: true }],
  relations: [
    {
      name: 'lines',
      displayName: '明细',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'DraftLine',
      mappedProperty: 'order'
    },
    {
      name: 'tags',
      displayName: '标签',
      kind: RelationKind.MANY_TO_MANY,
      mappedEntity: 'DraftTag',
      mappedProperty: 'orders'
    }
  ]
})
class DraftOrder extends EntityBase {
  declare name: string;
}

@Entity({
  name: 'DraftLine',
  namespace: 'draft_children',
  tableName: 'draft_line',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [{ name: 'order', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'DraftOrder', mappedProperty: 'lines' }]
})
class DraftLine extends EntityBase {
  declare label: string;
}

@Entity({
  name: 'DraftTag',
  namespace: 'draft_children',
  tableName: 'draft_tag',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'orders', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'DraftOrder', mappedProperty: 'tags' }]
})
class DraftTag extends EntityBase {
  declare title: string;
}

const ORDER = DraftOrder as unknown as EntityType;
const LINE = DraftLine as unknown as EntityType;
const TAG = DraftTag as unknown as EntityType;

const FIELDS: FormFieldConfig[] = [{ field: 'name', displayName: '名称', type: 'string', required: true }];

const NAME_TAKEN = '名称已存在，请使用其他名称。';

describe('新建父记录时移除的子记录不进库（真实 PGlite）', () => {
  let rx: AiaoRx;

  beforeAll(async () => {
    acceptOuterDates();
    rx = new AiaoRx({
      dbName: `draft-children-${crypto.randomUUID()}`,
      entities: [ORDER, LINE, TAG],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None },
      multiInstance: false
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    await rx.connect('pglite');
  }, 60_000);

  afterAll(async () => {
    await rx.disconnectAll();
  });

  beforeEach(async () => {
    for (const type of [LINE, ORDER, TAG]) await rx.entityManager.removeMany(await all(type));
  });

  // ── 端内装配：以下几个函数之后的用例三端逐字相同 ─────────────────────────────

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
  });

  const mountDetail = (formData: Record<string, unknown>) => {
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const created = vi.fn();
    fixture.componentInstance.formCreated.subscribe(created);
    for (const [name, value] of Object.entries({
      metadata: getEntityMetadata(DraftOrder),
      formFields: FIELDS,
      formMode: 'create',
      formData
    }))
      fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return { host: fixture.nativeElement as HTMLElement, created };
  };

  /** 做一次操作并让界面处理完 */
  const act = async (operate: () => void): Promise<void> => {
    operate();
    await new Promise(resolve => setTimeout(resolve, 0));
    await TestBed.inject(ApplicationRef).whenStable();
  };

  const type = (control: HTMLInputElement, value: string): Promise<void> =>
    act(() => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
    });

  // ── 界面与数据读取 ──────────────────────────────────────────────────────────

  const button = (root: ParentNode, text: string): HTMLButtonElement =>
    [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  /** 最上层的对话框 */
  const dialog = (): HTMLElement => [...document.body.querySelectorAll<HTMLElement>(DIALOG)].at(-1)!;
  const fieldInput = (root: ParentNode, field: string): HTMLInputElement =>
    root.querySelector<HTMLInputElement>(`form [data-field="${field}"] input`)!;
  const tableIn = (root: HTMLElement, field: string): FakeListTable =>
    getListTablesIn(root).find(item => item.columns.some(column => column['field'] === field))!;
  const shown = (root: HTMLElement, field: string): unknown[] =>
    tableIn(root, field)
      .records.map(record => record[field])
      .sort();
  const rowOf = (table: FakeListTable, field: string, value: string): number =>
    table.records.findIndex(record => record[field] === value) + 1;

  /** 打开新建父记录的详情，停在一个关系页签上 */
  const openTab = async (name: string, tab: '明细' | '标签') => {
    const detail = mountDetail({ name });
    await act(() => button(detail.host, tab).click());
    await settled(() => expect(tableIn(detail.host, tab === '明细' ? 'label' : 'title')).toBeTruthy());
    return detail;
  };
  const addLine = async (host: HTMLElement, label: string): Promise<void> => {
    await act(() => button(host, '+ 新增').click());
    await settled(() => expect(fieldInput(dialog(), 'label')).toBeTruthy());
    await type(fieldInput(dialog(), 'label'), label);
    await act(() => button(dialog(), '保存').click());
    await settled(() => expect(shown(host, 'label')).toContain(label));
    await settled(() => expect(dialog()).toBeUndefined());
  };
  const pickTags = async (host: HTMLElement, ...titles: string[]): Promise<void> => {
    await act(() => button(host, '+ 添加').click());
    await settled(() => expect(shown(dialog(), 'title')).toEqual(expect.arrayContaining(titles)));
    const table = tableIn(dialog(), 'title');
    for (const title of titles)
      await act(() =>
        table.emit('checkbox_state_change', { col: 1, row: rowOf(table, 'title', title), checked: true })
      );
    await act(() => button(dialog(), '确认添加').click());
    await settled(() => expect(shown(host, 'title')).toEqual(expect.arrayContaining(titles)));
    await settled(() => expect(dialog()).toBeUndefined());
  };
  /** 点行上的删除图标并在确认弹层里确认 */
  const removeRow = async (host: HTMLElement, field: 'label' | 'title', value: string): Promise<void> => {
    const table = tableIn(host, field);
    await act(() => table.emit('icon_click', { name: 'delete-action', col: 1, row: rowOf(table, field, value) }));
    const confirm = () => document.body.querySelector<HTMLElement>('[data-testid="delete-confirm-submit"]');
    await settled(() => expect(confirm()).not.toBeNull());
    await act(() => confirm()!.click());
    await settled(() => expect(shown(host, field)).not.toContain(value));
  };
  const save = (host: HTMLElement): Promise<void> => act(() => button(host, '保存').click());
  /** 保存被数据库以重名拒绝，改名之后还能再存 */
  const saveRejected = async (host: HTMLElement): Promise<void> => {
    await save(host);
    await settled(() => expect(host.textContent).toContain(NAME_TAKEN));
  };

  const all = (type: EntityType): Promise<never[]> =>
    firstValueFrom(
      rx.entityManager
        .getRepository(type)
        .find({ where: { combinator: 'and', rules: [] } } as never) as unknown as Observable<never[]>
    );
  const stored = async (type: EntityType, data: Record<string, unknown>): Promise<never> => {
    const entity = rx.entityManager.instantiate(type, data as never);
    await rx.entityManager.save(entity as never);
    return entity as never;
  };
  /** 直接查库，不经实例缓存 */
  const query = async (sql: string): Promise<unknown> => {
    const adapter = await rx.getAdapter('pglite');
    return (await (adapter as unknown as AiaoRxAdapterPGlite).rawQuery(sql)).rows;
  };
  /** 库里的明细：`[父记录名称, 明细]` */
  const lines = () =>
    query(`SELECT o."name", l."label" FROM "draft_children"."draft_line" l
      LEFT JOIN "draft_children"."draft_order" o ON o."id" = l."orderId" ORDER BY l."label"`);
  /** 库里的关联：`[父记录名称, 标签]` */
  const links = () => {
    const junction = getEntityMetadata(DraftOrder).relations.find(relation => relation.name === 'tags') as unknown as {
      junctionEntityType: EntityType;
    };
    const { namespace, tableName } = getEntityMetadata(junction.junctionEntityType);
    return query(`SELECT o."name", t."title" FROM "${namespace}"."${tableName}" j
      LEFT JOIN "draft_children"."draft_order" o ON o."id" = j."ordersId"
      LEFT JOIN "draft_children"."draft_tag" t ON t."id" = j."tagsId" ORDER BY t."title"`);
  };
  const tags = () => query('SELECT "title" FROM "draft_children"."draft_tag" ORDER BY "title"');

  // ── 用例 ─────────────────────────────────────────────────────────────────

  it('一对多：新增一条明细又删掉，保存父记录后库里没有这条明细', async () => {
    const { host, created } = await openTab('甲', '明细');
    await addLine(host, '螺丝');
    await removeRow(host, 'label', '螺丝');
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await lines()).toEqual([]);
    expect(await query('SELECT "name" FROM "draft_children"."draft_order"')).toEqual([['甲']]);
  });

  it('一对多：只删其中一条，其余的挂在父记录下入库', async () => {
    const { host, created } = await openTab('甲', '明细');
    for (const label of ['a', 'b', 'c']) await addLine(host, label);
    await removeRow(host, 'label', 'b');
    expect(shown(host, 'label')).toEqual(['a', 'c']);
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await lines()).toEqual([
      ['甲', 'a'],
      ['甲', 'c']
    ]);
  });

  it('一对多：删掉之后再加回同样的一条，只入库一条', async () => {
    const { host, created } = await openTab('甲', '明细');
    await addLine(host, '螺丝');
    await removeRow(host, 'label', '螺丝');
    await addLine(host, '螺丝');
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await lines()).toEqual([['甲', '螺丝']]);
  });

  it('一对多：父记录重名被拒，改名重试；被拒前后删掉的明细都不入库', async () => {
    await stored(ORDER, { name: '甲' });
    const { host, created } = await openTab('甲', '明细');
    for (const label of ['a', 'b', 'c']) await addLine(host, label);
    await removeRow(host, 'label', 'a');
    await saveRejected(host);
    expect(await lines()).toEqual([]);

    await removeRow(host, 'label', 'b');
    await type(fieldInput(host, 'name'), '乙');
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await lines()).toEqual([['乙', 'c']]);
  });

  it('多对多：从已有记录里选进来再移除，只解除关联，那条记录还在', async () => {
    const tag = await stored(TAG, { title: '急件' });
    const { host, created } = await openTab('甲', '标签');
    await pickTags(host, '急件');
    await removeRow(host, 'title', '急件');
    expect(await tags()).toEqual([['急件']]);
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await links()).toEqual([]);
    expect(await tags()).toEqual([['急件']]);
    expect(getEntityStatus(tag).modified).toBe(false);

    // 关系两端都已解除：之后单独保存那条记录，也不会把关联带进库
    (tag as DraftTag).title = '不急';
    await rx.entityManager.save(tag);
    expect(await links()).toEqual([]);
    expect(await tags()).toEqual([['不急']]);
  });

  it('多对多：只移除其中一条，其余的保持关联', async () => {
    for (const title of ['a', 'b', 'c']) await stored(TAG, { title });
    const { host, created } = await openTab('甲', '标签');
    await pickTags(host, 'a', 'b', 'c');
    await removeRow(host, 'title', 'b');
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await links()).toEqual([
      ['甲', 'a'],
      ['甲', 'c']
    ]);
    expect(await tags()).toEqual([['a'], ['b'], ['c']]);
  });

  it('多对多：移除之后再选回来，关联一次', async () => {
    await stored(TAG, { title: '急件' });
    const { host, created } = await openTab('甲', '标签');
    await pickTags(host, '急件');
    await removeRow(host, 'title', '急件');
    await pickTags(host, '急件');
    expect(shown(host, 'title')).toEqual(['急件']);
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await links()).toEqual([['甲', '急件']]);
  });

  it('多对多：父记录重名被拒，改名重试；被拒前后移除的都不关联，记录都还在', async () => {
    await stored(ORDER, { name: '甲' });
    for (const title of ['a', 'b', 'c']) await stored(TAG, { title });
    const { host, created } = await openTab('甲', '标签');
    await pickTags(host, 'a', 'b', 'c');
    await removeRow(host, 'title', 'a');
    await saveRejected(host);
    expect(await links()).toEqual([]);

    await removeRow(host, 'title', 'b');
    await type(fieldInput(host, 'name'), '乙');
    await save(host);
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await links()).toEqual([['乙', 'c']]);
    expect(await tags()).toEqual([['a'], ['b'], ['c']]);
  });
});
