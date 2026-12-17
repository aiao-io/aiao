import { AiaoRx, type AiaoRxEntityId, UUID } from '@aiao/rx';
import { useI18nOptional } from '@aiao/rx-i18n-react';
import { SortableFileLarge } from '@aiao/rx-test/entities';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { firstValueFrom } from 'rxjs';
import { formatFileName, normalizeFileExtension } from '../pages/file-manager/utils/file-name';
import { getSortComparator, loadStoredSortMode, persistSortMode, SortMode } from '../utils/file-sorters';
import { generateBatchFiles } from '../utils/file-utils';
import { collectLoadedDescendants, withoutIds } from '../utils/lazy-tree';
import { byParent, collectSubtreePostOrder } from '../utils/tree-scope';
import { useTreeWriteError } from './useTreeWriteError';

/** 批量删除的单批条数 —— 一次性把整表读进内存正是 P0-1 要消灭的东西。 */
const DELETE_BATCH_SIZE = 200;

/**
 * 取某个父节点下的直接子节点（查询不传 `orderBy`，引擎按手动顺序 `[parentId, sortOrder, id]` 返回）。
 *
 * 模块级导出而非挂在 store 返回值上：页面的重命名冲突检测按需调它，
 * 而 store 返回的是每次 render 都换新的对象字面量，经它取会把页面的 useCallback 链打脏（P2-7）。
 */
export const fetchFileChildren = (parentId: AiaoRxEntityId | null): Promise<SortableFileLarge[]> =>
  firstValueFrom(
    SortableFileLarge.findAll({
      where: byParent(parentId)
    })
  );

/**
 * 名称非空白的行才展示。
 *
 * 只用在渲染层：空白名称的行仍是库里同组的成员，`rootIds` / `childrenMap` 保留它们，
 * 否则拖放换算出的邻居之间夹着它，引擎会以 `staleTarget` 拒绝。
 */
const hasVisibleName = (file: SortableFileLarge): boolean => file.name.trim() !== '';

export interface FileLazyNode {
  file: SortableFileLarge;
  level: number;
  isExpanded: boolean;
  hasChildren: boolean;
  isLoading: boolean;
  isMatched?: boolean;
}

export interface DeleteImpact {
  childrenCount: number;
  descendantsCount: number;
}

const NO_DELETE_IMPACT: DeleteImpact = { childrenCount: 0, descendantsCount: 0 };

