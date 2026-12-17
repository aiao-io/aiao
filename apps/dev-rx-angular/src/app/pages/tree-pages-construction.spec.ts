import { AiaoRx } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-angular';
import { SortableFileNode, SortableMenuLarge, SortableMenuSimple } from '@aiao/rx-test/entities';
import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { treeMenuCatalogs } from '@modules/demo-i18n/tree-menu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const angularMocks = vi.hoisted(() => ({
  useFindAll: vi.fn(() => ({ value: () => [] })),
  useAction: vi.fn((action: (...args: never[]) => unknown) => action)
}));

vi.mock('@aiao/rx-angular', () => angularMocks);

import FileManagerSimplePage from './file-manager/file-manager-simple/file-manager-simple.page';
import FileManagerVirtualPage from './file-manager/file-manager-virtual/file-manager-virtual.page';
import { FileDragDropService } from './file-manager/services/file-drag-drop.service';
import { FilePathValidatorService } from './file-manager/services/file-path-validator.service';
import { MenuDragDropService } from './menu/services/menu-drag-drop.service';
import { MenuSearchService } from './menu/services/menu-search.service';
import MenuTreeLazyPage from './menu/tree-menu-lazy/tree-menu-lazy.page';
import { HISTORY, TreeMenuLazyStore } from './menu/tree-menu-lazy/tree-menu-lazy.store';
import MenuTreeSimplePage from './menu/tree-menu-simple/tree-menu-simple.page';
import MenuTreeVirtualPage from './menu/tree-menu-virtual/tree-menu-virtual.page';

const makeAiaoRx = () => ({
  versionManager: { history: vi.fn(() => ({ undo: vi.fn(), redo: vi.fn() })) },
  entityManager: { saveMany: vi.fn(), removeMany: vi.fn() }
});

const configure = (rx: ReturnType<typeof makeAiaoRx>) => {
  TestBed.configureTestingModule({
    providers: [
      provideI18n(() => new I18n({ defaultLocale: 'zh-Hans', deviceLocale: 'zh-Hans', catalogs: treeMenuCatalogs })),
      { provide: AiaoRx, useValue: rx },
      { provide: PLATFORM_ID, useValue: 'browser' },
      MenuSearchService,
      MenuDragDropService,
      FileDragDropService,
      FilePathValidatorService
    ]
  });
};

