import { AiaoRx } from '@aiao/rx';
import { useFindAll } from '@aiao/rx-angular';
import { SortableMenuSimple } from '@aiao/rx-test/entities';
import { AsyncPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideChevronDown as ChevronDown,
  LucideChevronRight as ChevronRight,
  LucideChevronsDown as ChevronsDown,
  LucideChevronsUp as ChevronsUp,
  LucideGripVertical as GripVertical,
  LucideHistory as History,
  LucideDynamicIcon,
  LucidePen as Pen,
  LucidePlus as Plus,
  LucideRedo2 as Redo2,
  LucideSearch as Search,
  LucideTrash2 as Trash2,
  LucideTriangleAlert as TriangleAlert,
  LucideUndo2 as Undo2,
  LucideX as X
} from '@lucide/angular';
import { HistorySidebarComponent } from '@modules/angular';
import { TreeWriteError } from '../../../components/tree-write-error';
import { I18nPipe } from '../../../pipes/i18n.pipe';
import { TreeMenuDragDropBase } from '../utils/tree-menu.drag-drop';

/**
 * MenuTreeBasic 组件 - 场景1：小数据量（< 100 节点）
 *
 * 特性：
 * - 全量加载所有菜单数据
 * - 标准 DOM 渲染（无虚拟滚动）
 * - hasChildren 在内存中计算
 * - 支持基础 CRUD 操作
 */
@Component({
  selector: 'app-tree-menu-simple-page',
  templateUrl: './tree-menu-simple.page.html',
  styleUrls: ['./tree-menu-simple.page.scss'],
  host: { class: 'page-host' },
  imports: [I18nPipe, FormsModule, LucideDynamicIcon, AsyncPipe, HistorySidebarComponent, TreeWriteError],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export default class MenuTreePage extends TreeMenuDragDropBase<typeof SortableMenuSimple> {
  // Icons
  readonly ChevronRight = ChevronRight;
  readonly ChevronDown = ChevronDown;
  readonly ChevronsDown = ChevronsDown;
  readonly ChevronsUp = ChevronsUp;
  readonly Pen = Pen;
  readonly Plus = Plus;
  readonly Trash2 = Trash2;
  readonly X = X;
  readonly TriangleAlert = TriangleAlert;
  readonly GripVertical = GripVertical;
  readonly Undo2 = Undo2;
  readonly Redo2 = Redo2;
  readonly History = History;
  readonly Search = Search;

  constructor() {
    const rx = inject(AiaoRx);
    super(
      useFindAll(SortableMenuSimple, {
        where: { combinator: 'and', rules: [] }
      }),
      SortableMenuSimple,
      rx.versionManager.history(SortableMenuSimple)
    );
  }
}
