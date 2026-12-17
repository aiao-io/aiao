import { AiaoRx, SortOrderError, type HistoryScopeAPI } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-angular';
import { SortableFileNode } from '@aiao/rx-test/entities';
import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { treeMenuCatalogs } from '@modules/demo-i18n/tree-menu';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileDragDropService } from '../services/file-drag-drop.service';
import type { FilePathValidatorService } from '../services/file-path-validator.service';
import { SortMode } from './file-sorters';
import { TreeFileDragDropBase } from './tree-file-drag-drop.base';
import { TreeFileDragDropStore, TreeFileStore } from './tree-file.store';

const makeFile = (
  id: string,
  parentId: string | null,
  name: string,
  type: 'file' | 'folder' = 'folder'
): SortableFileNode =>
  ({
    id,
    parentId,
    name,
    type,
    extension: null,
    sortOrder: id,
    hasChildren: type === 'folder'
  }) as unknown as SortableFileNode;

const makeStore = (files: SortableFileNode[]) =>
  new TreeFileStore<typeof SortableFileNode>(
    {} as AiaoRx,
    {} as FilePathValidatorService,
    { value: signal(files) },
    SortableFileNode,
    undefined
  );

describe('TreeFileStore.treeNodes', () => {
  beforeEach(() => localStorage.clear());

  it('关键字无匹配时返回空树', () => {
    const store = makeStore([makeFile('root', null, '文档'), makeFile('child', 'root', '说明', 'file')]);
    store.expandedFileIds.set(new Set(['root']));

    store.setSearchKeyword('zzz-绝不匹配');

    expect(store.treeNodes()).toEqual([]);
  });

  it('关键字有匹配时只返回匹配项及其祖先', () => {
    const store = makeStore([
      makeFile('root', null, '文档'),
      makeFile('matched', 'root', '发布说明', 'file'),
      makeFile('other', 'root', '设计稿', 'file')
    ]);
    store.expandedFileIds.set(new Set(['root']));

    store.setSearchKeyword('发布');

    expect(store.treeNodes().map(item => item.node.id)).toEqual(['root', 'matched']);
  });

  it('按「名称.扩展名」搜索：库里的扩展名不带点，完整文件名与 .扩展名都命中', () => {
    const notes = { ...makeFile('notes', 'root', 'notes', 'file'), extension: 'txt' } as SortableFileNode;
    const store = makeStore([makeFile('root', null, 'Docs'), notes]);
    store.expandedFileIds.set(new Set(['root']));

    store.setSearchKeyword('notes.txt');
    expect(store.treeNodes().map(item => item.node.id)).toEqual(['root', 'notes']);

    store.setSearchKeyword('.txt');
    expect(store.treeNodes().map(item => item.node.id)).toEqual(['root', 'notes']);
  });

  it('搜索时临时展开折叠的祖先路径，用户的展开集合不变，清空搜索后恢复折叠', () => {
    const store = makeStore([
      makeFile('root', null, 'Docs'),
      makeFile('nested', 'root', 'Nested'),
      makeFile('notes', 'nested', 'notes', 'file'),
      makeFile('other', 'root', 'other', 'file')
    ]);

    store.setSearchKeyword('notes');

    expect(store.treeNodes().map(item => [item.node.id, item.isExpanded])).toEqual([
      ['root', true],
      ['nested', true],
      ['notes', false]
    ]);
    expect(store.expandedFileIds().size).toBe(0);

    store.setSearchKeyword('');

    expect(store.treeNodes().map(item => item.node.id)).toEqual(['root']);
  });

  it('建树顺序 = 查询顺序', () => {
    // 键的字典序（a < b < z）与查询给出的顺序相反：手动模式不得再按 sortOrder 排序
    const rootB = { ...makeFile('rb', null, 'B'), sortOrder: 'b' } as SortableFileNode;
    const rootA = { ...makeFile('ra', null, 'A'), sortOrder: 'a' } as SortableFileNode;
    const childZ = { ...makeFile('cz', 'rb', 'Z', 'file'), sortOrder: 'z' } as SortableFileNode;
    const childA = { ...makeFile('ca', 'rb', 'a', 'file'), sortOrder: 'a' } as SortableFileNode;
    const store = makeStore([rootB, rootA, childZ, childA]);
    store.expandedFileIds.set(new Set(['rb']));

    expect(store.sortMode()).toBe(SortMode.Manual);
    expect(store.treeNodes().map(item => item.node.id)).toEqual(['rb', 'cz', 'ca', 'ra']);
  });

  it('语言变化后重新应用用户界面排序规则', () => {
    const locale = signal('en');
    const arabicName = makeFile('arabic', null, '阿', 'file');
    const latinName = makeFile('latin', null, 'a', 'file');
    const store = new TreeFileStore<typeof SortableFileNode>(
      {} as AiaoRx,
      {} as FilePathValidatorService,
      { value: signal([arabicName, latinName]) },
      SortableFileNode,
      undefined,
      () => locale()
    );
    store.sortMode.set(SortMode.NameAsc);

    expect(store.treeNodes().map(item => item.node.id)).toEqual(['latin', 'arabic']);

    locale.set('zh-Hans');

    expect(store.treeNodes().map(item => item.node.id)).toEqual(['arabic', 'latin']);
  });
});

