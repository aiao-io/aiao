import { AiaoRx, Entity, EntityBase } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const angularModelMocks = vi.hoisted(() => ({
  EntityListComponent: class {},
  EntityDetailComponent: class {}
}));

vi.mock('@aiao/rx-model-angular', () => angularModelMocks);
vi.mock('@aiao/rx-angular', () => ({
  useCount: () => ({ value: () => 0 })
}));

import EntityDetailPage from './entity-detail.page';
import { parseEntityListMode } from './entity-list-mode';
import EntityListPage, { parseFixedQuery } from './entity-list.page';
import EntityPage from './entity.page';

/** 非 public namespace 的测试实体（壳页分组用）。 */
@Entity({ name: 'ShellOther', namespace: 'other' })
class ShellOther extends EntityBase {}

const makeAiaoRx = (entities: unknown[] = [Todo]) => ({ config: { entities } });
const makeRouter = () => ({ navigate: vi.fn(), events: of(new NavigationEnd(0, '/entities', '/entities')) });
const makeRoute = (children: unknown[] = []) => ({ children }) as unknown as ActivatedRoute;

const configure = (rx: ReturnType<typeof makeAiaoRx>, router: ReturnType<typeof makeRouter>, route: ActivatedRoute) => {
  TestBed.configureTestingModule({
    providers: [
      { provide: AiaoRx, useValue: rx },
      { provide: Router, useValue: router },
      { provide: ActivatedRoute, useValue: route }
    ]
  });
};

describe('entity demo page construction contracts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('entity 壳页：public 实体平铺、其余按 namespace 分组，无子路由时重定向到首个实体', () => {
    const rx = makeAiaoRx([ShellOther, Todo]);
    const router = makeRouter();
    const route = makeRoute([]);
    configure(rx, router, route);

    const page = TestBed.runInInjectionContext(() => new EntityPage());
    expect(page.publicEntities.map(e => e.name)).toEqual(['Todo']);
    expect(page.entityGroups).toEqual([
      { namespace: 'other', entities: [expect.objectContaining({ name: 'ShellOther', key: 'other:ShellOther' })] }
    ]);
    // 空子路由 → 相对导航到首个实体
    expect(router.navigate).toHaveBeenCalledWith(['other', 'ShellOther'], { relativeTo: route });
  });

  it('entity 壳页：已有子路由时不重定向', () => {
    const rx = makeAiaoRx([ShellOther, Todo]);
    const router = makeRouter();
    const route = makeRoute([{ snapshot: {} }]);
    configure(rx, router, route);

    TestBed.runInInjectionContext(() => new EntityPage());
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('entity-list 页以 namespace/name 路由输入定位实体（查看由组件内置编辑对话框承载）', () => {
    const rx = makeAiaoRx();
    const router = makeRouter();
    const route = makeRoute();
    configure(rx, router, route);

    const page = TestBed.runInInjectionContext(() => new EntityListPage());
    expect(page).toBeInstanceOf(EntityListPage);
    expect(page.rx).toBe(rx);
    expect(typeof page.namespace).toBe('function');
    expect(typeof page.name).toBe('function');
  });

  it('entity-list 页把 fixedQuery 查询参数（JSON）解析为固定查询，缺省时为 undefined', () => {
    const pinned = { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] };
    expect(parseFixedQuery(JSON.stringify(pinned))).toEqual(pinned);
    expect(parseFixedQuery(undefined)).toBeUndefined();
  });

  it('entity-list 页 mode=select 时列表进入选择模式，确认后列出所选实体的 id', () => {
    configure(makeAiaoRx(), makeRouter(), makeRoute());

    const page = TestBed.runInInjectionContext(() => new EntityListPage());
    expect(page.selectionResult()).toBeNull();
    page.showSelection([{ id: 'todo-a' }, { id: 'todo-b' }]);
    expect(page.selectionResult()).toBe('todo-a, todo-b');
  });

  it('entity-list 页的 mode 查询参数只认 default / select，缺省为 default，其它值直接抛错', () => {
    expect(parseEntityListMode(undefined)).toBe('default');
    expect(parseEntityListMode('default')).toBe('default');
    expect(parseEntityListMode('select')).toBe('select');
    expect(() => parseEntityListMode('pick')).toThrow('pick');
  });

  it('entity-detail 页按 namespace/name/entityId 路由输入定位实体，保存/取消后相对导航回实体列表', () => {
    const rx = makeAiaoRx();
    const router = makeRouter();
    const route = makeRoute();
    configure(rx, router, route);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const page = TestBed.runInInjectionContext(() => new EntityDetailPage());
    expect(page.rx).toBe(rx);
    expect(typeof page.namespace).toBe('function');
    expect(typeof page.name).toBe('function');
    expect(typeof page.entityId).toBe('function');

    page.onSaved({ title: 'todo-1' });
    page.onCancelled();

    expect(infoSpy).toHaveBeenCalledTimes(2);
    expect(router.navigate).toHaveBeenCalledTimes(2);
    expect(router.navigate).toHaveBeenNthCalledWith(1, ['..'], { relativeTo: route });
    expect(router.navigate).toHaveBeenNthCalledWith(2, ['..'], { relativeTo: route });
  });
});
