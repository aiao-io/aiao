/**
 * EntityDetail 在真实 PGlite 上的重名提示与共享实例还原（US-105 AC#3 / #4 / #10 / #12 / #16）。
 *
 * 唯一约束由数据库判定：拒绝从真实引擎抛出，经适配器归一、控制器归因，到达字段旁的提示，中间没有替身。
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
  type EntityMetadata,
  type EntityType
} from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import type { FormFieldConfig, FormMode } from '@aiao/rx-model';
import { ApplicationRef, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, type Observable } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetailComponent } from '../../entity-detail/entity-detail';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

interface EntityDetailProps {
  entityId?: string;
  formData?: Record<string, unknown>;
  formFields?: FormFieldConfig[];
  formMode?: FormMode;
  metadata?: EntityMetadata;
}

/** 等界面随真实引擎收敛：全量并行时单次写入可能要十几秒，上限与用例时限同口径 */
function settled<T>(check: () => T): Promise<T> {
  return vi.waitFor(check, { timeout: process.env['CI'] ? 60_000 : 20_000 });
}

@Entity({
  name: 'PGliteAsset',
  namespace: 'field_errors',
  tableName: 'pglite_asset',
  properties: [
    { name: 'name', type: PropertyType.string, required: true, unique: true },
    { name: 'note', type: PropertyType.string, nullable: true }
  ],
  relations: [
    {
      name: 'parts',
      displayName: '部件',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'PGlitePart',
      mappedProperty: 'asset'
    }
  ]
})
class PGliteAsset extends EntityBase {
  declare name: string;
  declare note: string | null;
}

@Entity({
  name: 'PGlitePart',
  namespace: 'field_errors',
  tableName: 'pglite_part',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [
    {
      name: 'asset',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PGliteAsset',
      mappedProperty: 'parts',
      nullable: true
    }
  ]
})
class PGlitePart extends EntityBase {
  declare label: string;
  declare assetId: string | null;
}

const ASSET = PGliteAsset as unknown as EntityType;
const PART = PGlitePart as unknown as EntityType;

const FIELDS: FormFieldConfig[] = [
  { field: 'name', displayName: '名称', type: 'string', required: true },
  { field: 'note', displayName: '备注', type: 'string' }
];

const NAME_TAKEN = '名称已存在，请使用其他名称。';

