import { AiaoRx } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-angular';
import { SortableFileLarge } from '@aiao/rx-test/entities';
import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { treeMenuCatalogs } from '@modules/demo-i18n/tree-menu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FileManagerLazyPage from './file-manager-lazy/file-manager-lazy.page';
import { FILE_HISTORY, TreeFileLazyStore } from './file-manager-lazy/file-manager-lazy.store';

describe('file manager construction contract', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('懒加载页复用 DI 提供的唯一 store 与 history', () => {
    const lazyStore = {
      visibleNodes: signal<SortableFileLarge[]>([]),
      pathConflictWarning: signal(null),
      setSearchKeyword: vi.fn()
    } as unknown as TreeFileLazyStore<typeof SortableFileLarge>;
    const history = { undo: vi.fn(), redo: vi.fn() };
    const storeFactory = vi.fn(() => lazyStore);
    const historyFactory = vi.fn(() => history);

    TestBed.configureTestingModule({
      providers: [
        { provide: AiaoRx, useValue: {} },
        { provide: PLATFORM_ID, useValue: 'browser' },
        provideI18n(() => new I18n({ defaultLocale: 'zh-Hans', deviceLocale: 'zh-Hans', catalogs: treeMenuCatalogs })),
        { provide: TreeFileLazyStore, useFactory: storeFactory },
        { provide: FILE_HISTORY, useFactory: historyFactory }
      ]
    });

    const page = TestBed.runInInjectionContext(() => new FileManagerLazyPage());

    expect(page.store).toBe(lazyStore);
    expect(page.history).toBe(history);
    expect(storeFactory).toHaveBeenCalledTimes(1);
    expect(historyFactory).toHaveBeenCalledTimes(1);
  });

  it('懒加载页的显示、委托和销毁行为保持可观察', () => {
    const loadingNodes = signal(new Set<string>());
    const nodeErrors = signal(new Map<string, Error>());
    const lazyStore = {
      visibleNodes: signal<SortableFileLarge[]>([]),
      pathConflictWarning: signal(null),
      expandedFileIds: signal(new Set<string>()),
      editingFileId: signal<string | null>(null),
      selectedFolderId: signal<string | null>(null),
      fileToDelete: signal<SortableFileLarge | null>(null),
      searchKeyword: signal(''),
      matchedFileIds: signal(new Set<string>()),
      expandedCount: signal(0),
      isAllExpanded: signal(false),
      treeNodes: signal([]),
      deleteImpact: signal({ childrenCount: 0, descendantsCount: 0 }),
      sortMode: signal('manual'),
      dragDropState: signal({
        draggedItemId: null,
        targetItemId: null,
        dropMode: null,
        isValidTarget: false
      }),
      invalidTargets: signal(new Set<string>()),
      highlightedFileIds: signal(new Set<string>()),
      loadingNodes,
      nodeErrors,
      setSearchKeyword: vi.fn(),
      retryLoadChildren: vi.fn(),
      ngOnDestroy: vi.fn()
    };
    const history = { undo: vi.fn(), redo: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        { provide: AiaoRx, useValue: {} },
        { provide: PLATFORM_ID, useValue: 'browser' },
        provideI18n(() => new I18n({ defaultLocale: 'zh-Hans', deviceLocale: 'zh-Hans', catalogs: treeMenuCatalogs })),
        { provide: TreeFileLazyStore, useValue: lazyStore },
        { provide: FILE_HISTORY, useValue: history }
      ]
    });

    const page = TestBed.runInInjectionContext(() => new FileManagerLazyPage());
    const folder = { type: 'folder', name: '文档', extension: null } as unknown as SortableFileLarge;
    const plainFile = { type: 'file', name: 'README', extension: null } as unknown as SortableFileLarge;
    const namedFile = { type: 'file', name: 'README.txt', extension: 'txt' } as unknown as SortableFileLarge;
    const extensionFile = { type: 'file', name: 'README', extension: 'txt' } as unknown as SortableFileLarge;

    expect(page.getDisplayName(folder)).toBe('文档');
    expect(page.getDisplayName(plainFile)).toBe('README');
    expect(page.getDisplayName(namedFile)).toBe('README.txt');
    expect(page.getDisplayName(extensionFile)).toBe('README.txt');

    const error = new Error('加载失败');
    loadingNodes.set(new Set(['folder']));
    nodeErrors.set(new Map([['folder', error]]));
    expect(page.isNodeLoading('folder')).toBe(true);
    expect(page.getNodeError('folder')).toBe(error);
    page.retryLoadChildren('folder');
    page.clearSearch();
    expect(lazyStore.retryLoadChildren).toHaveBeenCalledWith('folder');
    expect(lazyStore.setSearchKeyword).toHaveBeenCalledWith('');

    page.toggle_history();
    page.ngOnDestroy();
    expect(lazyStore.ngOnDestroy).toHaveBeenCalledOnce();
  });
});
