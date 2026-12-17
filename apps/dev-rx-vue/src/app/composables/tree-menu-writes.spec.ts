/**
 * 树菜单三个 composable 的写入契约（US-031 阶段 A，`contracts/demo-write-paths.md`）。
 *
 * @remarks
 * 与 Angular / React 两端同口径断言：新建、批量写入里没有 `sortOrder`；批量是一次 `saveMany`；
 * 删除并提升子节点是一次 `mutations`，子节点取自库而不是页面已加载的列表；
 * 折叠节点（子节点未加载）删除时仍弹对话框；写入失败时设置页内错误状态，且不留未处理拒绝、不走 toast。
 *
 * 实体换成不依赖 AiaoRx 初始化的替身（真实实体构造需要全局 AiaoRx）；
 * 替身只记录「被赋了哪些字段」，所以 `'sortOrder' in menu` 能抓到任何对排序键的赋值。
 */
import type { AiaoRx } from '@aiao/rx';
import { SortableMenuLarge } from '@aiao/rx-test/entities';
import { BehaviorSubject, of, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const zhT = vi.hoisted(() => {
  const names: Record<string, string> = {
    'page.tree.writeOp.create': '新建',
    'page.tree.writeOp.rename': '重命名',
    'page.tree.writeOp.batchAdd': '批量添加',
    'page.tree.writeOp.delete': '删除',
    'page.tree.writeOp.deleteAll': '删除全部',
    'page.tree.writeOp.cascadeDelete': '级联删除',
    'page.tree.writeOp.deletePromote': '删除并提升子节点',
    'page.tree.writeOp.drag': '拖放'
  };
  return (key: string, params?: Record<string, unknown>): string => {
    if (key === 'page.tree.writeFailed') return `${params?.operation ?? ''}失败：${params?.message ?? ''}`;
    return names[key] ?? key;
  };
});
vi.mock('@aiao/rx-i18n-vue', () => ({
  useI18n: () => ({ t: zhT, locale: { value: 'zh-Hans' } }),
  useI18nOptional: () => ({ t: zhT, locale: { value: 'zh-Hans' } })
}));

import { createApp, ref, toRaw } from 'vue';
import { useToast } from './useToast';
import { useTreeMenuLazyStore } from './useTreeMenuLazyStore';
import { useTreeMenuStore } from './useTreeMenuStore';
import { useTreeMenuVirtualStore } from './useTreeMenuVirtualStore';

type FakeMenu = {
  id: string;
  title: string;
  parentId: string | null;
  hasChildren: boolean;
  save: Mock<() => Promise<unknown>>;
  remove: Mock<() => Promise<unknown>>;
  reset: Mock<() => void>;
} & Record<string, unknown>;

const registry = vi.hoisted(() => ({
  /** 被 store 新建出来的实例（夹具不记录在内） */
  created: [] as unknown[],
  /** 非空时，之后新建的实例保存会抛出它 */
  saveError: null as Error | null,
  findAll: vi.fn(),
  getEntityMutations: vi.fn()
}));

vi.mock('@aiao/rx', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rx')>()),
  getEntityMutations: registry.getEntityMutations,
  // 替身没有实体状态：失败时退回 parentId 后按剩余差异重算 modified，这里给一份空差异
  getEntityStatus: () => ({ patch: {}, modified: false })
}));

vi.mock('@aiao/rx-test/entities', () => {
  class FakeEntity {
    static findAll = registry.findAll;
    readonly id = crypto.randomUUID();
    parentId: string | null = null;
    hasChildren = false;
    readonly save = vi.fn(async () => {
      if (registry.saveError) throw registry.saveError;
      return this;
    });
    readonly remove = vi.fn(async () => this);
    readonly reset = vi.fn();
    readonly parent$ = {
      set: (parent: { id: string } | null) => {
        this.parentId = parent?.id ?? null;
      }
    };

    constructor(data: Record<string, unknown> = {}) {
      Object.assign(this, data);
      registry.created.push(this);
    }
  }
  return {
    SortableMenuSimple: class SortableMenuSimple extends FakeEntity {},
    SortableMenuLarge: class SortableMenuLarge extends FakeEntity {}
  };
});