export function useFileManagerLazyStore(rx: AiaoRx) {
  const uiLocale = useI18nOptional()?.locale ?? 'zh-CN';
  const [nodesMap, setNodesMap] = useState<Map<string, SortableFileLarge>>(new Map());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const [rootIds, setRootIds] = useState<string[]>([]);
  const [childrenMap, setChildrenMap] = useState<Map<string, string[]>>(new Map()); // parentId -> childIds
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [fileToDelete, setFileToDelete] = useState<SortableFileLarge | null>(null);
  // 删除影响数在打开对话框时取自库：折叠文件夹的子节点没加载，按页面里的 childrenMap 数会低报成 0
  const [deleteImpact, setDeleteImpact] = useState<DeleteImpact>(NO_DELETE_IMPACT);
  const [isAddingFile, setIsAddingFile] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>(() =>
    loadStoredSortMode(Object.values(SortMode) as readonly SortMode[], SortMode.Manual)
  );
  const [isFullMode, setIsFullMode] = useState(false);
  const { writeError, clearWriteError, runWrite } = useTreeWriteError();

  // 存储活跃的订阅，用于清理
  const subscriptionsRef = useRef<Map<string, { unsubscribe: () => void }>>(new Map());
  // 卸载后迟到的异步收尾（批量添加）不得再建订阅
  const mountedRef = useRef(true);

  const subscribeToRoot = () => {
    // 2. Subscribe to ROOT
    const rootQuery$ = SortableFileLarge.findAll({
      where: { combinator: 'and', rules: [{ field: 'parentId', operator: '=', value: null }] }
    });
    const subscription = rootQuery$.subscribe({
      next: (roots: SortableFileLarge[]) => {
        setNodesMap(prev => {
          const newMap = new Map(prev);
          // 更新或添加根节点：空白名称的行也保留，展示时才过滤
          roots.forEach(root => newMap.set(root.id, root));
          // 删除不再是根节点的节点
          Array.from(prev.keys()).forEach(id => {
            const node = prev.get(id);
            if (node?.parentId === null && !roots.find(r => r.id === id)) {
              newMap.delete(id);
            }
          });
          return newMap;
        });

        // 顺序即查询顺序（引擎的手动顺序），不再另排；是完整组，拖放换算邻居要用
        setRootIds(roots.map(root => root.id));
      },
      error: (error: unknown) => {
        console.error('[useFileManagerLazyStore] Root subscription error:', error);
      }
    });

    const currentSubscriptions = subscriptionsRef.current;
    if (currentSubscriptions.has('ROOT')) {
      currentSubscriptions.get('ROOT')?.unsubscribe();
    }
    currentSubscriptions.set('ROOT', subscription);
    return subscription;
  };

  // 订阅根节点（响应式更新）
  useEffect(() => {
    const subscription = subscribeToRoot();
    const subscriptions = subscriptionsRef.current;
    return () => {
      subscription.unsubscribe();
      subscriptions.delete('ROOT');
    };
  }, [rx]);

  // 搜索匹配的文件 IDs
  const matchedFileIds = useMemo(() => {
    const matched = new Set<string>();
    if (!searchKeyword) return matched;

    const keyword = searchKeyword.toLowerCase();
    nodesMap.forEach(file => {
      const fullName = formatFileName(file.name, file.extension);
      if (fullName.toLowerCase().includes(keyword)) {
        matched.add(file.id);
      }
    });
    return matched;
  }, [nodesMap, searchKeyword]);

  // 已展开数量和是否全部展开
  const expandedCount = useMemo(() => expandedIds.size, [expandedIds]);
  const isAllExpanded = useMemo(() => {
    if (!isFullMode) return false;
    const folderCount = Array.from(nodesMap.values()).filter(f => f.type === 'folder').length;
    return folderCount > 0 && expandedIds.size === folderCount;
  }, [nodesMap, expandedIds, isFullMode]);

  // Flatten visible nodes
  const treeNodes = useMemo(() => {
    const result: FileLazyNode[] = [];
    const comparator = getSortComparator(sortMode, uiLocale);

    // 手动模式（comparator 为 null）保留查询顺序；其余模式按比较器排
    const orderIds = (ids: readonly string[]): readonly string[] => {
      if (comparator === null) return ids;
      return [...ids].sort((a, b) => {
        const nodeA = nodesMap.get(a);
        const nodeB = nodesMap.get(b);
        if (!nodeA || !nodeB) return 0;
        return comparator(nodeA, nodeB);
      });
    };

    const traverse = (id: string, level: number) => {
      const file = nodesMap.get(id);
      // 空白名称的行留在组里参与拖放换算，只是不展示
      if (!file || !hasVisibleName(file)) return;

      const isExpanded = expandedIds.has(id);
      const isLoading = loadingIds.has(id);
      const isMatched = matchedFileIds.has(id);

      // 使用数据库的 hasChildren 属性（由树特性自动计算）
      const hasChildren = file.hasChildren ?? false;

      result.push({
        file,
        level,
        isExpanded,
        hasChildren,
        isLoading,
        isMatched
      });

      if (isExpanded && file.type === 'folder') {
        orderIds(childrenMap.get(id) || []).forEach(childId => traverse(childId, level + 1));
      }
    };

    orderIds(rootIds).forEach(id => traverse(id, 0));
    return result;
  }, [nodesMap, expandedIds, loadingIds, rootIds, childrenMap, matchedFileIds, sortMode, uiLocale]);

  /** 折叠：清理该节点及子孙的订阅与数据。 */
  const collapseNode = (id: string) => {
    // 折叠：清理订阅和数据
    const currentSubscriptions = subscriptionsRef.current;
    const subscription = currentSubscriptions.get(id);
    if (subscription) {
      subscription.unsubscribe();
      currentSubscriptions.delete(id);
    }

    // 后代的展开 / 加载标记随子树一起清掉：重开时它们是折叠的，不会画成「已展开却没有子项」
    const collapsedIds = new Set([id, ...collectLoadedDescendants(childrenMap, id)]);
    setExpandedIds(prev => withoutIds(prev, collapsedIds));
    setLoadingIds(prev => withoutIds(prev, collapsedIds));

    // 递归清理所有子孙节点的数据
    const cleanupDescendants = (parentId: string) => {
      const childIds = childrenMap.get(parentId) || [];
      childIds.forEach(childId => {
        // 递归清理孙节点
        cleanupDescendants(childId);
        // 清理该子节点的订阅
        const childSub = currentSubscriptions.get(childId);
        if (childSub) {
          childSub.unsubscribe();
          currentSubscriptions.delete(childId);
        }
      });
    };

    cleanupDescendants(id);

    // 清理 childrenMap 数据
    setChildrenMap(prev => {
      const newMap = new Map(prev);
      const removeChildren = (parentId: string) => {
        const childIds = newMap.get(parentId) || [];
        childIds.forEach(childId => {
          removeChildren(childId);
        });
        newMap.delete(parentId);
      };
      removeChildren(id);
      return newMap;
    });

    // 清理 nodesMap 中的子节点数据
    setNodesMap(prev => {
      const newMap = new Map(prev);
      const removeNodes = (parentId: string) => {
        const childIds = childrenMap.get(parentId) || [];
        childIds.forEach(childId => {
          removeNodes(childId);
          newMap.delete(childId);
        });
      };
      removeNodes(id);
      return newMap;
    });
  };

  /** 展开：为该文件夹创建子节点的响应式订阅（库里已有的子节点按手动顺序全部载入，不传 orderBy）。 */
  const expandNode = (id: string) => {
    // 函数式更新 + 订阅防护：addChild 的 save 往返期间闭包已陈旧，父节点也可能已被用户展开
    setExpandedIds(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
    if (subscriptionsRef.current.has(id)) return;

    // 开始加载
    setLoadingIds(prev => new Set(prev).add(id));

    // 创建响应式订阅
    const childQuery$ = SortableFileLarge.findAll({
      where: {
        combinator: 'and',
        rules: [{ field: 'parentId', operator: '=', value: id as UUID }]
      }
    });

    const subscription = childQuery$.subscribe({
      next: (children: SortableFileLarge[]) => {
        setNodesMap(prev => {
          const newMap = new Map(prev);
          children.forEach(child => {
            newMap.set(child.id, child);
          });
          return newMap;
        });

        // 顺序即查询顺序（引擎的手动顺序），不再另排；是完整组（含空白名称的行），展示时才过滤
        const childIds = children.map(c => c.id);

        setChildrenMap(prev => new Map(prev).set(id, childIds));

        // 停止加载状态
        setLoadingIds(prev => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      },
      error: (error: unknown) => {
        console.error(`[useFileManagerLazyStore] Failed to load children for ${id}:`, error);
        setLoadingIds(prev => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    });

    const currentSubscriptions = subscriptionsRef.current;
    currentSubscriptions.set(id, subscription);
  };

  const toggleExpand = async (id: string) => {
    const file = nodesMap.get(id);
    if (!file || file.type !== 'folder') return;

    if (expandedIds.has(id)) collapseNode(id);
    else expandNode(id);
  };

  const startEdit = (id: string) => setEditingId(id);
  const cancelEdit = () => setEditingId(null);

  const addManyFiles = async (count: number) => {
    // 1. Unsubscribe everything
    subscriptionsRef.current.forEach(sub => sub.unsubscribe());
    subscriptionsRef.current.clear();

    // 2. Generate and save files：整批一次 saveMany，不读任何已有节点——排序键由引擎按父节点分组追加到各组末尾
    await runWrite('批量添加', () => rx.entityManager.saveMany(generateBatchFiles(count, SortableFileLarge)));
    // 写入期间页面已卸载：不再重建订阅，否则没人退订
    if (!mountedRef.current) return;

    // 3. Reset state and resubscribe（失败时同样恢复订阅：页面状态即库里已提交的状态）
    setExpandedIds(new Set());
    setChildrenMap(new Map());
    setLoadingIds(new Set());
    setNodesMap(new Map());
    setRootIds([]);

    if (isFullMode) {
      expandAll();
    } else {
      subscribeToRoot();
    }
  };

  const expandAll = () => {
    setIsFullMode(true);

    // 1. Unsubscribe everything
    subscriptionsRef.current.forEach(sub => sub.unsubscribe());
    subscriptionsRef.current.clear();

    // 2. Subscribe to ALL
    const allQuery$ = SortableFileLarge.findAll({
      where: {
        combinator: 'and',
        rules: []
      }
    });

    const subscription = allQuery$.subscribe({
      next: (allFiles: SortableFileLarge[]) => {
        const newNodesMap = new Map<string, SortableFileLarge>();
        const newChildrenMap = new Map<string, string[]>();
        const newRootIds: string[] = [];
        const newExpandedIds = new Set<string>();

        // 各组保留完整成员（含空白名称的行），展示时才过滤
        allFiles.forEach(file => {
          newNodesMap.set(file.id, file);
          if (file.parentId) {
            if (!newChildrenMap.has(file.parentId)) {
              newChildrenMap.set(file.parentId, []);
            }
            newChildrenMap.get(file.parentId)!.push(file.id);
          } else {
            newRootIds.push(file.id);
          }

          // Expand if it is a folder
          if (file.type === 'folder') {
            newExpandedIds.add(file.id);
          }
        });

        // 各组 id 的顺序即查询顺序（引擎的手动顺序），不再另排

        setNodesMap(newNodesMap);
        setChildrenMap(newChildrenMap);
        setRootIds(newRootIds);
        setExpandedIds(newExpandedIds);
        setLoadingIds(new Set());
      },
      error: (error: unknown) => console.error('[useFileManagerLazyStore] ExpandAll error:', error)
    });

    subscriptionsRef.current.set('ALL', subscription);
  };

  const collapseAll = () => {
    setIsFullMode(false);

    // 1. Unsubscribe everything
    subscriptionsRef.current.forEach(sub => sub.unsubscribe());
    subscriptionsRef.current.clear();

    // 2. Reset State
    setExpandedIds(new Set());
    setChildrenMap(new Map());
    setLoadingIds(new Set());
    setNodesMap(new Map());
    setRootIds([]);

    // 3. Subscribe to ROOT
    subscribeToRoot();
  };

  const selectFolder = (folderId: string) => {
    setSelectedFolderId(folderId);
  };

  const cancelSelectFolder = () => {
    setSelectedFolderId(null);
  };

  const getSelectedFolderName = () => {
    if (!selectedFolderId) return '';
    const folder = nodesMap.get(selectedFolderId);
    return folder?.name || '';
  };

  const toggleAddingMode = () => {
    setIsAddingFile(prev => !prev);
  };

  const changeSortMode = (mode: SortMode) => {
    setSortMode(mode);
    persistSortMode(mode);
  };

  /**
   * 打开删除对话框：直接子节点与子树都从库里取（折叠文件夹的子节点没加载），据此给出级联警告；
   * 与菜单端同口径。读库失败进页内提示，不弹对话框。
   */
  const showDeleteDialog = async (file: SortableFileLarge): Promise<void> => {
    await runWrite('删除', async () => {
      const [children, subtree] = await Promise.all([
        fetchFileChildren(file.id),
        firstValueFrom(SortableFileLarge.findDescendants({ entityId: file.id }))
      ]);
      // findDescendants 含节点自身
      const descendantsCount = subtree.filter(item => item.id !== file.id).length;
      setDeleteImpact({ childrenCount: children.length, descendantsCount });
      setFileToDelete(file);
    });
  };

  const closeDeleteDialog = () => {
    setDeleteImpact(NO_DELETE_IMPACT);
    setFileToDelete(null);
  };

  const cancelDelete = () => {
    closeDeleteDialog();
  };

  const executeCascadeDelete = async () => {
    const selected = fileToDelete;
    if (!selected) return;

    await runWrite('级联删除', async () => {
      // 子树在确认时重新取自库（含自身），一次 removeMany 提交（子孙先于父）
      const subtree = await firstValueFrom(SortableFileLarge.findDescendants({ entityId: selected.id }));
      const filesToRemove = collectSubtreePostOrder(selected, [selected, ...subtree]);
      await rx.entityManager.removeMany(filesToRemove);
    });
    // 成败都关闭对话框：失败时页内提示不被模态框挡住（三端同一行为）
    closeDeleteDialog();
  };

  const clearSearch = () => {
    setSearchKeyword('');
  };

  // 新建返回是否已落库：写入失败时为 false，页面据此决定是否清空输入
  const addRoot = async (name: string, type: 'file' | 'folder', extension?: string | null): Promise<boolean> => {
    // 只赋业务字段：文件与文件夹同属根节点组，排序键由引擎追加到组末尾
    const result = await runWrite('新建', async () => {
      const file = new SortableFileLarge({
        name,
        type,
        extension:
          type === 'file' ?
            normalizeFileExtension(extension ?? (name.includes('.') ? name.split('.').pop() : null))
          : undefined,
        size: type === 'file' ? Math.floor(Math.random() * 10000) : undefined
      });
      await rx.entityManager.save(file);

      // Update local state
      setNodesMap(prev => new Map(prev).set(file.id, file));
      setRootIds(prev => [...prev, file.id]);
    });
    return result.ok;
  };

  const addChild = async (
    parent: SortableFileLarge,
    name: string,
    type: 'file' | 'folder',
    extension?: string | null
  ): Promise<boolean> => {
    const result = await runWrite('新建', async () => {
      const file = new SortableFileLarge({
        name,
        type,
        extension:
          type === 'file' ?
            normalizeFileExtension(extension ?? (name.includes('.') ? name.split('.').pop() : null))
          : undefined,
        size: type === 'file' ? Math.floor(Math.random() * 10000) : undefined
      });
      file.parentId = parent.id;
      await rx.entityManager.save(file);

      setNodesMap(prev => new Map(prev).set(file.id, file));
      if (!expandedIds.has(parent.id)) {
        // 折叠（子节点未加载）的文件夹：走展开订阅把库里的子节点连同新节点一起载入，
        // 而不是只往 childrenMap 里塞新节点——那样展开后只看得见这一个。
        expandNode(parent.id);
        return;
      }
      setChildrenMap(prev => {
        const next = new Map(prev);
        const current = next.get(parent.id) || [];
        next.set(parent.id, [...current, file.id]);
        return next;
      });
    });
    return result.ok;
  };

  // 组件卸载时清理所有订阅；StrictMode 重挂时重新置位
  useEffect(() => {
    mountedRef.current = true;
    const currentSubscriptions = subscriptionsRef.current;
    return () => {
      mountedRef.current = false;
      currentSubscriptions.forEach(subscription => {
        subscription.unsubscribe();
      });
      currentSubscriptions.clear();
    };
  }, []);

  /**
   * 清空整表。分批取、分批删 —— 内存里同时只有一批，
   * 而不是像此前那样先让页面订阅出一份完整数组再整个丢进 `removeMany`。
   *
   * 每批都断言游标真的推进了：删不动却继续循环会变成死循环，宁可把失败抛给调用方。
   */
  const deleteAllFiles = async () => {
    await runWrite('删除全部', async () => {
      let lastBatchHeadId: string | null = null;
      for (;;) {
        const batch = await firstValueFrom(
          SortableFileLarge.find({ where: { combinator: 'and', rules: [] }, limit: DELETE_BATCH_SIZE })
        );
        if (batch.length === 0) return;
        if (batch[0].id === lastBatchHeadId) {
          throw new Error('批量删除没有推进：仍有文件未被删除');
        }
        lastBatchHeadId = batch[0].id;
        await rx.entityManager.removeMany(batch);
      }
    });
  };

  /**
   * 某个父节点下已整组加载的子节点 id（`null` 取根组），顺序即手动顺序，与当前排序模式无关。
   * 拖放的前后放置从这里换算邻居（`useDragDrop` 的 `getGroupIds`）；可见的目标其所在组必然已加载。
   */
  const getGroupIds = useCallback(
    (parentId: AiaoRxEntityId | null): readonly AiaoRxEntityId[] => {
      if (parentId === null) return rootIds;
      const childIds = childrenMap.get(parentId as string);
      if (!childIds) throw new Error(`父节点 ${String(parentId)} 的子节点尚未加载`);
      return childIds;
    },
    [rootIds, childrenMap]
  );

  /** 读取已加载的节点。页面拿所在文件夹名之类的用途，不该为此持有一份全表。 */
  const getNode = (id: string): SortableFileLarge | undefined => nodesMap.get(id);

  return {
    treeNodes,
    expandedIds,
    loadingIds,
    editingId,
    searchKeyword,
    selectedFolderId,
    fileToDelete,
    deleteImpact,
    isAddingFile,
    sortMode,
    matchedFileIds,
    expandedCount,
    isAllExpanded,
    writeError,
    clearWriteError,
    runWrite,
    addManyFiles,
    setSearchKeyword,
    toggleExpand,
    expandAll,
    collapseAll,
    startEdit,
    cancelEdit,
    addRoot,
    addChild,
    selectFolder,
    cancelSelectFolder,
    getSelectedFolderName,
    toggleAddingMode,
    changeSortMode,
    showDeleteDialog,
    cancelDelete,
    executeCascadeDelete,
    clearSearch,
    deleteAllFiles,
    getGroupIds,
    getNode
  };
}