interface FindAllOptions {
  where?: { rules?: Array<{ field: string; value: unknown }> };
}

class TestFileEntity {
  static instances: TestFileEntity[] = [];
  static nextId = 0;
  /** 模拟库里的数据：被删节点 id -> 它的直接子节点 */
  static dbChildren = new Map<string, SortableFileNode[]>();
  /** 模拟库里的数据：被删节点 id -> 节点自身 + 全部后代（`findDescendants` 的语义） */
  static dbSubtree = new Map<string, SortableFileNode[]>();
  static readonly findAll = vi.fn((options: object) => {
    const parentId = (options as FindAllOptions).where?.rules?.find(rule => rule.field === 'parentId')?.value;
    return of(TestFileEntity.dbChildren.get(String(parentId)) ?? []);
  });
  static readonly findDescendants = vi.fn((options: { entityId: string }) =>
    of(TestFileEntity.dbSubtree.get(options.entityId) ?? [])
  );

  id = `new-file-${String(++TestFileEntity.nextId)}`;
  parentId: string | null = null;
  name = '';
  type: 'file' | 'folder' = 'folder';
  extension: string | null | undefined = null;
  size: number | null | undefined = null;
  /** 页面代码对 `sortOrder` 的每一次赋值都记在这里（新建 / 批量不得赋值） */
  sortOrderWrites: unknown[] = [];
  hasChildren = false;
  parent$ = { set: vi.fn() };
  readonly save = vi.fn(async () => this);
  readonly remove = vi.fn(async () => this);

  set sortOrder(value: unknown) {
    this.sortOrderWrites.push(value);
  }

  constructor() {
    TestFileEntity.instances.push(this);
  }

  static reset(): void {
    TestFileEntity.instances = [];
    TestFileEntity.nextId = 0;
    TestFileEntity.dbChildren.clear();
    TestFileEntity.dbSubtree.clear();
    TestFileEntity.findAll.mockClear();
    TestFileEntity.findDescendants.mockClear();
  }
}

const makeActionFile = (
  id: string,
  parentId: string | null,
  name: string,
  type: 'file' | 'folder' = 'folder',
  sortOrder = 'a0'
): SortableFileNode =>
  ({
    id,
    parentId,
    name,
    type,
    extension: type === 'file' ? '.txt' : null,
    size: type === 'file' ? 10 : null,
    sortOrder,
    hasChildren: type === 'folder',
    parent$: { set: vi.fn() },
    save: vi.fn(async function (this: SortableFileNode) {
      return this;
    }),
    remove: vi.fn(async function (this: SortableFileNode) {
      return this;
    })
  }) as unknown as SortableFileNode;