/** store 新建出来的实例 */
const created = (): FakeMenu[] => registry.created as FakeMenu[];

/** 夹具：模拟库里已有的节点，不计入 store 新建的实例 */
const FakeCtor: unknown = SortableMenuLarge;
const fixture = (data: Partial<FakeMenu> = {}): FakeMenu => {
  const menu = new (FakeCtor as new (data: Record<string, unknown>) => FakeMenu)(data);
  registry.created.pop();
  return menu;
};

const makeAiaoRx = () => ({
  entityManager: {
    saveMany: vi.fn<(entities: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
    mutations: vi.fn<(options: unknown) => Promise<void>>().mockResolvedValue(undefined),
    removeMany: vi.fn<(entities: unknown[]) => Promise<void>>().mockResolvedValue(undefined)
  }
});

type FakeAiaoRx = ReturnType<typeof makeAiaoRx>;

const asAiaoRx = (rx: FakeAiaoRx): AiaoRx => rx as unknown as AiaoRx;

/** 各 composable 对外一致的最小操作面，用例只通过它驱动。 */
interface Harness {
  rx: FakeAiaoRx;
  writeError(): string | null;
  clearWriteError(): void;
  menuToDelete(): unknown;
  childrenCountInDialog(): number;
  /** 是否已落库：页面据此决定是否清空输入 */
  addRoot(title: string): Promise<boolean>;
  addChild(parent: FakeMenu, title: string): Promise<boolean>;
  commitEdit(menu: FakeMenu): Promise<unknown>;
  addManyMenus(count: number): Promise<unknown>;
  /** 叶子节点的删除入口：virtual / lazy 直接删，simple 走对话框确认 */
  deleteLeaf(menu: FakeMenu): Promise<unknown>;
  deleteMenu(menu: FakeMenu): Promise<unknown>;
  executeCascadeDelete(): Promise<unknown>;
  executePromoteChildrenDelete(): Promise<unknown>;
  /** 删除全部 */
  deleteAll(): Promise<unknown>;
  /** 让「从库里按父节点取直接子节点」返回这批子节点 */
  setDbChildren(children: FakeMenu[]): void;
  /** 让「从库里取全表」返回这批节点（级联删除读全表的页用） */
  setDbAll(all: FakeMenu[]): void;
  /** 库里被读过的次数：同级查询、全表读取都算 */
  dbReads(): number;
}

type HarnessFactory = (memory?: FakeMenu[]) => Harness;

const mountedApps: Array<{ unmount(): void }> = [];

const inApp = <T>(setup: () => T): T => {
  let result: T | undefined;
  const app = createApp({
    setup() {
      result = setup();
      return () => null;
    }
  });
  app.mount(document.createElement('div'));
  mountedApps.push(app);
  if (result === undefined) throw new Error('store creation failed');
  return result;
};

const simpleHarness: HarnessFactory = (memory = []) => {
  const rx = makeAiaoRx();
  const store = useTreeMenuStore(ref(memory as never[]), asAiaoRx(rx));
  return {
    rx,
    writeError: () => store.writeError.value,
    clearWriteError: store.clearWriteError,
    menuToDelete: () => store.menuToDelete.value,
    childrenCountInDialog: () => store.deleteImpact.value.childrenCount,
    addRoot: title => store.addRoot(title),
    addChild: (parent, title) => store.addChild(parent as never, title),
    commitEdit: menu => store.commitEdit(menu as never),
    addManyMenus: count => store.addManyMenus(count),
    deleteLeaf: async menu => {
      await store.deleteMenu(menu as never);
      await store.executeCascadeDelete();
    },
    deleteMenu: menu => store.deleteMenu(menu as never),
    executeCascadeDelete: store.executeCascadeDelete,
    executePromoteChildrenDelete: store.executePromoteChildrenDelete,
    deleteAll: () => store.deleteAllMenus(),
    setDbChildren: children => registry.findAll.mockReturnValue(of(children)),
    setDbAll: () => undefined,
    dbReads: () => registry.findAll.mock.calls.length
  };
};

const virtualHarness: HarnessFactory = (memory = []) => {
  const rx = makeAiaoRx();
  const store = useTreeMenuVirtualStore(ref(memory as never[]), asAiaoRx(rx));
  return {
    rx,
    writeError: () => store.writeError.value,
    clearWriteError: store.clearWriteError,
    menuToDelete: () => store.menuToDelete.value,
    childrenCountInDialog: () => store.deleteImpact.value.childrenCount,
    addRoot: title => store.addRoot(title),
    addChild: (parent, title) => store.addChild(parent as never, title),
    commitEdit: menu => store.commitEdit(menu as never),
    addManyMenus: count => store.addManyMenus(count),
    deleteLeaf: menu => store.deleteMenu(menu as never),
    deleteMenu: menu => store.deleteMenu(menu as never),
    executeCascadeDelete: store.executeCascadeDelete,
    executePromoteChildrenDelete: store.executePromoteChildrenDelete,
    deleteAll: () => store.deleteAllMenus(),
    setDbChildren: children => registry.findAll.mockReturnValue(of(children)),
    setDbAll: () => undefined,
    dbReads: () => registry.findAll.mock.calls.length
  };
};

const lazyHarness: HarnessFactory = () => {
  const rx = makeAiaoRx();
  const observeChildMenus = vi.fn<(parentId: string) => Observable<never[]>>(() => of([]));
  const observeAllMenus = vi.fn(() => of([] as never[]));
  const dataSource = { observeAllMenus, observeChildMenus, observeRootMenus: () => of([] as never[]) };
  const store = inApp(() => useTreeMenuLazyStore(asAiaoRx(rx), dataSource));
  return {
    rx,
    writeError: () => store.writeError.value,
    clearWriteError: store.clearWriteError,
    menuToDelete: () => store.menuToDelete.value,
    childrenCountInDialog: () => store.deleteImpact.value?.childrenCount ?? 0,
    addRoot: title => store.addRoot(title),
    addChild: (parent, title) => store.addChild(parent as never, title),
    commitEdit: menu => store.commitEdit(menu as never),
    addManyMenus: count => store.addManyMenus(count),
    deleteLeaf: menu => store.deleteMenu(menu as never),
    deleteMenu: menu => store.deleteMenu(menu as never),
    executeCascadeDelete: store.executeCascadeDelete,
    executePromoteChildrenDelete: store.executePromoteChildrenDelete,
    deleteAll: () => store.deleteAllMenus(),
    setDbChildren: children => observeChildMenus.mockReturnValue(of(children as never[])),
    setDbAll: all => observeAllMenus.mockReturnValue(of(all as never[])),
    dbReads: () => observeChildMenus.mock.calls.length + observeAllMenus.mock.calls.length
  };
};

const harnesses: Array<[string, HarnessFactory]> = [
  ['useTreeMenuStore（simple）', simpleHarness],
  ['useTreeMenuVirtualStore（virtual）', virtualHarness],
  ['useTreeMenuLazyStore（lazy）', lazyHarness]
];

describe.each(harnesses)('%s 的写入契约', (_name, makeHarness) => {
  beforeEach(() => {
    registry.created.length = 0;
    registry.saveError = null;
    registry.findAll.mockReset();
    registry.findAll.mockReturnValue(of([]));
    registry.getEntityMutations.mockReset();
    registry.getEntityMutations.mockImplementation((options: unknown) => ({ mutationsOf: options }));
    useToast().toasts.value.forEach(toast => useToast().dismiss(toast.id));
  });

  afterEach(() => {
    mountedApps.splice(0).forEach(app => app.unmount());
  });

  describe('新建', () => {
    it('根节点：一次保存，实例不带 sortOrder，不发同级查询', async () => {
      const h = makeHarness();
      const readsBefore = h.dbReads();

      expect(await h.addRoot('Root')).toBe(true);

      const [menu] = created();
      expect(created()).toHaveLength(1);
      expect(menu.save).toHaveBeenCalledTimes(1);
      expect(menu.title).toBe('Root');
      expect(menu.parentId).toBeNull();
      expect('sortOrder' in menu).toBe(false);
      expect(h.dbReads()).toBe(readsBefore);
    });

    it('子节点：一次保存，parentId 指向父节点，实例不带 sortOrder，不发同级查询', async () => {
      const parent = fixture({ id: 'parent-1' });
      const h = makeHarness([parent]);
      const readsBefore = h.dbReads();

      expect(await h.addChild(parent, 'Child')).toBe(true);

      const [menu] = created();
      expect(created()).toHaveLength(1);
      expect(menu.save).toHaveBeenCalledTimes(1);
      expect(menu.parentId).toBe('parent-1');
      expect('sortOrder' in menu).toBe(false);
      expect(h.dbReads()).toBe(readsBefore);
    });

    it('失败：写入「新建失败：…」且不抛出；下一次成功的写入清掉提示', async () => {
      const h = makeHarness();
      registry.saveError = new Error('boom');

      expect(await h.addRoot('Root')).toBe(false);

      expect(h.writeError()).toBe('新建失败：boom');

      registry.saveError = null;
      expect(await h.addRoot('Another')).toBe(true);

      expect(h.writeError()).toBeNull();
    });

    it('子节点失败同样写入「新建失败：…」', async () => {
      const parent = fixture({ id: 'parent-1' });
      const h = makeHarness([parent]);
      registry.saveError = new Error('boom');

      expect(await h.addChild(parent, 'Child')).toBe(false);

      expect(h.writeError()).toBe('新建失败：boom');
    });

    it('clearWriteError 清掉提示', async () => {
      const h = makeHarness();
      registry.saveError = new Error('boom');
      await h.addRoot('Root');

      h.clearWriteError();

      expect(h.writeError()).toBeNull();
    });
  });

  describe('重命名', () => {
    it('保存成功：不报错', async () => {
      const menu = fixture({ id: 'm1', title: 'Renamed' });
      const h = makeHarness([menu]);

      await h.commitEdit(menu);

      expect(menu.save).toHaveBeenCalledTimes(1);
      expect(h.writeError()).toBeNull();
      expect(menu.reset).not.toHaveBeenCalled();
    });

    it('保存失败：写入「重命名失败：…」，实例回退到库里的状态，不抛出', async () => {
      const menu = fixture({ id: 'm1', title: 'Renamed' });
      menu.save.mockRejectedValueOnce(new Error('boom'));
      const h = makeHarness([menu]);

      await h.commitEdit(menu);

      expect(h.writeError()).toBe('重命名失败：boom');
      expect(menu.reset).toHaveBeenCalledTimes(1);
    });
  });

  describe('批量添加', () => {
    it('整批一次 saveMany，节点不带 sortOrder，不读全表取根', async () => {
      const h = makeHarness();
      const readsBefore = h.dbReads();

      await h.addManyMenus(100);

      expect(h.rx.entityManager.saveMany).toHaveBeenCalledTimes(1);
      const [batch] = h.rx.entityManager.saveMany.mock.calls[0] as [FakeMenu[]];
      expect(batch).toHaveLength(100);
      for (const menu of batch) {
        expect('sortOrder' in menu).toBe(false);
        expect(menu.save).not.toHaveBeenCalled();
      }
      expect(h.dbReads()).toBe(readsBefore);
      expect(h.writeError()).toBeNull();
    });

    it('失败：写入「批量添加失败：…」且不抛出', async () => {
      const h = makeHarness();
      h.rx.entityManager.saveMany.mockRejectedValueOnce(new Error('boom'));

      await h.addManyMenus(100);

      expect(h.writeError()).toBe('批量添加失败：boom');
    });
  });

  describe('删除', () => {
    it('叶子节点删除失败：写入「删除失败：…」，不走 toast，不抛出', async () => {
      const leaf = fixture({ id: 'leaf', parentId: null });
      leaf.remove.mockRejectedValueOnce(new Error('boom'));
      const h = makeHarness([leaf]);

      await h.deleteLeaf(leaf);

      expect(h.writeError()).toBe('删除失败：boom');
      expect(useToast().toasts.value).toHaveLength(0);
    });

    it('是否弹对话框以库里的直接子节点为准：折叠、子节点未加载的节点也弹，且不直接 remove', async () => {
      const parent = fixture({ id: 'p', parentId: null, hasChildren: false });
      const h = makeHarness([parent]);
      h.setDbChildren([fixture({ id: 'c1', parentId: 'p' }), fixture({ id: 'c2', parentId: 'p' })]);

      await h.deleteMenu(parent);

      expect(parent.remove).not.toHaveBeenCalled();
      expect(toRaw(h.menuToDelete())).toBe(parent);
      expect(h.childrenCountInDialog()).toBe(2);
    });

    it('级联删除失败：写入「级联删除失败：…」，对话框关闭，不抛出', async () => {
      const parent = fixture({ id: 'p', parentId: null });
      const child = fixture({ id: 'c1', parentId: 'p' });
      child.remove.mockRejectedValueOnce(new Error('boom'));
      // lazy 页的级联删除走 removeMany，其余走逐个 remove；两条路径都让它失败
      const h = makeHarness([parent, child]);
      h.setDbChildren([child]);
      h.setDbAll([parent, child]);
      h.rx.entityManager.removeMany.mockRejectedValueOnce(new Error('boom'));
      await h.deleteMenu(parent);

      await h.executeCascadeDelete();

      expect(h.writeError()).toBe('级联删除失败：boom');
      expect(h.menuToDelete()).toBeNull();
    });
  });

  describe('删除全部', () => {
    it('失败：写入「删除全部失败：…」且不抛出', async () => {
      const h = makeHarness();
      h.rx.entityManager.removeMany.mockRejectedValueOnce(new Error('boom'));

      await h.deleteAll();

      expect(h.writeError()).toBe('删除全部失败：boom');
    });
  });

  describe('删除并提升子节点', () => {
    it('子节点取自库：只改 parentId，与删除同一次 mutations 提交，不逐条保存', async () => {
      const grandparentId = 'g';
      const parent = fixture({ id: 'p', parentId: grandparentId });
      const c1 = fixture({ id: 'c1', parentId: 'p' });
      const c2 = fixture({ id: 'c2', parentId: 'p' });
      // 页面已加载的列表里一个子节点都没有（折叠、未加载）：子节点只能来自库
      const h = makeHarness([parent]);
      h.setDbChildren([c1, c2]);
      await h.deleteMenu(parent);

      await h.executePromoteChildrenDelete();

      expect(registry.getEntityMutations).toHaveBeenCalledTimes(1);
      expect(registry.getEntityMutations).toHaveBeenCalledWith({
        needSaveEntities: [c1, c2],
        needRemoveEntities: [parent]
      });
      // 传给引擎的必须是原始实体，不是 menuToDelete 这个 ref 里的响应式代理（代理身份对不上实体状态表）
      const [options] = registry.getEntityMutations.mock.calls[0] as [{ needRemoveEntities: unknown[] }];
      expect(options.needRemoveEntities[0]).toBe(parent);
      expect(h.rx.entityManager.mutations).toHaveBeenCalledTimes(1);
      expect(h.rx.entityManager.mutations).toHaveBeenCalledWith(registry.getEntityMutations.mock.results[0].value);
      expect(c1.parentId).toBe(grandparentId);
      expect(c2.parentId).toBe(grandparentId);
      expect('sortOrder' in c1).toBe(false);
      expect('sortOrder' in c2).toBe(false);
      for (const entity of [c1, c2, parent]) {
        expect(entity.save).not.toHaveBeenCalled();
        expect(entity.remove).not.toHaveBeenCalled();
      }
      expect(h.menuToDelete()).toBeNull();
      expect(h.writeError()).toBeNull();
    });

    it('被删节点是根节点：子节点的 parentId 变为 null', async () => {
      const parent = fixture({ id: 'p', parentId: null });
      const child = fixture({ id: 'c1', parentId: 'p' });
      const h = makeHarness([parent]);
      h.setDbChildren([child]);
      await h.deleteMenu(parent);

      await h.executePromoteChildrenDelete();

      expect(child.parentId).toBeNull();
    });

    it('失败：写入「删除并提升子节点失败：…」，对话框关闭，不抛出', async () => {
      const parent = fixture({ id: 'p', parentId: null });
      const h = makeHarness([parent]);
      const child = fixture({ id: 'c1', parentId: 'p' });
      h.setDbChildren([child]);
      await h.deleteMenu(parent);
      h.rx.entityManager.mutations.mockRejectedValueOnce(new Error('boom'));

      await h.executePromoteChildrenDelete();

      expect(h.writeError()).toBe('删除并提升子节点失败：boom');
      expect(h.menuToDelete()).toBeNull();
      // 共享实例上不留失败的移动
      expect(child.parentId).toBe('p');
    });
  });
});

describe('useTreeMenuLazyStore（lazy）的折叠与批量添加收尾', () => {
  /** 按 parentId 取直接子节点；全量查询换成可观察是否还有订阅者的流。 */
  const lazySource = (rows: FakeMenu[]) => {
    const all$ = new BehaviorSubject<never[]>(rows as never[]);
    const dataSource = {
      observeRootMenus: () => of(rows.filter(row => row.parentId === null) as never[]),
      observeChildMenus: (parentId: string) => of(rows.filter(row => row.parentId === parentId) as never[]),
      observeAllMenus: () => all$.asObservable()
    };
    return { all$, dataSource };
  };

  beforeEach(() => {
    registry.created.length = 0;
    registry.saveError = null;
  });

  afterEach(() => {
    mountedApps.splice(0).forEach(app => app.unmount());
  });

  it('折叠父节点同时清掉后代的展开标记：重开父节点时子节点是折叠的', async () => {
    const p = fixture({ id: 'p', parentId: null, hasChildren: true, title: 'p' });
    const c = fixture({ id: 'c', parentId: 'p', hasChildren: true, title: 'c' });
    const g = fixture({ id: 'g', parentId: 'c', title: 'g' });
    const { dataSource } = lazySource([p, c, g]);
    const store = inApp(() => useTreeMenuLazyStore(asAiaoRx(makeAiaoRx()), dataSource));
    await store.toggleExpand('p');
    await store.toggleExpand('c');
    expect(store.treeNodes.value.map(node => node.menu.id)).toEqual(['p', 'c', 'g']);

    await store.toggleExpand('p');
    await store.toggleExpand('p');

    expect(store.treeNodes.value.map(node => [node.menu.id, node.isExpanded])).toEqual([
      ['p', true],
      ['c', false]
    ]);
    expect(store.expandedIds.value).toEqual(new Set(['p']));
  });

  it('展开全部之后批量添加：全量订阅保留，之后的写入继续回流', async () => {
    const a = fixture({ id: 'a', parentId: null, hasChildren: true, title: 'a' });
    const b = fixture({ id: 'b', parentId: 'a', title: 'b' });
    const { all$, dataSource } = lazySource([a, b]);
    const store = inApp(() => useTreeMenuLazyStore(asAiaoRx(makeAiaoRx()), dataSource));
    store.expandAll();

    await store.addManyMenus(1);

    expect(all$.observed).toBe(true);
    const createdMenu = fixture({ id: 'created', parentId: 'a', title: 'created' });
    all$.next([a, b, createdMenu] as never[]);
    expect(store.treeNodes.value.map(node => node.menu.id)).toEqual(['a', 'b', 'created']);
  });

  it('批量添加途中卸载：收尾不再重建订阅', async () => {
    const { all$, dataSource } = lazySource([fixture({ id: 'a', parentId: null, title: 'a' })]);
    const rx = makeAiaoRx();
    let finishSave: () => void = () => undefined;
    rx.entityManager.saveMany.mockImplementationOnce(() => new Promise<void>(resolve => (finishSave = resolve)));
    const store = inApp(() => useTreeMenuLazyStore(asAiaoRx(rx), dataSource));
    store.expandAll();

    const adding = store.addManyMenus(1);
    mountedApps.splice(0).forEach(app => app.unmount());
    finishSave();
    await adding;

    expect(all$.observed).toBe(false);
  });
});
