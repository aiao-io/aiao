import { useI18n } from '@aiao/rx-i18n-react';
import { useAiaoRx } from '@aiao/rx-react';
import { SortableMenuLarge } from '@aiao/rx-test/entities';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  GripVertical,
  History,
  Pen,
  Plus,
  Redo2,
  Search,
  Trash2,
  TriangleAlert,
  Undo2,
  X
} from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useObservable } from 'react-use';
import { HistorySidebar } from '../../components/HistorySidebar';
import { OperationErrorAlert } from '../../components/OperationErrorAlert';
import { PathConflictWarning } from '../../components/PathConflictWarning';
import { useDragDrop } from '../../hooks/useDragDrop';
import { useMenuRenamePathGuard } from '../../hooks/useRenamePathGuard';
import { useShowHistory } from '../../hooks/useShowHistory';
import { fetchMenuChildren, menuLargeTreeSource, useTreeMenuLazyStore } from '../../hooks/useTreeMenuLazyStore';
import { mergeById } from '../../utils/tree-scope';

export function TreeMenuLazyPage() {
  const rx = useAiaoRx();
  const menuRepository = useMemo(() => rx.entityManager.getRepository(SortableMenuLarge), [rx]);
  const { t } = useI18n();
  const [showHistory, setShowHistory] = useShowHistory();
  const [newTitle, setNewTitle] = useState('');
  const [loadingActions, setLoadingActions] = useState<Set<string>>(new Set());
  const [editingTitles, setEditingTitles] = useState<Map<string, string>>(new Map());
  const parentRef = useRef<HTMLDivElement>(null);

  const history = useMemo(() => rx.versionManager.history(SortableMenuLarge), [rx]);
  const histories = useObservable(history.histories$, []);
  const undoCount = useObservable(history.undoCount$, 0);
  const redoCount = useObservable(history.redoCount$, 0);

  const store = useTreeMenuLazyStore(rx, menuLargeTreeSource);
  const {
    pathConflict: renamePathConflict,
    rename: renameWithPathGuard,
    clearPathConflict: clearRenamePathConflict
  } = useMenuRenamePathGuard<SortableMenuLarge>();

  // P0-1：懒加载页面**不能**再订阅整表。拖放要的祖先链必然已在可见集合里
  // （看得见就说明逐级展开过）；前后放置的邻居取自 store 里该组已整组加载的 id 序列（getGroupIds），
  // 拖进折叠节点则只写「追加到该组末尾」，不需要读它的子节点。
  const visibleMenus = useMemo(() => store.treeNodes.map(node => node.menu), [store.treeNodes]);

  // Drag and drop
  const dragDrop = useDragDrop<SortableMenuLarge>(visibleMenus, {
    repository: menuRepository,
    runWrite: store.runWrite,
    getGroupIds: store.getGroupIds
  });

  // 虚拟滚动配置
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual returns non-memoizable callbacks by design
  const rowVirtualizer = useVirtualizer({
    count: store.treeNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36, // 每行高度
    overscan: 5
  });

  // 批量添加菜单（带随机层级）
  const handleAddMany = useCallback(
    async (count: number, actionKey: string) => {
      setLoadingActions(prev => new Set(prev).add(actionKey));
      try {
        await store.addManyMenus(count);
      } finally {
        setLoadingActions(prev => {
          const next = new Set(prev);
          next.delete(actionKey);
          return next;
        });
      }
    },
    [store]
  );

  // 删除所有菜单
  const handleDeleteAll = useCallback(async () => {
    const actionKey = 'delete-all';
    setLoadingActions(prev => new Set(prev).add(actionKey));
    try {
      await store.deleteAllMenus();
    } finally {
      setLoadingActions(prev => {
        const next = new Set(prev);
        next.delete(actionKey);
        return next;
      });
    }
  }, [store]);

  // 保存编辑
  const handleSave = useCallback(
    async (menu: SortableMenuLarge) => {
      const nextTitle = editingTitles.get(menu.id);
      if (typeof nextTitle === 'string' && nextTitle !== menu.title) {
        const renamed = await store.runWrite('重命名', async () => {
          // 冲突检测只看同级（可能未加载 → 按需查），路径展示要祖先链（必在可见集合里）。
          const scope = mergeById(visibleMenus, await fetchMenuChildren(menu.parentId ?? null));
          return renameWithPathGuard(menu, nextTitle, scope, async (current, value) => {
            await menuRepository.update(current, { title: value });
          });
        });
        if (!renamed.ok || !renamed.value) return;
      }
      setEditingTitles(prev => {
        const next = new Map(prev);
        next.delete(menu.id);
        return next;
      });
      store.cancelEdit();
    },
    [editingTitles, menuRepository, store, renameWithPathGuard, visibleMenus]
  );

  const handleStartEdit = useCallback(
    (menu: SortableMenuLarge) => {
      setEditingTitles(prev => new Map(prev).set(menu.id, menu.title));
      store.startEdit(menu.id);
    },
    [store]
  );

  const handleCancelEdit = useCallback(
    (menuId: string) => {
      setEditingTitles(prev => {
        const next = new Map(prev);
        next.delete(menuId);
        return next;
      });
      store.cancelEdit();
    },
    [store]
  );

  return (
    <div className='absolute inset-0 flex overflow-hidden'>
      {/* 历史侧边栏 */}
      <HistorySidebar
        show={showHistory}
        histories={histories}
        scopeType={history.type}
        borderSide='right'
        onClose={() => setShowHistory(false)}
      />

      <main ref={parentRef} className='flex h-full min-w-0 flex-1 flex-col overflow-auto'>
        {/* Header */}
        <div className='border-base-300 bg-base-100 flex-none border-b p-4'>
          <div className='mx-auto flex max-w-4xl flex-col gap-3'>
            {/* Title Bar */}
            <div className='flex items-center justify-between'>
              <div className='flex items-center gap-3'>
                <h1 className='text-2xl font-bold'>{t('page.tree.lazy')}</h1>
                <div className='badge badge-primary' data-testid='menu-count'>
                  {t('page.tree.itemCount', { count: store.treeNodes.length })}
                </div>

                {/* 批量添加 */}
                <details className='dropdown dropdown-end'>
                  <summary
                    className='btn btn-circle btn-sm'
                    aria-label={t('common.batchAdd')}
                    data-testid='menu-batch-add'
                  >
                    <Plus size={16} />
                  </summary>
                  <ul className='dropdown-content menu rounded-box bg-base-100 z-10 w-52 p-2 shadow'>
                    {[{ count: 100 }, { count: 1000 }, { count: 5000 }, { count: 10000 }].map(({ count }) => {
                      const actionKey = `add-${count}`;
                      const isLoading = loadingActions.has(actionKey);
                      return (
                        <li key={actionKey}>
                          <button
                            data-testid={`menu-batch-option-${count}`}
                            disabled={isLoading}
                            onClick={e => {
                              handleAddMany(count, actionKey);
                              e.currentTarget.closest('details')?.removeAttribute('open');
                            }}
                          >
                            {isLoading && <span className='loading loading-spinner loading-xs'></span>}
                            {t('page.tree.batchAddCount', { count })}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </div>

              <div className='flex items-center gap-2'>
                {/* Undo/Redo */}
                <div className='join'>
                  <button
                    className='btn btn-sm join-item'
                    disabled={undoCount === 0}
                    onClick={() => history.undo()}
                    aria-label={t('common.undo')}
                    data-testid='menu-undo'
                  >
                    <Undo2 size={16} />
                    {undoCount > 0 && (
                      <span className='badge badge-xs' data-testid='menu-undo-count'>
                        {undoCount}
                      </span>
                    )}
                  </button>
                  <button
                    className='btn btn-sm join-item'
                    disabled={redoCount === 0}
                    onClick={() => history.redo()}
                    aria-label={t('common.redo')}
                    data-testid='menu-redo'
                  >
                    <Redo2 size={16} />
                    {redoCount > 0 && (
                      <span className='badge badge-xs' data-testid='menu-redo-count'>
                        {redoCount}
                      </span>
                    )}
                  </button>
                </div>

                {/* History Toggle */}
                <button
                  className={`btn btn-sm ${showHistory ? 'btn-primary' : ''}`}
                  onClick={() => setShowHistory(!showHistory)}
                  aria-label={t('history.open')}
                  data-testid='menu-history'
                >
                  <History size={16} />
                </button>
              </div>
            </div>

            {/* 统计信息 & 操作栏 */}
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex items-center gap-2'>
                <div className='bg-base-100 border-base-200 flex items-center gap-2 rounded-lg border px-3 py-1 shadow-sm'>
                  <span className='text-xs opacity-70'>{t('page.tree.expanded')}</span>
                  <span className='font-mono text-lg font-bold' data-testid='menu-expanded-count'>
                    {store.expandedCount}
                  </span>
                </div>
                <button
                  className='btn btn-sm btn-ghost btn-square'
                  title={store.isAllExpanded ? t('common.collapseAll') : t('common.expandAll')}
                  onClick={() => (store.isAllExpanded ? store.collapseAll() : store.expandAll())}
                  data-testid='menu-toggle-all'
                >
                  {store.isAllExpanded ?
                    <ChevronsUp size={20} />
                  : <ChevronsDown size={20} />}
                </button>
              </div>

              <button
                className='btn btn-sm btn-error btn-outline'
                data-testid='menu-delete-all'
                disabled={loadingActions.has('delete-all')}
                onClick={handleDeleteAll}
              >
                {loadingActions.has('delete-all') ?
                  <span className='loading loading-spinner loading-xs'></span>
                : <Trash2 size={16} />}
                {t('common.deleteAll')}
              </button>
            </div>

            {/* 添加菜单 (根/子) */}
            <form
              className='flex flex-wrap gap-2'
              onSubmit={async e => {
                e.preventDefault();
                if (!newTitle.trim()) return;

                // 只在新建成功后清空：冲突或写入失败时保留用户输入
                if (store.selectedParentId) {
                  const parent = store.getNode(store.selectedParentId);
                  if (parent && (await store.addChild(parent, newTitle))) setNewTitle('');
                } else if (await store.addRoot(newTitle)) {
                  setNewTitle('');
                }
              }}
            >
              <div className='join flex-1'>
                {store.selectedParentId && (
                  <div className='join-item bg-base-200 border-base-300 flex items-center border border-r-0 px-3 text-sm'>
                    <span className='mr-1 opacity-70'>{t('page.tree.parent')}</span>
                    <span className='max-w-[8rem] truncate font-medium'>
                      {store.getNode(store.selectedParentId)?.title}
                    </span>
                    <button
                      className='btn btn-ghost btn-xs btn-circle ml-1 h-5 min-h-0 w-5'
                      onClick={() => {
                        store.setSelectedParentId(null);
                        setNewTitle('');
                      }}
                      title={t('page.tree.cancelSelectParent')}
                      type='button'
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
                <input
                  id='menu-title-input'
                  className='input input-bordered input-sm join-item min-w-0 flex-1'
                  data-testid='menu-title-input'
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  placeholder={
                    store.selectedParentId ? t('page.tree.childTitlePlaceholder') : t('page.tree.rootTitlePlaceholder')
                  }
                  type='text'
                />
              </div>
              <button
                className='btn btn-primary btn-sm'
                data-testid={store.selectedParentId ? 'menu-submit-child' : 'menu-add-root'}
                disabled={!newTitle.trim()}
                type='submit'
              >
                <Plus size={16} />
                {store.selectedParentId ? t('page.tree.addChild') : t('page.tree.addRoot')}
              </button>
            </form>

            {/* Search Bar */}
            <div className='flex flex-wrap gap-2'>
              <div className='relative flex-1'>
                <Search className='text-base-content/40 absolute top-1/2 left-3 -translate-y-1/2' size={16} />
                <input
                  className='input input-bordered input-sm w-full pl-10'
                  data-testid='menu-search-input'
                  value={store.searchKeyword}
                  onChange={e => store.setSearchKeyword(e.target.value)}
                  placeholder={t('page.tree.searchLazyPlaceholder')}
                  type='text'
                />
              </div>
              {store.searchKeyword && (
                <button
                  className='btn btn-ghost btn-sm'
                  data-testid='menu-clear-search'
                  onClick={() => store.setSearchKeyword('')}
                  type='button'
                >
                  <X size={16} />
                  {t('common.clear')}
                </button>
              )}
            </div>
          </div>
        </div>

        <PathConflictWarning
          conflictPath={renamePathConflict?.conflictPath ?? null}
          noun='菜单'
          onClose={clearRenamePathConflict}
        />

        <div className='mx-auto max-w-4xl px-4'>
          <OperationErrorAlert message={store.writeError} onClose={store.clearWriteError} />
        </div>

        {/* Tree List (Virtual) */}
        <div className='flex-1 p-4'>
          <div
            className='relative mx-auto max-w-4xl'
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`
            }}
          >
            {store.treeNodes.length === 0 ?
              <div className='hero absolute min-h-40 w-full'>
                <div className='hero-content text-center'>
                  <h1 className='text-sm font-bold'>{t('page.tree.emptyMenu')}</h1>
                </div>
              </div>
            : rowVirtualizer.getVirtualItems().map(virtualRow => {
                const { menu, level, isExpanded, hasChildren, isLoading } = store.treeNodes[virtualRow.index];
                const isEditing = store.editingId === menu.id;
                const isDragging = dragDrop.dragDropState.draggedItemId === menu.id;
                const isTarget = dragDrop.dragDropState.targetItemId === menu.id;
                const isHighlighted = dragDrop.highlightedMenuIds.has(menu.id);

                const classNames = [
                  'group absolute top-0 left-0 w-full flex items-center gap-2 rounded px-2 py-1 transition-colors',
                  !isDragging && 'hover:bg-base-200',
                  isDragging && 'opacity-50 cursor-move',
                  isTarget && !dragDrop.dragDropState.isValidTarget && 'ring-2 ring-error',
                  isTarget &&
                    dragDrop.dragDropState.isValidTarget &&
                    dragDrop.dragDropState.dropMode === 'before' &&
                    'border-t-2 border-t-primary',
                  isTarget &&
                    dragDrop.dragDropState.isValidTarget &&
                    dragDrop.dragDropState.dropMode === 'after' &&
                    'border-b-2 border-b-primary',
                  isTarget &&
                    dragDrop.dragDropState.isValidTarget &&
                    dragDrop.dragDropState.dropMode === 'into' &&
                    'bg-primary/10 ring-2 ring-primary',
                  isHighlighted && 'bg-warning/20'
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <div
                    key={menu.id}
                    className={classNames}
                    data-level={level}
                    data-dragging={isDragging ? 'true' : 'false'}
                    data-drop-mode={isTarget ? dragDrop.dragDropState.dropMode : ''}
                    data-drop-target={isTarget ? 'true' : 'false'}
                    data-drop-valid={isTarget ? String(dragDrop.dragDropState.isValidTarget) : ''}
                    data-menu-id={menu.id}
                    data-parent-id={menu.parentId ?? ''}
                    data-testid='menu-row'
                    style={{
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                      paddingLeft: `${level * 20 + 8}px`
                    }}

                    onPointerDown={e => {
                      // 桌面鼠标：行本体起拖（阈值防点击闪烁）；触屏走手柄，避免与滚动冲突
                      if (e.pointerType !== 'mouse') return;
                      if ((e.target as HTMLElement).closest('button, a, input, select')) return;
                      (e.currentTarget as HTMLElement).dataset.pendingDrag = JSON.stringify({
                        x: e.clientX,
                        y: e.clientY,
                        id: menu.id
                      });
                    }}
                    onPointerMove={e => {
                      const rowEl = e.currentTarget as HTMLElement;
                      const pending = rowEl.dataset.pendingDrag;
                      if (pending) {
                        const { x, y, id } = JSON.parse(pending) as { x: number; y: number; id: string };
                        if (Math.hypot(e.clientX - x, e.clientY - y) > 4) {
                          delete rowEl.dataset.pendingDrag;
                          dragDrop.onDragStart(id);
                          rowEl.setPointerCapture(e.pointerId);
                        } else {
                          return;
                        }
                      }
                      if (dragDrop.dragDropState.draggedItemId === null) return;
                      const hit = document
                        .elementFromPoint(e.clientX, e.clientY)
                        ?.closest('[data-menu-id]') as HTMLElement | null;
                      if (!hit) {
                        dragDrop.onDragLeave();
                        return;
                      }
                      const target = visibleMenus.find(m => m.id === hit.getAttribute('data-menu-id'));
                      if (!target) return;
                      dragDrop.onDragOver(target, e.clientY, hit.getBoundingClientRect());
                    }}
                    onPointerUp={e => {
                      const rowEl = e.currentTarget as HTMLElement;
                      if (rowEl.dataset.pendingDrag) {
                        delete rowEl.dataset.pendingDrag;
                        return;
                      }
                      if (dragDrop.dragDropState.draggedItemId === null) return;
                      const hit = document
                        .elementFromPoint(e.clientX, e.clientY)
                        ?.closest('[data-menu-id]') as HTMLElement | null;
                      const target =
                        hit ? visibleMenus.find(m => m.id === hit.getAttribute('data-menu-id')) : undefined;
                      if (!target || !hit) {
                        dragDrop.onDragEnd();
                        return;
                      }
                      void dragDrop.onDrop(
                        target,
                        menuId => {
                          // 仅当目标节点未加载子节点时才展开
                          if (!store.hasLoadedChildren(menuId)) {
                            void store.toggleExpand(menuId);
                          }
                        },
                        { mouseY: e.clientY, rect: hit.getBoundingClientRect() }
                      );
                    }}
                    onPointerCancel={e => {
                      delete (e.currentTarget as HTMLElement).dataset.pendingDrag;
                      if (dragDrop.dragDropState.draggedItemId !== null) dragDrop.onDragEnd();
                    }}
                  >
                    {/* Drag Handle */}
                    <button
                      className='btn btn-ghost btn-xs cursor-grab touch-none p-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100'
                      data-testid='menu-drag-handle'
                      title={t('common.dragSort')}
                      onMouseDown={e => e.stopPropagation()}
                      onClick={e => e.stopPropagation()}
                      onPointerDown={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                        dragDrop.onDragStart(menu.id);
                      }}
                      onPointerMove={e => {
                        if (dragDrop.dragDropState.draggedItemId === null) return;
                        const row = document
                          .elementFromPoint(e.clientX, e.clientY)
                          ?.closest('[data-menu-id]') as HTMLElement | null;
                        if (!row) {
                          dragDrop.onDragLeave();
                          return;
                        }
                        const target = visibleMenus.find(m => m.id === row.getAttribute('data-menu-id'));
                        if (!target) return;
                        dragDrop.onDragOver(target, e.clientY, row.getBoundingClientRect());
                      }}
                      onPointerUp={e => {
                        if (dragDrop.dragDropState.draggedItemId === null) return;
                        const row = document
                          .elementFromPoint(e.clientX, e.clientY)
                          ?.closest('[data-menu-id]') as HTMLElement | null;
                        const target =
                          row ? visibleMenus.find(m => m.id === row.getAttribute('data-menu-id')) : undefined;
                        if (!target || !row) {
                          dragDrop.onDragEnd();
                          return;
                        }
                        void dragDrop.onDrop(
                          target,
                          menuId => {
                            // 仅当目标节点未加载子节点时才展开
                            if (!store.hasLoadedChildren(menuId)) {
                              void store.toggleExpand(menuId);
                            }
                          },
                          { mouseY: e.clientY, rect: row.getBoundingClientRect() }
                        );
                      }}
                      onPointerCancel={() => {
                        if (dragDrop.dragDropState.draggedItemId !== null) dragDrop.onDragEnd();
                      }}
                    >
                      <GripVertical size={14} />
                    </button>

                    {/* Expand/Collapse */}
                    <button
                      className='btn btn-ghost btn-xs p-0'
                      data-testid='menu-node-toggle'
                      onClick={() => store.toggleExpand(menu.id)}
                      disabled={!hasChildren || isLoading}
                    >
                      {isLoading ?
                        <span className='loading loading-spinner loading-xs'></span>
                      : hasChildren ?
                        isExpanded ?
                          <ChevronDown size={16} />
                        : <ChevronRight size={16} />
                      : <span className='w-4' />}
                    </button>

                    {/* Title (editable) */}
                    {isEditing ?
                      <input
                        className='input input-sm flex-1'
                        data-testid='menu-edit-input'
                        value={editingTitles.get(menu.id) ?? menu.title}
                        onChange={e => {
                          const nextTitle = e.target.value;
                          setEditingTitles(prev => new Map(prev).set(menu.id, nextTitle));
                        }}
                        onBlur={() => handleSave(menu)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') handleSave(menu);
                          if (e.key === 'Escape') {
                            handleCancelEdit(menu.id);
                          }
                        }}
                        autoFocus
                      />
                    : <span
                        className={`flex-1 cursor-pointer truncate text-sm ${
                          store.searchKeyword && menu.title.toLowerCase().includes(store.searchKeyword.toLowerCase()) ?
                            'bg-yellow-200 font-semibold'
                          : ''
                        }`}
                        onDoubleClick={() => handleStartEdit(menu)}
                      >
                        {menu.title}
                      </span>
                    }

                    {/* Actions */}
                    <div className='actions flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100'>
                      <button
                        className='btn btn-ghost btn-xs'
                        onClick={() => {
                          store.setSelectedParentId(menu.id);
                          document.getElementById('menu-title-input')?.focus();
                        }}
                        aria-label={t('common.addChild')}
                        data-testid='menu-add-child'
                      >
                        <Plus size={14} />
                      </button>
                      <button
                        className='btn btn-ghost btn-xs text-primary'
                        onClick={() => handleStartEdit(menu)}
                        aria-label={t('common.edit')}
                        data-testid='menu-edit'
                      >
                        <Pen size={14} />
                      </button>
                      <button
                        className='btn btn-ghost btn-xs text-error'
                        onClick={() => void store.deleteMenu(menu)}
                        aria-label={t('common.delete')}
                        data-testid='menu-delete'
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })
            }
          </div>
        </div>
      </main>

      {/* 删除确认对话框 */}
      {store.menuToDelete && (
        <dialog className='modal modal-open'>
          <div className='modal-box'>
            <h3 className='text-lg font-bold'>{t('page.tree.confirmDelete')}</h3>

            <div className='py-4'>
              <p className='mb-3'>
                {t('page.tree.deleteConfirmPrefix')}
                <span className='text-primary font-semibold'> "{store.menuToDelete.title}" </span>
                {t('page.tree.deleteConfirmSuffix')}
              </p>

              {store.deleteImpact && store.deleteImpact.childrenCount > 0 && (
                <div className='alert alert-warning'>
                  <TriangleAlert size={20} />
                  <div className='flex flex-col gap-1 text-sm'>
                    <p className='font-medium'>{t('page.tree.cascadeDelete')}</p>
                    <ul className='ml-4 list-disc'>
                      <li>{t('page.tree.directChildrenCount', { count: store.deleteImpact.childrenCount })}</li>
                      {store.deleteImpact.descendantsCount > store.deleteImpact.childrenCount && (
                        <li>{t('page.tree.descendantsCount', { count: store.deleteImpact.descendantsCount })}</li>
                      )}
                    </ul>
                  </div>
                </div>
              )}
            </div>

            <div className='modal-action flex-col gap-2 sm:flex-row'>
              <button className='btn btn-ghost' onClick={store.cancelDelete} type='button'>
                {t('common.cancel')}
              </button>

              {store.deleteImpact && store.deleteImpact.childrenCount > 0 ?
                <>
                  <button className='btn btn-warning' onClick={store.executePromoteChildrenDelete} type='button'>
                    <Trash2 size={16} />
                    {t('page.tree.promoteDelete')}
                  </button>
                  <button className='btn btn-error' onClick={store.executeCascadeDelete} type='button'>
                    <Trash2 size={16} />
                    {t('page.tree.cascadeDeleteAll')}
                  </button>
                </>
              : <button className='btn btn-error' onClick={store.executeCascadeDelete} type='button'>
                  <Trash2 size={16} />
                  {t('page.tree.confirmDelete')}
                </button>
              }
            </div>
          </div>
          <form className='modal-backdrop' onClick={store.cancelDelete} method='dialog'>
            <button aria-label={t('common.close')} type='button'>
              {t('common.close')}
            </button>
          </form>
        </dialog>
      )}
    </div>
  );
}

export default TreeMenuLazyPage;