const makeActionStore = (files: SortableFileNode[]) => {
  const removeMany = vi.fn(async (files: SortableFileNode[]) => {
    void files;
  });
  const saveMany = vi.fn(async (files: SortableFileNode[]) => {
    void files;
  });
  const entityManager = {
    removeMany,
    saveMany
  };
  const pathValidator = {
    checkConflict: vi.fn((): ReturnType<FilePathValidatorService['checkConflict']> => null)
  };
  const history = { undo: vi.fn(), redo: vi.fn() };
  const resource = { value: signal(files) };
  const store = new TreeFileStore<typeof SortableFileNode>(
    { entityManager } as unknown as AiaoRx,
    pathValidator as unknown as FilePathValidatorService,
    resource,
    TestFileEntity as unknown as typeof SortableFileNode,
    history as unknown as HistoryScopeAPI
  );
  return { entityManager, history, pathValidator, resource, store };
};

describe('TreeFileStore actions', () => {
  beforeEach(() => {
    localStorage.clear();
    TestFileEntity.reset();
  });

  it('创建根文件夹、子文件夹和根/子文件，并保留正确的父级状态', async () => {
    const root = makeActionFile('root', null, '根', 'folder', 'a0');
    const { store } = makeActionStore([root]);

    expect(await store.createRootFolder('新根')).toBe(true);
    const [newRoot] = TestFileEntity.instances;
    expect(newRoot.type).toBe('folder');
    expect(newRoot.name).toBe('新根');
    expect(newRoot.save).toHaveBeenCalledOnce();
    expect(store.expandedFileIds()).toContain(newRoot.id);

    store.selectFolder(root.id);
    expect(await store.createSubFolder('子文件夹')).toBe(true);
    const newChild = TestFileEntity.instances[1];
    expect(newChild.parentId).toBe(root.id);
    expect(store.selectedFolderId()).toBeNull();

    expect(await store.createFile('说明', '.md', 42)).toBe(true);
    const newFile = TestFileEntity.instances[2];
    expect(newFile.type).toBe('file');
    expect(newFile.extension).toBe('md');
    expect(newFile.size).toBe(42);
    expect(newFile.parentId).toBeNull();
    expect(newFile.save).toHaveBeenCalledOnce();
  });

  /**
   * 缺陷一：根级已有文件夹 A（`a0`）与文件 X（`a1`）时，旧代码只在「根文件夹」里取尾键，
   * 给新文件夹 B 算出 `a1`，与 X 同键。排序键归引擎：新建只赋业务字段，不读兄弟、不赋 `sortOrder`。
   */
  it('新建文件夹 / 子文件夹 / 文件都不赋 sortOrder（缺陷一：根级文件夹与文件交替新建）', async () => {
    const folderA = makeActionFile('a', null, 'A', 'folder', 'a0');
    const fileX = makeActionFile('x', null, 'X', 'file', 'a1');
    const { store } = makeActionStore([folderA, fileX]);

    await store.createRootFolder('B');
    store.selectFolder(folderA.id);
    await store.createSubFolder('子文件夹');
    await store.createFile('说明', '.md', 1);

    const [rootB, sub, file] = TestFileEntity.instances;
    expect(rootB.sortOrderWrites).toEqual([]);
    expect(sub.sortOrderWrites).toEqual([]);
    expect(file.sortOrderWrites).toEqual([]);
    expect([rootB.save, sub.save, file.save].every(save => save.mock.calls.length === 1)).toBe(true);
  });

  it('冲突时不创建，编辑时排除自身并清理编辑状态', async () => {
    const file = makeActionFile('file', null, '说明', 'file');
    const { pathValidator, store } = makeActionStore([file]);
    pathValidator.checkConflict.mockReturnValueOnce({
      conflictPath: '/说明.txt',
      conflictNode: file,
      attemptedName: '说明.txt'
    });

    expect(await store.createFile('说明', '.txt', 1)).toBe(false);
    expect(TestFileEntity.instances).toHaveLength(0);
    expect(store.pathConflictWarning()?.attemptedName).toBe('说明.txt');

    store.clearPathConflict();
    store.startEdit(file.id);
    await store.saveEdit('README', '.md');
    expect(file.name).toBe('README');
    expect(file.extension).toBe('.md');
    expect(file.save).toHaveBeenCalledOnce();
    expect(store.editingFileId()).toBeNull();
  });

  it('叶子直接删除，父节点级联删除后清空确认态', async () => {
    const root = makeActionFile('root', null, '根');
    const child = makeActionFile('child', 'root', '子');
    const grandchild = makeActionFile('grandchild', 'child', '孙', 'file');
    const leaf = makeActionFile('leaf', null, '叶', 'file');
    TestFileEntity.dbChildren.set('root', [child]);
    TestFileEntity.dbSubtree.set('root', [root, child, grandchild]);
    const { entityManager, store } = makeActionStore([root, child, grandchild, leaf]);

    await store.deleteFile(leaf);
    expect(leaf.remove).toHaveBeenCalledOnce();

    await store.deleteFile(root);
    expect(store.fileToDelete()).toBe(root);
    expect(store.deleteImpact()).toEqual({ childrenCount: 1, descendantsCount: 2 });

    await store.executeCascadeDelete();
    expect(entityManager.removeMany).toHaveBeenCalledWith([root, child, grandchild]);
    expect(store.fileToDelete()).toBeNull();
    expect(store.deleteImpact()).toEqual({ childrenCount: 0, descendantsCount: 0 });

    await store.deleteAllFiles();
    expect(entityManager.removeMany).toHaveBeenLastCalledWith([root, child, grandchild, leaf]);
  });

  describe('删除读库里的子节点，不看页面已加载的节点', () => {
    it('页面没加载子节点（懒加载折叠）时，库里有子节点也要弹对话框而不是直接 remove()', async () => {
      const folded = makeActionFile('folded', null, '折叠的文件夹');
      const unloadedA = makeActionFile('a', 'folded', 'A', 'file');
      const unloadedB = makeActionFile('b', 'folded', 'B', 'file');
      TestFileEntity.dbChildren.set('folded', [unloadedA, unloadedB]);
      TestFileEntity.dbSubtree.set('folded', [folded, unloadedA, unloadedB]);
      const { store } = makeActionStore([folded]);

      await store.deleteFile(folded);

      expect(folded.remove).not.toHaveBeenCalled();
      expect(store.fileToDelete()).toBe(folded);
      expect(store.deleteImpact()).toEqual({ childrenCount: 2, descendantsCount: 2 });
      expect(TestFileEntity.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { combinator: 'and', rules: [{ field: 'parentId', operator: '=', value: 'folded' }] }
        })
      );
    });

    it('查询不传 orderBy', async () => {
      const folded = makeActionFile('folded', null, '折叠的文件夹');
      TestFileEntity.dbChildren.set('folded', [makeActionFile('a', 'folded', 'A', 'file')]);
      TestFileEntity.dbSubtree.set('folded', [folded]);
      const { store } = makeActionStore([folded]);

      await store.deleteFile(folded);

      expect(TestFileEntity.findAll).toHaveBeenCalledOnce();
      expect(TestFileEntity.findAll.mock.calls[0]?.[0]).not.toHaveProperty('orderBy');
    });

    it('库里没有子节点（页面却有过期的子节点）时直接 remove()', async () => {
      const leaf = makeActionFile('leaf', null, '叶');
      const stale = makeActionFile('stale', 'leaf', '过期', 'file');
      const { store } = makeActionStore([leaf, stale]);

      await store.deleteFile(leaf);

      expect(leaf.remove).toHaveBeenCalledOnce();
      expect(store.fileToDelete()).toBeNull();
    });

    it('级联删除的子孙集合取自库的 findDescendants，一次 removeMany 提交', async () => {
      const folded = makeActionFile('folded', null, '折叠的文件夹');
      const child = makeActionFile('child', 'folded', '子');
      const grandchild = makeActionFile('grandchild', 'child', '孙', 'file');
      TestFileEntity.dbChildren.set('folded', [child]);
      TestFileEntity.dbSubtree.set('folded', [folded, child, grandchild]);
      const { entityManager, store } = makeActionStore([folded]);

      await store.deleteFile(folded);
      await store.executeCascadeDelete();

      expect(TestFileEntity.findDescendants).toHaveBeenCalledWith({ entityId: 'folded' });
      expect(entityManager.removeMany).toHaveBeenCalledExactlyOnceWith([folded, child, grandchild]);
      expect(child.remove).not.toHaveBeenCalled();
      expect(store.fileToDelete()).toBeNull();
    });

    it('关闭对话框后影响统计清零', async () => {
      const folded = makeActionFile('folded', null, '折叠的文件夹');
      const child = makeActionFile('child', 'folded', '子');
      TestFileEntity.dbChildren.set('folded', [child]);
      TestFileEntity.dbSubtree.set('folded', [folded, child]);
      const { store } = makeActionStore([folded]);

      await store.deleteFile(folded);
      store.cancelDelete();

      expect(store.fileToDelete()).toBeNull();
      expect(store.deleteImpact()).toEqual({ childrenCount: 0, descendantsCount: 0 });
    });
  });

  it('搜索、排序、全量展开折叠和本地持久化保持一致', () => {
    const root = makeActionFile('root', null, '文档', 'folder', 'a0');
    const child = makeActionFile('child', 'root', '发布说明', 'file', 'b0');
    const other = makeActionFile('other', null, '图片', 'file', 'c0');
    const { history, store } = makeActionStore([root, child, other]);

    store.expandedFileIds.set(new Set([root.id]));
    store.setSearchKeyword('发布');
    expect(store.matchedFileIds()).toEqual(new Set(['root', 'child']));
    expect(store.treeNodes().map(item => item.node.id)).toEqual(['root', 'child']);
    expect(store.isAllExpanded()).toBe(true);

    store.setSortMode(SortMode.NameDesc);
    expect(localStorage.getItem('file-manager-sort-mode')).toBe(SortMode.NameDesc);
    store.setSearchKeyword('');
    store.toggleExpandAll();
    expect(store.expandedFileIds()).toEqual(new Set());
    store.toggleExpandAll();
    expect(store.expandedFileIds()).toEqual(new Set(['root']));
    expect(store.isAllExpanded()).toBe(true);
    store.toggleExpandAll();
    expect(store.expandedFileIds()).toEqual(new Set());
    store.selectFolder(root.id);
    store.selectFolder(root.id);
    store.cancelSelectFolder();
    store.clearPathConflict();

    expect(store.selectedFolderId()).toBeNull();
    expect(history.undo).not.toHaveBeenCalled();
  });

  it('批量添加是单次 saveMany，节点不带 sortOrder，也不读页面已加载的节点', async () => {
    const existing = makeActionFile('root', null, '已有', 'folder', 'a0');
    const { entityManager, store } = makeActionStore([existing]);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);

    await store.addBatch(5);

    expect(entityManager.saveMany).toHaveBeenCalledOnce();
    const files = entityManager.saveMany.mock.calls[0][0] as unknown as TestFileEntity[];
    expect(files).toHaveLength(5);
    expect(files.every(file => file.sortOrderWrites.length === 0)).toBe(true);
    expect(new Set(files.map(file => file.id)).size).toBe(5);
    random.mockRestore();
  });
});

