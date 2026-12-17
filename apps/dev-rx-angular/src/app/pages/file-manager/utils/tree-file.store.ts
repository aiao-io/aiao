import type { HistoryScopeAPI } from '@aiao/rx';
import { AiaoRx, type AiaoRxEntityId } from '@aiao/rx';
import { resolveUiLocale } from '@aiao/rx-i18n';
import { computed, signal, Signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { reorderTreeNode, treeDropPosition } from '../../../shared/tree-drop';
import { runViewTransition, ViewTransitionStarter } from '../../../shared/view-transition';
import { FileTreeEntityConstructor, FileTreeInstance } from '../models/file-node.interface';
import { DropMode, FileDragDropService } from '../services/file-drag-drop.service';
import { FilePathValidatorService, PathConflict } from '../services/file-path-validator.service';
import { formatFileName } from './file-name';
import { SortMode } from './file-sorters';
import { buildTreeNodes, collectDescendants, withSearchPath } from './tree-utils';

/** 删除对话框展示的影响范围（取自库，不看页面已加载的节点）。 */
export interface DeleteImpact {
  childrenCount: number;
  descendantsCount: number;
}

const NO_DELETE_IMPACT: DeleteImpact = { childrenCount: 0, descendantsCount: 0 };

/**
 * 树形文件管理 Store
 * 负责文件/文件夹的 CRUD 操作和状态管理
 */
export class TreeFileStore<C extends FileTreeEntityConstructor> {
  protected readonly uiLocale: () => string;
  protected rx: AiaoRx;
  protected pathValidator: FilePathValidatorService;
  protected fileResource: { value: Signal<FileTreeInstance<C>[]> };
  protected entityClass: C;
  protected history?: HistoryScopeAPI;

  // State Signals
  readonly expandedFileIds = signal<Set<string>>(new Set());
  readonly editingFileId = signal<string | null>(null);
  readonly selectedFolderId = signal<string | null>(null);
  readonly fileToDelete = signal<FileTreeInstance<C> | null>(null);
  readonly pathConflictWarning = signal<PathConflict<FileTreeInstance<C>> | null>(null);
  readonly searchKeyword = signal<string>('');
  readonly sortMode = signal<SortMode>(SortMode.Manual);

  // Computed Properties
  readonly matchedFileIds = computed(() => {
    const keyword = this.searchKeyword().toLowerCase();
    if (!keyword) return new Set<string>();

    const allFiles = this.fileResource.value();
    const matched = new Set<string>();

    // 1. Find matches
    allFiles.forEach(file => {
      const fullName = formatFileName(file.name, file.extension);
      if (fullName.toLowerCase().includes(keyword)) {
        matched.add(file.id);
      }
    });

    // 2. Add ancestors (优化: 使用 Map 避免重复查找)
    const fileMap = new Map<string, FileTreeInstance<C>>(allFiles.map(f => [f.id, f]));
    const result = new Set(matched);
    matched.forEach(id => {
      let current = fileMap.get(id);
      while (current?.parentId) {
        const parentId = current.parentId;
        result.add(parentId);
        current = fileMap.get(parentId);
      }
    });

    return result;
  });

  /**
   * 搜索时命中节点的祖先路径临时画成展开（与菜单树同一口径），用户自己的展开集合不动，清空搜索即恢复。
   * `matchedFileIds` 已含全部祖先，其中成员的父节点就是要打开的路径。
   */
  readonly treeNodes = computed(() => {
    const files = this.fileResource.value();
    const matchedIds = this.searchKeyword() ? this.matchedFileIds() : null;
    const expandedIds = matchedIds ? withSearchPath(this.expandedFileIds(), files, matchedIds) : this.expandedFileIds();
    const sortMode = this.sortMode();

    return buildTreeNodes(files, expandedIds, matchedIds, null, null, null, null, sortMode, this.uiLocale());
  });

  /** 随 `fileToDelete` 一起在 {@link deleteFile} 里按库查出；懒加载页的折叠文件夹没有已加载的子节点可数。 */
  readonly deleteImpact = signal<DeleteImpact>(NO_DELETE_IMPACT);

  readonly expandedCount = computed(() => this.expandedFileIds().size);

  // 缓存文件夹 ID 集合，避免重复过滤
  readonly folderIds = computed(() => {
    const files = this.fileResource.value();
    return files.filter(f => f.type === 'folder').map(f => f.id);
  });

  readonly isAllExpanded = computed(() => {
    const expandedCount = this.expandedCount();
    if (expandedCount === 0) return false;
    return expandedCount >= this.folderIds().length;
  });

  constructor(
    rx: AiaoRx,
    pathValidator: FilePathValidatorService,
    fileResource: { value: Signal<FileTreeInstance<C>[]> },
    entityClass: C,
    history?: HistoryScopeAPI,
    uiLocale: () => string = () => resolveUiLocale(globalThis.navigator?.language)
  ) {
    this.rx = rx;
    this.pathValidator = pathValidator;
    this.fileResource = fileResource;
    this.entityClass = entityClass;
    this.history = history;
    this.uiLocale = uiLocale;

    // 恢复排序模式
    const savedMode = localStorage.getItem('file-manager-sort-mode') as SortMode;
    if (savedMode && Object.values(SortMode).includes(savedMode)) {
      this.sortMode.set(savedMode);
    }
  }

  // CRUD Methods

  /**
   * 创建根文件夹
   *
   * @returns 是否已落库：同级重名时为 `false`，页面据此决定是否清空输入
   * @throws 保存失败时原样抛出，由页面的 `runWrite` 展示
   */
  async createRootFolder(name: string): Promise<boolean> {
    const allFiles = this.fileResource.value();

    // 检查冲突
    const conflict = this.pathValidator.checkConflict(name, null, null, allFiles);
    if (conflict) {
      this.pathConflictWarning.set(conflict);
      return false;
    }

    // 创建文件夹；不赋 sortOrder，引擎把缺键的新行追加到所属 parentId 组（文件与文件夹同组）的末尾
    const folder = this.createEntity();
    folder.name = name;
    folder.type = 'folder';
    folder.extension = null;
    folder.size = null;
    folder.hasChildren = false;

    await folder.save();

    // 自动展开
    this.expandedFileIds.update(ids => {
      ids.add(folder.id);
      return new Set(ids);
    });
    return true;
  }

  /**
   * 创建子文件夹
   *
   * @returns 是否已落库：没有选中父文件夹或同级重名时为 `false`
   * @throws 保存失败时原样抛出，由页面的 `runWrite` 展示
   */
  async createSubFolder(name: string): Promise<boolean> {
    const parentId = this.selectedFolderId();
    if (!parentId) return false;

    const allFiles = this.fileResource.value();

    // 检查冲突
    const conflict = this.pathValidator.checkConflict(name, null, parentId, allFiles);
    if (conflict) {
      this.pathConflictWarning.set(conflict);
      return false;
    }

    // 创建文件夹（不赋 sortOrder，见 createRootFolder）
    const folder = this.createEntity();
    folder.name = name;
    folder.type = 'folder';
    folder.extension = null;
    folder.size = null;
    folder.hasChildren = false;

    // 设置父节点
    const parentFolder = allFiles.find(f => f.id === parentId);
    if (parentFolder) {
      folder.parentId = parentFolder.id;
    }

    await folder.save();
    this.selectedFolderId.set(null);
    return true;
  }

  /**
   * 创建文件
   *
   * @returns 是否已落库：同级重名时为 `false`
   * @throws 保存失败时原样抛出，由页面的 `runWrite` 展示
   */
  async createFile(name: string, extension: string, size: number): Promise<boolean> {
    const parentId = this.selectedFolderId();
    // 允许在根目录创建文件

    const allFiles = this.fileResource.value();

    // 检查冲突
    const conflict = this.pathValidator.checkConflict(name, extension, parentId, allFiles);
    if (conflict) {
      this.pathConflictWarning.set(conflict);
      return false;
    }

    // 创建文件（不赋 sortOrder，见 createRootFolder）
    const file = this.createEntity();
    file.name = name;
    file.type = 'file';
    file.extension = extension ? extension.replace(/^\./, '') : undefined;
    file.size = size;

    // 设置父节点（如果有）
    if (parentId) {
      const parentFolder = allFiles.find(f => f.id === parentId);
      if (parentFolder) {
        file.parentId = parentFolder.id;
      }
    }

    await file.save();
    // 不清除 selectedFolderId，保持父文件夹选中状态以便继续添加文件
    return true;
  }

  // Edit Methods

  /**
   * 开始编辑
   */
  startEdit(fileId: string): void {
    this.editingFileId.set(fileId);
  }

  /**
   * 保存编辑
   */
  async saveEdit(newName: string, newExtension?: string | null): Promise<void> {
    const fileId = this.editingFileId();
    if (!fileId) return;

    const allFiles = this.fileResource.value();
    const file = allFiles.find(f => f.id === fileId);
    if (!file) return;

    // 检查冲突（排除自己）
    const extension = newExtension !== undefined ? newExtension : (file.extension ?? null);
    const parentId = file.parentId ?? null;
    const conflict = this.pathValidator.checkConflict(newName, extension, parentId, allFiles, fileId);

    if (conflict) {
      this.pathConflictWarning.set(conflict);
      return;
    }

    // 更新名称
    file.name = newName;
    if (newExtension !== undefined) {
      file.extension = newExtension;
    }

    await file.save();
    this.editingFileId.set(null);
  }

  /**
   * 取消编辑
   */
  cancelEdit(): void {
    this.editingFileId.set(null);
  }

  // Delete Methods

  /**
   * 删除文件/文件夹：按库里的直接子节点决定直接删除还是打开确认对话框。
   *
   * @remarks
   * 不看 `fileResource`：懒加载页只持有已加载的节点，折叠文件夹的子节点不在其中，
   * 按页面判断会把有子树的文件夹当叶子直接删除（`parentId` 外键级联删掉整棵子树）。
   */
  async deleteFile(file: FileTreeInstance<C>): Promise<void> {
    const children = await this.findChildren(file.id);
    if (children.length === 0) {
      await file.remove();
      return;
    }

    const subtree = await this.findSubtree(file.id);
    this.deleteImpact.set({ childrenCount: children.length, descendantsCount: subtree.length - 1 });
    this.fileToDelete.set(file);
  }

  /**
   * 取消删除
   */
  cancelDelete(): void {
    this.closeDeleteDialog();
  }

  /**
   * 级联删除（删除节点及其所有后代）：子树取自库，一次 `removeMany` 提交。
   */
  async executeCascadeDelete(): Promise<void> {
    const file = this.fileToDelete();
    if (!file) return;

    // findDescendants 含节点自身
    const filesToRemove = await this.findSubtree(file.id);
    await this.rx.entityManager.removeMany<C>(filesToRemove);
    this.closeDeleteDialog();
  }

  // Expand Methods

  /**
   * 切换展开/折叠
   */
  toggleExpand(file: FileTreeInstance<C>): void {
    // 使用 View Transition API 实现平滑过渡
    if ('startViewTransition' in document) {
      document.startViewTransition(() => {
        this.expandedFileIds.update(expanded => {
          const newExpanded = new Set(expanded);
          if (newExpanded.has(file.id)) {
            newExpanded.delete(file.id);
          } else {
            newExpanded.add(file.id);
          }
          return newExpanded;
        });
      });
    } else {
      this.expandedFileIds.update(expanded => {
        const newExpanded = new Set(expanded);
        if (newExpanded.has(file.id)) {
          newExpanded.delete(file.id);
        } else {
          newExpanded.add(file.id);
        }
        return newExpanded;
      });
    }
  }

  // Select Methods

  /**
   * 选中文件夹（用于"添加到此文件夹"）
   * 如果点击的是已选中的文件夹，则取消选中
   */
  selectFolder(folderId: string): void {
    const currentSelected = this.selectedFolderId();

    // 切换逻辑：如果点击的是已选中的文件夹，则取消选中
    if (currentSelected === folderId) {
      this.selectedFolderId.set(null);
      return;
    }

    this.selectedFolderId.set(folderId);
    // 自动展开选中的文件夹
    this.expandedFileIds.update(expanded => {
      const newExpanded = new Set(expanded);
      newExpanded.add(folderId);
      return newExpanded;
    });
  }

  /**
   * 取消文件夹选择
   */
  cancelSelectFolder(): void {
    this.selectedFolderId.set(null);
  }

  // Conflict Methods

  /**
   * 清除路径冲突警告
   */
  clearPathConflict(): void {
    this.pathConflictWarning.set(null);
  }

  /**
   * 设置搜索关键字
   */
  setSearchKeyword(keyword: string): void {
    this.searchKeyword.set(keyword);
  }

  /**
   * 设置排序模式
   */
  setSortMode(mode: SortMode): void {
    this.sortMode.set(mode);
    // 保存到 localStorage
    localStorage.setItem('file-manager-sort-mode', mode);
  }

  /**
   * 切换全部展开/折叠
   */
  toggleExpandAll(): void {
    if (this.isAllExpanded()) {
      // 全部折叠
      this.expandedFileIds.set(new Set());
    } else {
      // 全部展开
      const allFiles = this.fileResource.value();
      const allFolderIds = allFiles.filter(f => f.type === 'folder').map(f => f.id);
      this.expandedFileIds.set(new Set(allFolderIds));
    }
  }

  /**
   * 删除所有文件和文件夹
   */
  async deleteAllFiles(): Promise<void> {
    const allFiles = this.fileResource.value();
    await this.rx.entityManager.removeMany<C>(allFiles);
  }

  /**
   * 批量添加文件
   */
  async addBatch(count: number): Promise<void> {
    const files: FileTreeInstance<C>[] = [];
    const rootId = this.selectedFolderId();
    const timestamp = Date.now();
    const availableParentIds: (string | null)[] = [rootId || null];

    // 1. Create file instances
    for (let i = 0; i < count; i++) {
      const isFolder = Math.random() > 0.8;
      const type = isFolder ? 'folder' : 'file';
      const name = isFolder ? `Folder ${timestamp}-${i}` : `File ${timestamp}-${i}`;
      const parentId = availableParentIds[Math.floor(Math.random() * availableParentIds.length)];

      const file = this.createEntity();
      file.name = name;
      file.type = type;
      file.parentId = parentId;
      file.extension = type === 'file' ? 'txt' : undefined;
      file.size = type === 'file' ? Math.floor(Math.random() * 10000) : undefined;

      files.push(file);

      if (isFolder) {
        availableParentIds.push(file.id);
      }
    }

    // 2. 整批一次 saveMany（单次事务、单次撤销）；节点不带 sortOrder，引擎按批内顺序把各 parentId 组追加到末尾
    await this.rx.entityManager.saveMany<C>(files);
  }

  protected createEntity(): FileTreeInstance<C> {
    return new this.entityClass() as FileTreeInstance<C>;
  }

  private closeDeleteDialog(): void {
    this.fileToDelete.set(null);
    this.deleteImpact.set(NO_DELETE_IMPACT);
  }

  /** 库里某节点的直接子节点（不传 orderBy，沿用引擎默认排序）。 */
  private findChildren(parentId: AiaoRxEntityId): Promise<FileTreeInstance<C>[]> {
    return firstValueFrom(
      this.entityClass.findAll({
        where: { combinator: 'and', rules: [{ field: 'parentId', operator: '=', value: parentId }] }
      })
    );
  }

  /** 库里某节点的子树：节点自身加全部后代。 */
  private findSubtree(entityId: AiaoRxEntityId): Promise<FileTreeInstance<C>[]> {
    return firstValueFrom(this.entityClass.findDescendants({ entityId }));
  }
}

/**
 * 带拖拽功能的树形文件管理 Store
 * 扩展 TreeFileStore 添加拖拽状态管理和操作
 */
export class TreeFileDragDropStore<C extends FileTreeEntityConstructor> extends TreeFileStore<C> {
  protected dragDropService: FileDragDropService;
  protected autoExpandTimer: ReturnType<typeof setTimeout> | null = null;
  protected autoExpandTargetId: string | null = null;

  // Drag State Signals
  readonly dragDropState = signal<{
    draggedItemId: string | null;
    targetItemId: string | null;
    dropMode: DropMode | null;
    isValidTarget: boolean;
    dragStartTime?: number;
  }>({
    draggedItemId: null,
    targetItemId: null,
    dropMode: null,
    isValidTarget: false
  });

  // Computed: 无效的拖放目标
  readonly invalidTargets = computed(() => {
    const draggedId = this.dragDropState().draggedItemId;
    if (!draggedId) return new Set<string>();

    const allFiles = this.fileResource.value();
    return this.dragDropService.getInvalidTargets(draggedId, allFiles, this.sortMode() === SortMode.Manual);
  });

  // Computed: 高亮的目标节点（拖入文件夹时高亮其所有子节点）
  readonly highlightedFileIds = computed(() => {
    const state = this.dragDropState();
    if (!state.targetItemId || !state.isValidTarget || state.dropMode !== 'into') {
      return new Set<string>();
    }

    const allFiles = this.fileResource.value();
    const targetFile = allFiles.find(f => f.id === state.targetItemId);
    if (!targetFile) return new Set<string>();

    return collectDescendants(targetFile.id, allFiles);
  });

  constructor(
    rx: AiaoRx,
    pathValidator: FilePathValidatorService,
    dragDropService: FileDragDropService,
    fileResource: { value: Signal<FileTreeInstance<C>[]> },
    entityClass: C,
    history: HistoryScopeAPI,
    uiLocale?: () => string
  ) {
    super(rx, pathValidator, fileResource, entityClass, history, uiLocale);
    this.dragDropService = dragDropService;
  }

  // Drag & Drop Logic

  /**
   * 开始拖拽
   */
  onDragStart(fileId: string): void {
    // 取消文件夹选中状态
    this.selectedFolderId.set(null);

    this.dragDropState.update(state => ({
      ...state,
      draggedItemId: fileId,
      dragStartTime: Date.now()
    }));
  }

  /**
   * 拖拽悬停
   */
  onDragOver(
    targetFile: FileTreeInstance<C>,
    clientY: number,
    rect: DOMRect
  ): { dropMode: DropMode | null; isValid: boolean } {
    const draggedId = this.dragDropState().draggedItemId;
    if (!draggedId) return { dropMode: null, isValid: false };

    const draggedFile = this.fileResource.value().find(f => f.id === draggedId);
    if (!draggedFile) return { dropMode: null, isValid: false };

    // 高亮与放下后的执行共用同一份判定（resolveDrop），按当前排序模式取规则
    const manual = this.sortMode() === SortMode.Manual;
    const dropMode = treeDropPosition(clientY - rect.top, rect.height, { manual, targetIsRoot: !targetFile.parentId });
    const isValid =
      this.dragDropService.resolveDrop(draggedFile, targetFile, dropMode, this.fileResource.value(), manual).kind !==
      'reject';

    const prevTargetId = this.dragDropState().targetItemId;
    if (prevTargetId !== targetFile.id) {
      this.clearAutoExpandTimer();
      this.autoExpandTargetId = null;
    }

    this.dragDropState.update(state => ({
      ...state,
      targetItemId: targetFile.id,
      dropMode,
      isValidTarget: isValid
    }));

    // 自动展开文件夹
    if (
      dropMode === 'into' &&
      isValid &&
      targetFile.type === 'folder' &&
      !this.expandedFileIds().has(targetFile.id) &&
      this.autoExpandTargetId !== targetFile.id
    ) {
      const hasChildren = this.fileResource.value().some(f => f.parentId === targetFile.id);

      if (hasChildren) {
        this.autoExpandTargetId = targetFile.id;
        this.autoExpandTimer = setTimeout(() => {
          this.expandedFileIds.update(ids => {
            const newIds = new Set(ids);
            newIds.add(targetFile.id);
            return newIds;
          });
          this.autoExpandTargetId = null;
        }, 800);
      }
    }

    return { dropMode, isValid };
  }

  /**
   * 离开拖拽目标
   */
  onDragLeave(): void {
    this.clearAutoExpandTimer();
    this.dragDropState.update(state => ({
      ...state,
      targetItemId: null,
      dropMode: null,
      isValidTarget: false
    }));
  }

  /**
   * 完成拖拽：判定 → 交给 `Repository.reorder()`。`reject` / `noop` 不写库；
   * 失败向上抛，由页面经 `runWrite('拖放', …)` 展示。拖拽状态在任何路径上都复位。
   *
   * 复位必须在 `await` 之前：放下一发生拖放就已结束，高亮应立即清除。放进 `finally` 会等到
   * 引擎写入完成——上一次拖放的写入慢到下一次拖放已经开始时才回来，会把新拖放刚建立的状态抹掉，
   * 下一次放下因此被静默吞掉（与 React 端 useDragDrop 同一竞态，三端对称）。
   */
  async onDrop(targetFile: FileTreeInstance<C>): Promise<void> {
    const { draggedItemId, dropMode } = this.dragDropState();
    this.resetDragState();
    if (!draggedItemId || !dropMode) return;

    const allFiles = this.fileResource.value();
    const draggedFile = allFiles.find(f => f.id === draggedItemId);
    if (!draggedFile) return;

    const manual = this.sortMode() === SortMode.Manual;
    const decision = this.dragDropService.resolveDrop(draggedFile, targetFile, dropMode, allFiles, manual);
    if (decision.kind !== 'reorder') return;

    const dropLogic = async (): Promise<void> => {
      await reorderTreeNode(this.rx, this.entityClass, draggedFile.id, decision.target);
    };
    // 使用 View Transition API 实现平滑过渡；不支持时直接执行
    const startTransition: ViewTransitionStarter | undefined =
      'startViewTransition' in document ? update => document.startViewTransition(update) : undefined;

    await runViewTransition(dropLogic, startTransition);

    if (dropMode === 'into') this.expandDropTarget(targetFile.id);
  }

  /**
   * 结束拖拽
   */
  onDragEnd(): void {
    this.clearAutoExpandTimer();
    this.resetDragState();
  }

  /**
   * 清除自动展开计时器
   */
  protected clearAutoExpandTimer(): void {
    if (this.autoExpandTimer) {
      clearTimeout(this.autoExpandTimer);
      this.autoExpandTimer = null;
    }
    this.autoExpandTargetId = null;
  }

  /** 拖进文件夹成功后展开目标；懒加载页覆盖它，同时订阅目标的子节点。 */
  protected expandDropTarget(targetId: string): void {
    this.expandedFileIds.update(ids => new Set(ids).add(targetId));
  }

  /**
   * 重置拖拽状态
   */
  protected resetDragState(): void {
    this.dragDropState.set({
      draggedItemId: null,
      targetItemId: null,
      dropMode: null,
      isValidTarget: false
    });
  }
}
