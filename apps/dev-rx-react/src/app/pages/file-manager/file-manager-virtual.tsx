import { useI18n } from '@aiao/rx-i18n-react';
import { useAiaoRx, useFindAll } from '@aiao/rx-react';
import { SortableFileNode } from '@aiao/rx-test/entities';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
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
import { useFileManagerStore } from '../../hooks/useFileManagerStore';
import { useFileRenamePathGuard } from '../../hooks/useRenamePathGuard';
import { useShowHistory } from '../../hooks/useShowHistory';
import { getFileIcon } from '../../utils/file-icons';
import { SortMode } from '../../utils/file-sorters';
import { generateBatchFiles } from '../../utils/file-utils';
import { formatFileName } from './utils/file-name';

// P2-7：提到模块级 —— 内联箭头函数每次 render 都是新身份，
// 会把 useDragDrop 内部所有 useCallback 的 deps 一起打脏。它不闭包任何东西，模块级最省。
const isFolderNode = (node: SortableFileNode): boolean => node.type === 'folder';

export function FileManagerVirtualPage() {
  const rx = useAiaoRx();
  const fileRepository = useMemo(() => rx.entityManager.getRepository(SortableFileNode), [rx]);
  const { t } = useI18n();
  const [showHistory, setShowHistory] = useShowHistory();
  const [newName, setNewName] = useState('');
  const [newExtension, setNewExtension] = useState('.txt');
  const [loadingActions, setLoadingActions] = useState<Set<string>>(new Set());
  const [isDeleting] = useState(false);
  const [editingNames, setEditingNames] = useState<Map<string, string>>(new Map());
  const parentRef = useRef<HTMLDivElement>(null);

  // 获取所有文件数据
  const { value: files } = useFindAll(SortableFileNode, {
    where: { combinator: 'and', rules: [] }
  });

  const history = useMemo(() => rx.versionManager.history(SortableFileNode), [rx]);
  const histories = useObservable(history.histories$, []);
  const undoCount = useObservable(history.undoCount$, 0);
  const redoCount = useObservable(history.redoCount$, 0);

  const store = useFileManagerStore(files);
  const { runWrite } = store;
  const {
    pathConflict: renamePathConflict,
    rename: renameWithPathGuard,
    clearPathConflict: clearRenamePathConflict
  } = useFileRenamePathGuard<SortableFileNode>();

  // Drag and drop
  const dragDrop = useDragDrop<SortableFileNode>(files, {
    repository: fileRepository,
    runWrite,
    isFolder: isFolderNode,
    manual: store.sortMode === SortMode.Manual
  });

  // 虚拟滚动配置
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual returns non-memoizable callbacks by design
  const rowVirtualizer = useVirtualizer({
    count: store.treeNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36, // 每行高度
    overscan: 5
  });

  // 批量添加文件
  const handleAddMany = useCallback(
    async (count: number, actionKey: string) => {
      setLoadingActions(prev => new Set(prev).add(actionKey));
      try {
        // 整批一次 saveMany，生成器不写 sortOrder：排序键由引擎追加到各父节点组末尾
        await runWrite('批量添加', () => rx.entityManager.saveMany(generateBatchFiles(count, SortableFileNode)));
      } finally {
        setLoadingActions(prev => {
          const next = new Set(prev);
          next.delete(actionKey);
          return next;
        });
      }
    },
    [rx, runWrite]
  );

  // 删除所有文件
  const handleDeleteAll = useCallback(async () => {
    await runWrite('删除全部', () => rx.entityManager.removeMany(files));
  }, [rx, files, runWrite]);

  // 保存编辑
  const handleSave = useCallback(
    async (file: SortableFileNode) => {
      const nextName = editingNames.get(file.id);
      if (typeof nextName === 'string' && nextName !== file.name) {
        const renamed = await runWrite('重命名', () =>
          renameWithPathGuard(file, nextName, files, async (current, value) => {
            await fileRepository.update(current, { name: value });
          })
        );
        if (!renamed.ok || !renamed.value) return;
      }
      setEditingNames(prev => {
        const next = new Map(prev);
        next.delete(file.id);
        return next;
      });
      store.cancelEdit();
    },
    [editingNames, fileRepository, store, runWrite, renameWithPathGuard, files]
  );

  const handleStartEdit = useCallback(
    (file: SortableFileNode) => {
      setEditingNames(prev => new Map(prev).set(file.id, file.name));
      store.startEdit(file.id);
    },
    [store]
  );

  const handleCancelEdit = useCallback(
    (fileId: string) => {
      setEditingNames(prev => {
        const next = new Map(prev);
        next.delete(fileId);
        return next;
      });
      store.cancelEdit();
    },
    [store]
  );

  return (
    <div className='flex h-full w-full'>
      {/* 历史侧边栏 */}
      <HistorySidebar
        show={showHistory}
        histories={histories}
        scopeType={history.type}
        borderSide='right'
        onClose={() => setShowHistory(false)}
      />

      <main className='flex h-full min-w-0 flex-1 flex-col overflow-hidden'>
        {/* Header */}
        <div className='border-base-300 bg-base-100 flex-none border-b p-4'>
          <div className='mx-auto flex max-w-4xl flex-col gap-3'>
            {/* Title Bar */}
            <div className='flex items-center justify-between'>
              <div className='flex items-center gap-3'>
                <h1 className='text-2xl font-bold'>{t('page.file.virtual')}</h1>
                {store.searchKeyword ?
                  <div className='badge badge-warning badge-sm' data-testid='file-count'>
                    {t('page.file.searchCount', { count: store.matchedFileIds.size })}
                  </div>
                : <div className='badge badge-primary' data-testid='file-count'>
                    {t('page.tree.itemCount', { count: files.length })}
                  </div>
                }

                {/* 批量添加 */}
                <details className='dropdown dropdown-end'>
                  <summary
                    className='btn btn-circle btn-sm'
                    aria-label={t('common.batchAdd')}
                    data-testid='file-batch-add'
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
                            data-testid={`file-batch-option-${count}`}
                            disabled={isLoading}
                            onClick={e => {
                              handleAddMany(count, actionKey);
                              e.currentTarget.closest('details')?.removeAttribute('open');
                            }}
                          >
                            {isLoading && <span className='loading loading-spinner loading-xs'></span>}
                            {t('page.file.batchAddCount', { count })}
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
                    data-testid='file-undo'
                  >
                    <Undo2 size={16} />
                    {undoCount > 0 && (
                      <span className='badge badge-xs' data-testid='file-undo-count'>
                        {undoCount}
                      </span>
                    )}
                  </button>
                  <button
                    className='btn btn-sm join-item'
                    disabled={redoCount === 0}
                    onClick={() => history.redo()}
                    aria-label={t('common.redo')}
                    data-testid='file-redo'
                  >
                    <Redo2 size={16} />
                    {redoCount > 0 && (
                      <span className='badge badge-xs' data-testid='file-redo-count'>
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
                  data-testid='file-history'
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
                  <span className='font-mono text-lg font-bold'>{store.expandedCount}</span>
                </div>
                <button
                  className='btn btn-sm btn-ghost btn-square'
                  title={store.isAllExpanded ? t('common.collapseAll') : t('common.expandAll')}
                  onClick={() => (store.isAllExpanded ? store.collapseAll() : store.expandAll())}
                >
                  {store.isAllExpanded ?
                    <ChevronsUp size={20} />
                  : <ChevronsDown size={20} />}
                </button>
              </div>

              <div className='flex items-center gap-2'>
                <button className='btn btn-sm btn-error btn-outline' disabled={isDeleting} onClick={handleDeleteAll}>
                  {isDeleting ?
                    <span className='loading loading-spinner loading-xs'></span>
                  : <Trash2 size={16} />}
                  {t('common.deleteAll')}
                </button>
              </div>
            </div>

            {/* Search Bar */}
            <div className='flex flex-wrap gap-2'>
              <div className='relative flex-1'>
                <Search className='text-base-content/50 absolute top-1/2 left-3 -translate-y-1/2' size={16} />
                <input
                  className='input input-sm w-full pr-10 pl-10'
                  data-testid='file-search-input'
                  value={store.searchKeyword}
                  onChange={e => store.setSearchKeyword(e.target.value)}
                  placeholder={t('page.file.searchPlaceholder')}
                  type='text'
                />
                {store.searchKeyword && (
                  <button
                    className='btn btn-ghost btn-xs absolute top-1/2 right-2 -translate-y-1/2'
                    onClick={() => store.clearSearch()}
                    aria-label={t('common.clearSearch')}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* 排序选择器 */}
              <select
                className='select select-sm select-bordered w-32'
                data-testid='file-sort-select'
                value={store.sortMode}
                onChange={e => store.changeSortMode(e.target.value as SortMode)}
              >
                <option value='manual'>{t('page.tree.sortManual')}</option>
                <option value='name-asc'>{t('page.tree.nameAsc')}</option>
                <option value='name-desc'>{t('page.tree.nameDesc')}</option>
                <option value='type-asc'>{t('page.tree.typeAsc')}</option>
                <option value='type-desc'>{t('page.tree.typeDesc')}</option>
                <option value='ext-asc'>{t('page.tree.extensionAsc')}</option>
                <option value='ext-desc'>{t('page.tree.extensionDesc')}</option>
                <option value='size-asc'>{t('page.tree.sizeAsc')}</option>
                <option value='size-desc'>{t('page.tree.sizeDesc')}</option>
              </select>
            </div>

            {/* Add Root File/Folder */}
            <div className='flex flex-col gap-2'>
              {/* 父文件夹选择提示 */}
              {store.selectedFolderId && (
                <div className='bg-info/10 flex items-center gap-2 rounded px-3 py-1 text-sm'>
                  <Folder size={14} className='text-info' />
                  <span className='flex-1'>
                    {t('page.file.addTo')} <span className='font-semibold'>{store.getSelectedFolderName()}</span>
                  </span>
                  <button
                    className='btn btn-ghost btn-xs'
                    onClick={() => store.cancelSelectFolder()}
                    aria-label={t('page.file.cancelSelect')}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              <form
                className='flex flex-wrap gap-2'
                onSubmit={async e => {
                  e.preventDefault();
                  if (!newName.trim()) return;
                  // 文件只传文件名，扩展名单独传
                  const type = store.isAddingFile ? 'file' : 'folder';
                  const extension = store.isAddingFile ? newExtension : undefined;
                  const parentId = store.selectedFolderId;
                  const parent = parentId ? files.find(f => f.id === parentId) : undefined;
                  if (parentId && !parent) return;
                  const added =
                    parent ?
                      await store.addChild(parent, newName, type, extension)
                    : await store.addRoot(newName, type, extension);
                  // 只在新建成功后清空：冲突或写入失败时保留用户输入与父文件夹选择
                  if (!added) return;
                  setNewName('');
                  store.cancelSelectFolder();
                }}
              >
                {/* 文件/文件夹模式切换 */}
                <button
                  type='button'
                  className={`btn btn-sm ${store.isAddingFile ? 'btn-info' : 'btn-warning'}`}
                  onClick={() => store.toggleAddingMode()}
                  aria-label={t('common.switchMode')}
                  data-testid='file-mode-toggle'
                >
                  {store.isAddingFile ?
                    <File size={16} />
                  : <Folder size={16} />}
                  {store.isAddingFile ? t('page.file.file') : t('page.file.folder')}
                </button>

                {/* 扩展名选择器 (仅文件模式) */}
                {store.isAddingFile && (
                  <select
                    className='select select-sm select-bordered w-24'
                    data-testid='file-extension-select'
                    value={newExtension}
                    onChange={e => setNewExtension(e.target.value)}
                  >
                    {[
                      { value: '.txt', label: 'TXT' },
                      { value: '.md', label: 'MD' },
                      { value: '.json', label: 'JSON' },
                      { value: '.js', label: 'JS' },
                      { value: '.ts', label: 'TS' },
                      { value: '.html', label: 'HTML' },
                      { value: '.css', label: 'CSS' },
                      { value: '.jpg', label: 'JPG' },
                      { value: '.png', label: 'PNG' },
                      { value: '.pdf', label: 'PDF' },
                      { value: '.zip', label: 'ZIP' }
                    ].map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  className='input input-sm flex-1'
                  data-testid='file-name-input'
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder={t(
                    store.isAddingFile ? 'page.file.rootNamePlaceholder' : 'page.file.folderNamePlaceholder',
                    {
                      suffix: store.selectedFolderId ? '' : t('page.file.rootSuffix')
                    }
                  )}
                  type='text'
                />

                <button
                  className='btn btn-neutral btn-sm'
                  data-testid='file-submit'
                  disabled={!newName.trim()}
                  type='submit'
                >
                  <Plus size={16} />
                  {t('common.add')}
                </button>
              </form>
            </div>
          </div>
        </div>

        {/* Path Conflict Warning */}
        {store.pathConflict && (
          <div className='alert alert-warning mx-auto max-w-4xl'>
            <TriangleAlert size={20} />
            <div className='flex-1'>
              <div className='font-semibold'>{t('page.tree.pathConflict')}</div>
              <div className='text-sm'>
                {t('page.file.pathConflictBody')}
                <strong>{store.pathConflict.conflictPath}</strong>
              </div>
            </div>
            <button className='btn btn-ghost btn-sm btn-circle' onClick={store.clearPathConflict}>
              <X size={16} />
            </button>
          </div>
        )}

        <PathConflictWarning
          conflictPath={renamePathConflict?.conflictPath ?? null}
          noun='文件'
          onClose={clearRenamePathConflict}
        />

        <div className='mx-auto max-w-4xl px-4'>
          <OperationErrorAlert message={store.writeError} onClose={store.clearWriteError} />
        </div>

        {/* Tree List (Virtual) */}
        <div ref={parentRef} className='flex-1 overflow-auto p-4'>
          <div
            className='relative mx-auto max-w-4xl'
            style={{
              height: `${rowVirtualizer.getTotalSize() + 10}px`
            }}
          >
            {store.treeNodes.length === 0 ?
              <div className='hero absolute min-h-40 w-full'>
                <div className='hero-content text-center'>
                  <p className='text-base-content/50 text-sm font-bold'>{t('page.tree.emptyFile')}</p>
                </div>
              </div>
            : rowVirtualizer.getVirtualItems().map(virtualRow => {
                const { file, level, isExpanded, hasChildren } = store.treeNodes[virtualRow.index];
                const isEditing = store.editingId === file.id;
                const isFolder = file.type === 'folder';
                const isMatched = store.matchedFileIds.has(file.id);
                const isSelected = store.selectedFolderId === file.id;

                const isDragging = dragDrop.dragDropState.draggedItemId === file.id;
                const isTarget = dragDrop.dragDropState.targetItemId === file.id;
                const isHighlighted = dragDrop.highlightedMenuIds.has(file.id);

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
                  isHighlighted && 'bg-warning/20',
                  isSelected && isFolder && 'ring-2 ring-inset ring-primary z-10'
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <div
                    key={file.id}
                    className={classNames}
                    aria-selected={isSelected}
                    data-dragging={isDragging ? 'true' : 'false'}
                    data-drop-mode={isTarget ? dragDrop.dragDropState.dropMode : ''}
                    data-drop-target={isTarget ? 'true' : 'false'}
                    data-drop-valid={isTarget ? String(dragDrop.dragDropState.isValidTarget) : ''}
                    data-file-id={file.id}
                    data-level={level}
                    data-parent-id={file.parentId ?? ''}
                    data-testid='file-row'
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
                        id: file.id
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
                        ?.closest('[data-file-id]') as HTMLElement | null;
                      if (!hit) {
                        dragDrop.onDragLeave();
                        return;
                      }
                      const target = files.find(m => m.id === hit.getAttribute('data-file-id'));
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
                        ?.closest('[data-file-id]') as HTMLElement | null;
                      const target = hit ? files.find(m => m.id === hit.getAttribute('data-file-id')) : undefined;
                      if (!target || !hit) {
                        dragDrop.onDragEnd();
                        return;
                      }
                      void dragDrop.onDrop(
                        target,
                        folderId => {
                          if (!store.expandedIds.has(folderId)) {
                            store.toggleExpand(folderId);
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
                    {/* Drag Handle（pointer 起拖，触屏可用） */}

                    <button
                      className='btn btn-ghost btn-xs cursor-grab touch-none p-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100'

                      data-testid='file-drag-handle'

                      title={t('common.dragSort')}

                      onMouseDown={e => e.stopPropagation()}

                      onClick={e => e.stopPropagation()}

                      onPointerDown={e => {
                        e.preventDefault();

                        e.stopPropagation();

                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

                        dragDrop.onDragStart(file.id);
                      }}

                      onPointerMove={e => {
                        if (dragDrop.dragDropState.draggedItemId === null) return;

                        const row = document
                          .elementFromPoint(e.clientX, e.clientY)
                          ?.closest('[data-file-id]') as HTMLElement | null;

                        if (!row) {
                          dragDrop.onDragLeave();

                          return;
                        }

                        const target = files.find(m => m.id === row.getAttribute('data-file-id'));

                        if (!target) return;

                        dragDrop.onDragOver(target, e.clientY, row.getBoundingClientRect());
                      }}

                      onPointerUp={e => {
                        if (dragDrop.dragDropState.draggedItemId === null) return;

                        const row = document
                          .elementFromPoint(e.clientX, e.clientY)
                          ?.closest('[data-file-id]') as HTMLElement | null;

                        const target = row ? files.find(m => m.id === row.getAttribute('data-file-id')) : undefined;

                        if (!target || !row) {
                          dragDrop.onDragEnd();

                          return;
                        }

                        void dragDrop.onDrop(
                          target,

                          folderId => {
                            // 展开目标文件夹

                            if (!store.expandedIds.has(folderId)) {
                              store.toggleExpand(folderId);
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
                      data-testid='file-node-toggle'
                      onClick={() => store.toggleExpand(file.id)}
                      disabled={!isFolder || !hasChildren}
                    >
                      {isFolder && hasChildren ?
                        isExpanded ?
                          <ChevronDown size={16} />
                        : <ChevronRight size={16} />
                      : <span className='w-4' />}
                    </button>

                    {/* Icon */}
                    <span className='text-base-content/70'>
                      {isFolder ?
                        isExpanded ?
                          <FolderOpen size={18} className='text-warning' />
                        : <Folder size={18} className='text-warning' />
                      : (() => {
                          const iconName = getFileIcon('file', file.extension);
                          switch (iconName) {
                            case 'file-text':
                              return <FileText size={18} className='text-info' />;
                            case 'file-code':
                              return <FileCode size={18} className='text-success' />;
                            case 'file-image':
                              return <FileImage size={18} className='text-secondary' />;
                            case 'file-video':
                              return <FileVideo size={18} className='text-error' />;
                            case 'file-audio':
                              return <FileAudio size={18} className='text-accent' />;
                            case 'file-archive':
                              return <FileArchive size={18} className='text-warning' />;
                            default:
                              return <File size={18} className='text-base-content/50' />;
                          }
                        })()
                      }
                    </span>

                    {/* Name (editable) */}
                    {isEditing ?
                      <input
                        className='input input-sm flex-1'
                        data-testid='file-edit-input'
                        value={editingNames.get(file.id) ?? file.name}
                        onChange={e => {
                          const nextName = e.target.value;
                          setEditingNames(prev => new Map(prev).set(file.id, nextName));
                        }}
                        onBlur={() => handleSave(file)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') handleSave(file);
                          if (e.key === 'Escape') {
                            handleCancelEdit(file.id);
                          }
                        }}
                        autoFocus
                      />
                    : <span
                        className={`flex-1 cursor-pointer truncate ${isMatched ? 'bg-warning/30 rounded px-1' : ''} ${
                          isSelected && isFolder ? 'text-primary font-semibold' : ''
                        }`}
                        onClick={() => {
                          if (isFolder) {
                            store.selectFolder(file.id);
                          }
                        }}
                        onDoubleClick={() => store.startEdit(file.id)}
                      >
                        {formatFileName(file.name, file.type === 'file' ? file.extension : null)}
                        {file.type === 'file' && file.size && (
                          <span className='text-base-content/50 ml-2 text-xs'>
                            ({(file.size / 1024).toFixed(1)} KB)
                          </span>
                        )}
                      </span>
                    }

                    {/* Actions */}
                    <div className='actions flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100'>
                      {isFolder && (
                        <button
                          className='btn btn-ghost btn-xs'
                          onClick={() => store.selectFolder(file.id)}
                          aria-label={t('page.file.selectParentFolder')}
                          data-testid='file-select-parent'
                        >
                          <Folder size={14} />
                        </button>
                      )}
                      <button
                        className='btn btn-ghost btn-xs text-primary'
                        onClick={() => handleStartEdit(file)}
                        aria-label={t('common.edit')}
                        data-testid='file-edit'
                      >
                        <Pen size={14} />
                      </button>
                      <button
                        className='btn btn-ghost btn-xs text-error'
                        onClick={() => store.showDeleteDialog(file)}
                        aria-label={t('common.delete')}
                        data-testid='file-delete'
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
      {store.fileToDelete && (
        <dialog className='modal modal-open'>
          <div className='modal-box'>
            <h3 className='flex items-center gap-2 text-lg font-bold'>
              <TriangleAlert size={20} className='text-warning' />
              {t('page.tree.confirmDelete')}
            </h3>
            <div className='py-4'>
              <p className='mb-2'>{t('page.file.deleteOne', { name: store.fileToDelete.name })}</p>
              {store.deleteImpact && (
                <div className='bg-warning/10 rounded p-3'>
                  <p className='mb-1 text-sm font-semibold'>{t('page.file.impactScope')}</p>
                  <ul className='list-inside list-disc text-sm'>
                    {store.deleteImpact.childrenCount > 0 && (
                      <li>{t('page.file.directChildren', { count: store.deleteImpact.childrenCount })}</li>
                    )}
                    {store.deleteImpact.descendantsCount > 0 && (
                      <li>{t('page.file.allDescendants', { count: store.deleteImpact.descendantsCount })}</li>
                    )}
                  </ul>
                  <p className='text-warning mt-2 text-xs'>
                    <span role='img' aria-label='warning'>
                      ⚠️
                    </span>
                    {t('page.file.irreversible')}
                  </p>
                </div>
              )}
            </div>
            <div className='modal-action'>
              <button className='btn btn-ghost' onClick={() => store.cancelDelete()}>
                {t('common.cancel')}
              </button>
              <button
                className='btn btn-error'
                onClick={async () => {
                  await store.executeCascadeDelete();
                }}
              >
                <Trash2 size={16} />
                {t('page.tree.confirmDelete')}
              </button>
            </div>
          </div>
          <div className='modal-backdrop' onClick={() => store.cancelDelete()}></div>
        </dialog>
      )}
    </div>
  );
}

export default FileManagerVirtualPage;