/** 目标行的矩形：高 90，上三分之一 [0,30)、中间 [30,60]、下三分之一 (60,90]。 */
const ROW = { top: 0, height: 90 } as DOMRect;
const BEFORE = 5;
const INTO = 45;
const AFTER = 85;

const makeDragStore = (files: SortableFileNode[]) => {
  const reorder = vi.fn(async (id: string, target: object) => {
    void id;
    void target;
  });
  const getRepository = vi.fn(() => ({ reorder }));
  const history = { undo: vi.fn(), redo: vi.fn() } as unknown as HistoryScopeAPI;
  const store = new TreeFileDragDropStore<typeof SortableFileNode>(
    { entityManager: { getRepository } } as unknown as AiaoRx,
    {} as FilePathValidatorService,
    new FileDragDropService(),
    { value: signal(files) },
    TestFileEntity as unknown as typeof SortableFileNode,
    history
  );
  return { store, reorder, history };
};

/** 拖动 `draggedId`，在 `targetId` 行的 `clientY` 处放下，返回拖动中的判定结果。 */
const dragAndDrop = async (
  store: TreeFileDragDropStore<typeof SortableFileNode>,
  files: SortableFileNode[],
  draggedId: string,
  targetId: string,
  clientY: number
) => {
  const target = files.find(file => file.id === targetId)!;
  store.onDragStart(draggedId);
  const over = store.onDragOver(target, clientY, ROW);
  await store.onDrop(target);
  return over;
};

