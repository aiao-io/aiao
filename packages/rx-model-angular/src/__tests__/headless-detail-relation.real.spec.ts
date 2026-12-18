/**
 * Angular headless 详情的关系页签与关系视图（US-403 AC#12），真实栈：内存适配器 + Repository。
 * 页签取自 `buildDetailTabs`，关系视图的固定查询与新建预填取自 `buildRelationFixedQuery` /
 * `buildRelationFixedFormData`，与默认详情页的关系表格同一套规则；列表只经 `injectEntityList` 的 `load` 取数。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  type EntityType,
  type RuleGroup
} from '@aiao/rx';
import {
  buildDetailTabs,
  buildRelationFixedFormData,
  buildRelationFixedQuery,
  type DetailTab,
  type DetailTableTab,
  type EntityDetailControllerOptions,
  type EntityInstance,
  type EntityListControllerOptions
} from '@aiao/rx-model/headless';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectEntityDetail, injectEntityList } from '../headless/bindings';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, type InMemoryAiaoRxAdapter } from './testing/in-memory-rx';

@Entity({
  name: 'HeadlessRelationGroup',
  namespace: 'test',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'children',
      displayName: '子项',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'HeadlessRelationChild',
      mappedProperty: 'group'
    }
  ]
})
class HeadlessRelationGroup extends EntityBase {
  declare title: string;
}

@Entity({
  name: 'HeadlessRelationChild',
  namespace: 'test',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [
    { name: 'group', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'HeadlessRelationGroup', mappedProperty: 'children' }
  ]
})
class HeadlessRelationChild extends EntityBase {
  declare label: string;
  declare groupId: string;
}

type ChildRecord = EntityInstance & { label: string; groupId: string };

const labels = (records: readonly ChildRecord[]): string[] => records.map(record => record.label);

/** 宿主组件在字段初始化时注入；选项由用例在创建组件之前写好。 */
let detailOptions: EntityDetailControllerOptions = { fields: [] };
let listOptions: EntityListControllerOptions<ChildRecord> = {};

@Component({ standalone: true, template: '' })
class DetailHostComponent {
  readonly detail = injectEntityDetail(detailOptions);
}

@Component({ standalone: true, template: '' })
class RelationListHostComponent {
  readonly list = injectEntityList<ChildRecord>(listOptions);
}

describe('Angular headless 详情：关系页签与关系视图（真实栈）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;

  beforeAll(async () => {
    // happy-dom 没有 BroadcastChannel：单 tab 测试不需要跨标签投递，桩与其他真实栈用例相同
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        addEventListener(): void {
          // 单 tab：没有别的标签会投递
        }
        removeEventListener(): void {
          // 同上
        }
        postMessage(): void {
          // 单 tab 测试：不回环投递
        }
        close(): void {
          // 无资源可释放
        }
      }
    );
    rx = createInMemoryAiaoRx([HeadlessRelationGroup, HeadlessRelationChild] as unknown as EntityType[]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
    adapter = (await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter;
  });

  beforeEach(() => {
    adapter.resetData();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  const children = () => rx.entityManager.getRepository(HeadlessRelationChild as unknown as EntityType);

  async function seedGroup(title: string, ...childLabels: string[]): Promise<HeadlessRelationGroup> {
    const group = new HeadlessRelationGroup();
    group.title = title;
    await group.save();
    for (const label of childLabels) {
      const child = new HeadlessRelationChild();
      child.label = label;
      child.groupId = group.id;
      await child.save();
    }
    return group;
  }

  /** 关系视图的数据源：固定条件与用户条件合并，新建时并入预填的外键。 */
  function relationSource(tab: DetailTableTab, ownerId: string): EntityListControllerOptions<ChildRecord> {
    const fixedQuery = buildRelationFixedQuery(tab, ownerId)!;
    const fixedData = buildRelationFixedFormData(tab, ownerId);
    return {
      async load({ query }) {
        const user = (query as RuleGroup | undefined)?.rules ?? [];
        const where = { combinator: 'and', rules: [...fixedQuery.rules, ...user] } as RuleGroup;
        const orderBy = [{ field: 'label', sort: 'asc' }];
        const records = await firstValueFrom(children().find({ where, orderBy } as never));
        return { records: records as unknown as ChildRecord[] };
      },
      async onCreate(data) {
        const child = Object.assign(new HeadlessRelationChild(), data, fixedData);
        await child.save();
        return child as unknown as ChildRecord;
      }
    };
  }

  it('切到关系页签后只列出当前实体的关联记录；在关系视图里新建的记录挂到当前实体', async () => {
    const owner = await seedGroup('甲组', '二', '一');
    await seedGroup('乙组', '三');
    detailOptions = {
      fields: [{ field: 'title', displayName: '标题', type: 'string' }],
      mode: 'edit',
      entity: owner as unknown as Record<string, unknown>,
      tabs: buildDetailTabs(getEntityMetadata(HeadlessRelationGroup))
    };
    const detailFixture = TestBed.createComponent(DetailHostComponent);
    detailFixture.detectChanges();
    const { detail } = detailFixture.componentInstance;
    expect(detail.snapshot().tabs.map((tab: DetailTab) => tab.key)).toEqual(['basic', 'children']);
    detail.controller.selectTab('children');
    const active = detail.snapshot().tabs.find((tab: DetailTab) => tab.key === detail.snapshot().activeTab);
    expect(active).toMatchObject({ type: 'table', relatedEntityName: 'HeadlessRelationChild' });

    listOptions = relationSource(active as DetailTableTab, owner.id);
    const listFixture = TestBed.createComponent(RelationListHostComponent);
    listFixture.detectChanges();
    const { list } = listFixture.componentInstance;
    await list.controller.refresh();
    expect(labels(list.snapshot().records)).toEqual(['一', '二']);

    await list.controller.create({ label: '四' });
    expect(labels(list.snapshot().records)).toEqual(['一', '二', '四']);
    const stored = await firstValueFrom(
      children().find({
        where: { combinator: 'and', rules: [{ field: 'label', operator: '=', value: '四' }] }
      } as never)
    );
    expect((stored as unknown as ChildRecord[]).map(record => record.groupId)).toEqual([owner.id]);
    detailFixture.destroy();
    listFixture.destroy();
  });
});