describe('EntityDetail 重名提示与实例还原（真实 PGlite，US-105）', () => {
  let rx: AiaoRx;

  beforeAll(async () => {
    // Angular 包的用例跑在独立的 VM 上下文里，structuredClone 来自外层：它复制出的日期不是这里的 Date 的实例，
    // PGlite 会拒收。浏览器里两者同源，没有这回事，所以按内部标签认日期
    Object.defineProperty(Date, Symbol.hasInstance, {
      value: (value: unknown) => Object.prototype.toString.call(value) === '[object Date]'
    });
    rx = new AiaoRx({
      dbName: `field-errors-${crypto.randomUUID()}`,
      entities: [ASSET, PART],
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
    for (const type of [PART, ASSET]) await rx.entityManager.removeMany(await all(type));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── 端内装配：以下几个函数之后的用例三端逐字相同 ─────────────────────────────

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
  });

  const mountDetail = (props: EntityDetailProps) => {
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const submitted = vi.fn();
    const created = vi.fn();
    fixture.componentInstance.formSubmitted.subscribe(submitted);
    fixture.componentInstance.formCreated.subscribe(created);
    const update = async (over: EntityDetailProps): Promise<void> => {
      for (const [name, value] of Object.entries(over)) fixture.componentRef.setInput(name, value);
      fixture.detectChanges();
    };
    void update({ metadata: getEntityMetadata(PGliteAsset), formFields: FIELDS, ...props });
    return {
      host: fixture.nativeElement as HTMLElement,
      submitted,
      created,
      update,
      unmount: () => fixture.destroy()
    };
  };

  /** 让界面处理完一次操作 */
  const settle = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, 0));
    await TestBed.inject(ApplicationRef).whenStable();
  };

  const type = async (host: HTMLElement, field: string, value: string): Promise<void> => {
    const control = input(host, field);
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };

  // ── 界面与数据读取 ──────────────────────────────────────────────────────────

  const input = (host: HTMLElement, field: string): HTMLInputElement =>
    host.querySelector<HTMLInputElement>(`form [data-field="${field}"] input`)!;
  const hint = (host: HTMLElement, field: string): string | undefined =>
    host.querySelector(`form [data-field="${field}"] [role="alert"]`)?.textContent?.trim();
  /** 保存被拒、界面已有反应；提示的位置与文案由前几条用例检查 */
  const rejected = (host: HTMLElement): Promise<void> =>
    settled(() =>
      expect(host.querySelector('form [role="alert"], [data-testid="entity-detail-errors"]')).not.toBeNull()
    );
  const press = async (host: HTMLElement, text: string): Promise<void> => {
    [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!.click();
    await settle();
  };

  const all = (type: EntityType): Promise<never[]> =>
    firstValueFrom(
      rx.entityManager
        .getRepository(type)
        .find({ where: { combinator: 'and', rules: [] } } as never) as unknown as Observable<never[]>
    );
  /** 数据库里实际的 `[名称, 备注]`，不经实例缓存 */
  const rows = async (): Promise<unknown> => {
    const adapter = await rx.getAdapter('pglite');
    const { rows: found } = await (adapter as unknown as AiaoRxAdapterPGlite).rawQuery(
      'SELECT "name", "note" FROM "field_errors"."pglite_asset" ORDER BY "name"'
    );
    return found;
  };
  const stored = async (name: string, note: string | null = null): Promise<PGliteAsset> => {
    const asset = rx.entityManager.instantiate(ASSET, { name, note }) as unknown as PGliteAsset;
    await rx.entityManager.save(asset as never);
    return asset;
  };
  const mountEdit = async (asset: PGliteAsset) => {
    const detail = mountDetail({ formMode: 'edit', entityId: asset.id });
    await settled(() => expect(input(detail.host, 'name').value).toBe(asset.name));
    return detail;
  };

  // ── 用例 ─────────────────────────────────────────────────────────────────

  it('AC#3 新增重名：提示在字段旁、输入保留，没有写入；改名后新增成功', async () => {
    await stored('甲');
    const { host, created } = mountDetail({ formMode: 'create', formData: { name: '甲', note: '备注' } });
    await press(host, '保存');
    await settled(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));
    expect(input(host, 'note').value).toBe('备注');
    expect(await rows()).toEqual([['甲', null]]);

    await type(host, 'name', '乙');
    await press(host, '保存');
    await settled(() => expect(created).toHaveBeenCalledTimes(1));
    expect(await rows()).toEqual([
      ['乙', '备注'],
      ['甲', null]
    ]);
  });

  it('AC#3 带关联草稿的新增重名：父子都没有写入，提示仍在字段旁', async () => {
    await stored('甲');
    const part = rx.entityManager.instantiate(PART, { label: '螺丝' }) as unknown as PGlitePart;
    const { host, created } = mountDetail({ formMode: 'create', formData: { name: '甲', parts: [part] } });
    await press(host, '保存');
    await settled(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));
    expect(await rows()).toHaveLength(1);
    expect(await all(PART)).toEqual([]);
    expect(created).not.toHaveBeenCalled();
  });

  it('AC#4 不改名保存成功；改名撞上另一条：提示在字段旁，两条记录都不变', async () => {
    await stored('甲');
    const { host, submitted } = await mountEdit(await stored('乙'));
    await type(host, 'note', '先改备注');
    await press(host, '保存');
    await settled(() => expect(submitted).toHaveBeenCalledTimes(1));

    await type(host, 'name', '甲');
    await press(host, '保存');
    await settled(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));
    expect(input(host, 'note').value).toBe('先改备注');
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(await rows()).toEqual([
      ['乙', '先改备注'],
      ['甲', null]
    ]);
  });

  it('AC#16 两张表单都通过预校验后同时保存同名：一张成功，另一张在字段旁提示', async () => {
    const forms = [
      mountDetail({ formMode: 'create', formData: { name: '同名' } }),
      mountDetail({ formMode: 'create', formData: { name: '同名' } })
    ];
    for (const { host } of forms)
      [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === '保存')!.click();
    await settled(() => expect(forms.map(({ host }) => hint(host, 'name')).filter(Boolean)).toEqual([NAME_TAKEN]));
    await settle();
    expect(forms.map(({ created }) => created.mock.calls.length).sort()).toEqual([0, 1]);
    expect(await rows()).toHaveLength(1);
  });

  it.each(['取消', '卸载'])('决定 7 编辑被拒后%s：共享实例回到已落库的值', async leaving => {
    await stored('甲');
    const asset = await stored('乙', '原备注');
    const { host, unmount } = await mountEdit(asset);
    await type(host, 'name', '甲');
    await type(host, 'note', '新备注');
    await press(host, '保存');
    await rejected(host);

    if (leaving === '取消') await press(host, '取消');
    else unmount();
    expect({ name: asset.name, note: asset.note }).toEqual({ name: '乙', note: '原备注' });
    expect(getEntityStatus(asset as never).modified).toBe(false);
  });

  it('决定 7 别处改了我没动的字段、我的保存因重名被拒：修正后重试不写回旧值', async () => {
    await stored('甲');
    const asset = await stored('乙', '旧备注');
    const { host, submitted } = await mountEdit(asset);
    asset.note = '别处改的';
    await rx.entityManager.save(asset as never);

    await type(host, 'name', '甲');
    await press(host, '保存');
    await rejected(host);
    await type(host, 'name', '丙');
    await press(host, '保存');
    await settled(() => expect(submitted).toHaveBeenCalledTimes(1));
    expect(await rows()).toEqual([
      ['丙', '别处改的'],
      ['甲', null]
    ]);
  });
});