describe('TreeFileDragDropStore 拖放交给引擎', () => {
  const idleState = { draggedItemId: null, targetItemId: null, dropMode: null, isValidTarget: false };

  beforeEach(() => {
    localStorage.clear();
    TestFileEntity.reset();
  });

  it('维护拖拽状态、无效目标和目标后代高亮', async () => {
    const dragged = makeActionFile('dragged', null, '拖动', 'file', 'a0');
    const target = makeActionFile('target', null, '目标', 'folder', 'b0');
    const child = makeActionFile('target-child', target.id, '子', 'file', 'a0');
    const files = [dragged, target, child];
    const { store, reorder } = makeDragStore(files);

    store.onDragStart(dragged.id);
    expect(store.invalidTargets()).toEqual(new Set(['dragged']));
    const over = store.onDragOver(target, INTO, ROW);
    expect(over).toEqual({ dropMode: 'into', isValid: true });
    expect(store.highlightedFileIds()).toEqual(new Set(['target-child']));

    await store.onDrop(target);
    expect(reorder).toHaveBeenCalledExactlyOnceWith('dragged', { group: { parentId: 'target' } });
    expect(store.expandedFileIds()).toContain(target.id);
    expect(store.dragDropState()).toEqual(idleState);

    store.onDragEnd();
    expect(store.dragDropState().dropMode).toBeNull();
  });

  it('手动模式前后放置的邻居取自组的完整序列', async () => {
    const files = [
      makeActionFile('A', null, 'A'),
      makeActionFile('B', null, 'B'),
      makeActionFile('C', null, 'C', 'file'),
      makeActionFile('x', 'A', 'x', 'file')
    ];
    const { store, reorder } = makeDragStore(files);

    await dragAndDrop(store, files, 'x', 'B', AFTER);

    expect(reorder).toHaveBeenCalledExactlyOnceWith('x', { prevId: 'B', nextId: 'C' });
  });

  it('上一次拖放的写入未完成时开始下一次拖放：迟到的复位不能抹掉新拖放的状态', async () => {
    const files = [
      makeActionFile('A', null, 'A'),
      makeActionFile('B', null, 'B', 'file'),
      makeActionFile('C', null, 'C', 'file')
    ];
    let resolveReorder!: () => void;
    // 第一次拖放的引擎写入挂起（CI 上 OPFS 事务可能慢到百毫秒级，期间用户已开始下一次拖放）
    const reorder = vi.fn(() => new Promise<void>(resolve => (resolveReorder = resolve)));
    const getRepository = vi.fn(() => ({ reorder }));
    const history = { undo: vi.fn(), redo: vi.fn() } as unknown as HistoryScopeAPI;
    const store = new TreeFileDragDropStore<typeof SortableFileNode>(
      { entityManager: { getRepository } } as unknown as AiaoRx,
      {} as FilePathValidatorService,
      new FileDragDropService(),
      { value: signal(files) },
      TestFileEntity as unknown as typeof SortableFileNode,
      history
    );

    // 第一次拖放：B 拖进 A，放下后写入挂起
    store.onDragStart('B');
    store.onDragOver(files[0], INTO, ROW);
    const firstDrop = store.onDrop(files[0]);

    // 第二次拖放开始：C 拖到 A 的上沿，状态已建立
    store.onDragStart('C');
    store.onDragOver(files[0], BEFORE, ROW);
    expect(store.dragDropState().draggedItemId).toBe('C');
    expect(store.dragDropState().targetItemId).toBe('A');

    // 第一次的写入这时才完成：它的复位只该清它自己的拖放，不能抹掉第二次的
    resolveReorder();
    await firstDrop;

    expect(store.dragDropState().draggedItemId).toBe('C');
    expect(store.dragDropState().targetItemId).toBe('A');
    expect(store.dragDropState().dropMode).toBe('before');
    expect(reorder).toHaveBeenCalledExactlyOnceWith('B', { group: { parentId: 'A' } });
  });

  describe('reject / noop 不调用 reorder', () => {
    it('拖到自己或后代、拖进文件都被拒，高亮为无效', async () => {
      const files = [
        makeActionFile('F', null, 'F'),
        makeActionFile('c', 'F', 'c', 'file'),
        makeActionFile('Y', null, 'Y', 'file')
      ];
      const { store, reorder } = makeDragStore(files);

      for (const clientY of [BEFORE, INTO, AFTER]) {
        expect((await dragAndDrop(store, files, 'F', 'c', clientY)).isValid).toBe(false);
      }
      expect((await dragAndDrop(store, files, 'F', 'Y', INTO)).isValid).toBe(false);

      expect(reorder).not.toHaveBeenCalled();
      expect(store.dragDropState()).toEqual(idleState);
    });

    it('手动模式原位放下', async () => {
      const files = [makeActionFile('A', null, 'A'), makeActionFile('B', null, 'B'), makeActionFile('C', null, 'C')];
      const { store, reorder } = makeDragStore(files);

      const over = await dragAndDrop(store, files, 'B', 'C', BEFORE);

      expect(over.isValid).toBe(true);
      expect(reorder).not.toHaveBeenCalled();
    });
  });

  describe('非手动模式', () => {
    const makeFiles = () => [
      makeActionFile('F', null, 'F'),
      makeActionFile('x', 'F', 'x', 'file'),
      makeActionFile('G', null, 'G'),
      makeActionFile('H', null, 'H')
    ];

    it('非手动模式同级前后放置被拒、不调用 reorder', async () => {
      const files = makeFiles();
      const { store, reorder } = makeDragStore(files);
      store.setSortMode(SortMode.NameAsc);

      // 根级节点之间（根级目标行仍分三档）
      expect((await dragAndDrop(store, files, 'G', 'H', BEFORE)).isValid).toBe(false);
      expect((await dragAndDrop(store, files, 'G', 'H', AFTER)).isValid).toBe(false);

      expect(reorder).not.toHaveBeenCalled();
    });

    it('非手动模式非根级目标行整行为拖进；拖进当前父文件夹被拒', async () => {
      const files = [...makeFiles(), makeActionFile('y', 'F', 'y', 'file')];
      const { store, reorder } = makeDragStore(files);
      store.setSortMode(SortMode.NameAsc);

      // 目标 y 是 F 的子节点（非根级、文件）：上三分之一也落成 into，文件不能拖进
      const over = await dragAndDrop(store, files, 'x', 'y', BEFORE);
      expect(over).toEqual({ dropMode: 'into', isValid: false });
      // 拖进当前父文件夹 F
      expect((await dragAndDrop(store, files, 'x', 'F', INTO)).isValid).toBe(false);

      expect(reorder).not.toHaveBeenCalled();
    });

    it('非手动模式子级拖到根级节点下方 → { group: { parentId: null } }', async () => {
      const files = makeFiles();
      const { store, reorder } = makeDragStore(files);
      store.setSortMode(SortMode.NameAsc);

      const over = await dragAndDrop(store, files, 'x', 'G', AFTER);

      expect(over).toEqual({ dropMode: 'after', isValid: true });
      expect(reorder).toHaveBeenCalledExactlyOnceWith('x', { group: { parentId: null } });
    });

    it('非手动模式拖进文件夹 → { group: { parentId } }，成功后展开目标', async () => {
      const files = makeFiles();
      const { store, reorder } = makeDragStore(files);
      store.setSortMode(SortMode.NameAsc);

      await dragAndDrop(store, files, 'H', 'G', INTO);

      expect(reorder).toHaveBeenCalledExactlyOnceWith('H', { group: { parentId: 'G' } });
      expect(store.expandedFileIds()).toContain('G');
    });
  });

  describe('拖放失败进页内提示', () => {
    afterEach(() => {
      TestBed.resetTestingModule();
      vi.useRealTimers();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    const makeHost = (files: SortableFileNode[]) => {
      const parts = makeDragStore(files);
      TestBed.configureTestingModule({
        providers: [
          { provide: PLATFORM_ID, useValue: 'browser' },
          { provide: AiaoRx, useValue: {} },
          provideI18n(() => new I18n({ defaultLocale: 'zh-Hans', deviceLocale: 'zh-Hans', catalogs: treeMenuCatalogs }))
        ]
      });
      class Host extends TreeFileDragDropBase<typeof SortableFileNode> {
        constructor() {
          super(
            parts.store,
            { value: signal(files) },
            TestFileEntity as unknown as typeof SortableFileNode,
            parts.history
          );
        }
      }
      const host = TestBed.runInInjectionContext(() => new Host());
      return { host, ...parts };
    };

    const dropEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as DragEvent;
    const makeFiles = () => [
      makeActionFile('A', null, 'A'),
      makeActionFile('B', null, 'B'),
      makeActionFile('X', null, 'X')
    ];

    it('滚动等待渲染完成，连续请求各自在原定时刻滚动', () => {
      vi.useFakeTimers();
      const { host } = makeHost(makeFiles());
      const scrollIntoView = vi.fn();
      const element = { scrollIntoView } as unknown as Element;
      const query = vi.spyOn(document, 'querySelector').mockReturnValue(element);

      host.scrollToFile('A');
      vi.advanceTimersByTime(50);
      host.scrollToFile('B');
      vi.advanceTimersByTime(49);
      expect(query).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(query).toHaveBeenCalledExactlyOnceWith('[data-file-id="A"]');
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth', block: 'nearest' });

      vi.advanceTimersByTime(50);
      expect(query).toHaveBeenNthCalledWith(2, '[data-file-id="B"]');
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    });

    it('销毁时取消全部待滚动计时器，之后清空队列不再访问 document', () => {
      vi.useFakeTimers();
      const { host } = makeHost(makeFiles());
      host.scrollToFile('A');
      host.scrollToFile('B');

      TestBed.resetTestingModule();
      const query = vi.spyOn(document, 'querySelector');
      expect(vi.getTimerCount()).toBe(0);
      vi.runAllTimers();

      expect(query).not.toHaveBeenCalled();
    });

    it('销毁后到达的滚动请求不再创建计时器或访问 document', () => {
      vi.useFakeTimers();
      const { host } = makeHost(makeFiles());
      TestBed.resetTestingModule();
      const query = vi.spyOn(document, 'querySelector');

      host.scrollToFile('A');
      expect(vi.getTimerCount()).toBe(0);
      vi.runAllTimers();

      expect(query).not.toHaveBeenCalled();
    });

    it('reorder 抛 SortOrderError 时页内提示「拖放失败：…」、拖拽状态复位、不弹窗', async () => {
      const alertSpy = vi.fn();
      vi.stubGlobal('alert', alertSpy);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const files = makeFiles();
      const { host, store, reorder } = makeHost(files);
      const error = new SortOrderError('SortableFileNode', 'staleTarget', '邻居已不相邻');
      reorder.mockRejectedValueOnce(error);

      store.onDragStart('X');
      store.onDragOver(files[0], AFTER, ROW);
      await host.onDrop(dropEvent, files[0]);

      expect(host.writeError()).toBe(`拖放失败：${error.message}`);
      expect(host.writeError()).toContain('邻居已不相邻');
      expect(store.dragDropState()).toEqual(idleState);
      expect(alertSpy).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('「删除全部」失败进页内提示，不成为未处理拒绝', async () => {
      const files = makeFiles();
      const { host, store } = makeHost(files);
      vi.spyOn(store, 'deleteAllFiles').mockRejectedValueOnce(new Error('外键冲突'));

      await host.delete_all.execute();

      expect(host.writeError()).toBe('删除全部失败：外键冲突');
    });

    it('下一次拖放清空错误', async () => {
      const files = makeFiles();
      const { host, store, reorder } = makeHost(files);
      reorder.mockRejectedValueOnce(new SortOrderError('SortableFileNode', 'staleTarget', '邻居已不相邻'));

      store.onDragStart('X');
      store.onDragOver(files[0], AFTER, ROW);
      await host.onDrop(dropEvent, files[0]);
      expect(host.writeError()).not.toBeNull();

      store.onDragStart('X');
      store.onDragOver(files[0], AFTER, ROW);
      await host.onDrop(dropEvent, files[0]);

      expect(host.writeError()).toBeNull();
      expect(reorder).toHaveBeenCalledTimes(2);
    });
  });
});