describe('tree demo page construction contracts', () => {
  beforeEach(() => {
    angularMocks.useFindAll.mockClear();
    angularMocks.useAction.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('simple/virtual 菜单页都复用统一的 store 基类契约', () => {
    const rx = makeAiaoRx();
    configure(rx);

    const simple = TestBed.runInInjectionContext(() => new MenuTreeSimplePage());
    const virtual = TestBed.runInInjectionContext(() => new MenuTreeVirtualPage());
    const menu = { id: 'menu-1', parentId: null, title: '菜单', sortOrder: 'a0' } as unknown as SortableMenuSimple;

    simple.toggleExpand(menu);
    simple.selectParent(menu.id);
    simple.cancelSelectParent();
    simple.clearSearch();
    virtual.onDragEnd();
    virtual.onDragOver({ preventDefault: vi.fn() } as unknown as DragEvent, menu as unknown as SortableMenuLarge);

    expect(simple.trackByMenuId(0, { menu, level: 0, isExpanded: false, hasChildren: false })).toBe(menu.id);
    expect(virtual.itemSize).toBe(44);
    expect(rx.versionManager.history).toHaveBeenCalledWith(SortableMenuSimple);
    expect(rx.versionManager.history).toHaveBeenCalledWith(SortableMenuLarge);
  });

  it('提交入口按实时 selectedParentId 分流，不依赖模板渲染快照', async () => {
    const rx = makeAiaoRx();
    configure(rx);

    const simple = TestBed.runInInjectionContext(() => new MenuTreeSimplePage());
    const addRootMenu = vi.spyOn(simple.store, 'addRootMenu').mockResolvedValue(true);
    const addChildMenu = vi.spyOn(simple.store, 'addChildMenu').mockResolvedValue(true);
    const event = { preventDefault: vi.fn() } as unknown as Event;

    simple.$new_menu_title.set('根菜单');
    await simple.onFormSubmit(event);

    expect(addRootMenu).toHaveBeenCalledWith('根菜单');
    expect(addChildMenu).not.toHaveBeenCalled();

    // zoneless 下 selectParent 之后不跑变更检测就提交：必须仍然走子菜单分支
    simple.selectParent('menu-1');
    simple.$new_menu_title.set('子菜单');
    await simple.onFormSubmit(event);

    expect(addChildMenu).toHaveBeenCalledWith('子菜单');
    expect(addRootMenu).toHaveBeenCalledOnce();
  });

  it('懒加载菜单页只通过懒 store 控制展开、错误与销毁', () => {
    const rx = makeAiaoRx();
    const history = { undo: vi.fn(), redo: vi.fn() };
    const historyFactory = vi.fn(() => history);
    const expandedMenuIds = signal(new Set<string>());
    const loadingNodes = signal(new Set<string>());
    const nodeErrors = signal(new Map<string, Error>());
    const lazyStore = {
      visibleNodes: signal<SortableMenuLarge[]>([]),
      expandedMenuIds,
      editingMenuId: signal<string | null>(null),
      selectedParentId: signal<string | null>(null),
      menuToDelete: signal<SortableMenuLarge | null>(null),
      pathConflictWarning: signal(null),
      searchKeyword: signal(''),
      matchedMenuIds: signal(new Set<string>()),
      deleteImpact: signal({ childrenCount: 0, descendantsCount: 0 }),
      expandedCount: signal(0),
      isAllExpanded: signal(false),
      treeNodes: signal([]),
      dragDropState: signal({
        draggedItemId: null,
        targetItemId: null,
        dropMode: null,
        isValidTarget: false
      }),
      highlightedMenuIds: signal(new Set<string>()),
      loadingNodes,
      nodeErrors,
      isExpanded: vi.fn((id: string) => expandedMenuIds().has(id)),
      expandNode: vi.fn((id: string) => expandedMenuIds.set(new Set([id]))),
      collapseNode: vi.fn((id: string) =>
        expandedMenuIds.update(set => {
          const next = new Set(set);
          next.delete(id);
          return next;
        })
      ),
      expandAll: vi.fn(),
      collapseAll: vi.fn(),
      retryLoadChildren: vi.fn(),
      ngOnDestroy: vi.fn()
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AiaoRx, useValue: rx },
        { provide: PLATFORM_ID, useValue: 'browser' },
        provideI18n(() => new I18n({ defaultLocale: 'zh-Hans', deviceLocale: 'zh-Hans', catalogs: treeMenuCatalogs })),
        MenuSearchService,
        MenuDragDropService,
        { provide: TreeMenuLazyStore, useValue: lazyStore },
        { provide: HISTORY, useFactory: historyFactory }
      ]
    });

    const page = TestBed.runInInjectionContext(() => new MenuTreeLazyPage());
    const menu = { id: 'menu-1', parentId: null, title: '菜单', sortOrder: 'a0' } as unknown as SortableMenuLarge;
    const error = new Error('加载失败');
    loadingNodes.set(new Set([menu.id]));
    nodeErrors.set(new Map([[menu.id, error]]));

    expect(page.store).toBe(lazyStore);
    expect(page.history).toBe(history);
    expect(historyFactory).toHaveBeenCalledOnce();
    expect(rx.versionManager.history).not.toHaveBeenCalled();
    page.toggleExpand(menu);
    expect(lazyStore.expandNode).toHaveBeenCalledWith(menu.id);
    expect(page.isNodeLoading(menu.id)).toBe(true);
    expect(page.getNodeError(menu.id)).toBe(error);
    page.retryLoadChildren(menu.id);
    page.toggleExpandAll();
    page.ngOnDestroy();

    expect(lazyStore.retryLoadChildren).toHaveBeenCalledWith(menu.id);
    expect(lazyStore.expandAll).toHaveBeenCalledOnce();
    expect(lazyStore.ngOnDestroy).toHaveBeenCalledOnce();
  });

  it('simple/virtual 文件页覆盖显示名、模式切换和虚拟滚动初始化', () => {
    vi.useFakeTimers();
    const rx = makeAiaoRx();
    configure(rx);

    const simple = TestBed.runInInjectionContext(() => new FileManagerSimplePage());
    const virtual = TestBed.runInInjectionContext(() => new FileManagerVirtualPage());
    const folder = { id: 'folder', type: 'folder', name: '文档', extension: null } as unknown as SortableFileNode;
    const plain = { id: 'plain', type: 'file', name: 'README', extension: null } as unknown as SortableFileNode;
    const complete = {
      id: 'complete',
      type: 'file',
      name: 'README.txt',
      extension: 'txt'
    } as unknown as SortableFileNode;
    const missing = { id: 'missing', type: 'file', name: 'README', extension: 'txt' } as unknown as SortableFileNode;
    const iconFile = { id: 'icon', type: 'file', name: 'README', extension: '.txt' } as unknown as SortableFileNode;

    expect(simple.getDisplayName(folder)).toBe('文档');
    expect(simple.getDisplayName(plain)).toBe('README');
    expect(simple.getDisplayName(complete)).toBe('README.txt');
    expect(simple.getDisplayName(missing)).toBe('README.txt');
    expect(simple.getFileIconName(iconFile)).toBe('file-text');

    simple.toggleAddingMode();
    expect(simple.$is_adding_file()).toBe(true);
    expect(simple.$new_file_extension()).toBe('.txt');
    expect(simple.isSubmitDisabled()).toBe(true);

    const viewport = {
      scrollTo: vi.fn(),
      getBoundingClientRect: () => ({ top: 0, bottom: 100 }),
      scrollTop: 0,
      scrollHeight: 500,
      clientHeight: 100
    };
    const header = { offsetHeight: 20 };
    Object.defineProperty(virtual, 'scrollViewport', { value: () => ({ nativeElement: viewport }) });
    Object.defineProperty(virtual, 'fullHeader', { value: () => ({ nativeElement: header }) });
    virtual.onScroll({ target: { scrollTop: 30 } } as unknown as Event);
    virtual.scroll_to_top();
    vi.runAllTimers();

    expect(virtual.$show_sticky_header()).toBe(true);
    expect(viewport.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(virtual.$virtual_scroll_ready()).toBe(true);
  });
});
