import { buildFieldTreeView, findNodeByValue, getDisplayNamePath, type FieldTreeNode } from '@aiao/rxdb-model';
import type { Highlightable } from '@angular/cdk/a11y';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, Directive, input, output, signal } from '@angular/core';
import {
  LucideBraces as BracesIcon,
  LucideCalendar as CalendarIcon,
  LucideHash as HashIcon,
  LucideLink2 as Link2Icon,
  LucideListChecks as ListChecksIcon,
  LucideList as ListIcon,
  LucideCheck,
  LucideChevronRight,
  LucideDynamicIcon,
  LucideTable as TableIcon,
  LucideToggleLeft as ToggleLeftIcon,
  LucideType as TypeIcon,
  type LucideIconInput
} from '@lucide/angular';
import { Input } from '@ui-sdk/angular/input';
import { createPopoverController, Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/angular/popover';
import { Tree, TreeGroup, TreeItem, TreeItemLabel, type TreeAction } from '@ui-sdk/angular/tree';
import { createTreeController } from '@ui-sdk/core/tree';
import { useModelI18n } from '../../i18n';

/**
 * 树节点 Directive，实现 CDK {@link Highlightable} 接口
 *
 * 保留给使用 CDK 高亮接口的调用方。
 * `exportAs: 'rxdbTreeItem'` 允许模板中通过 `#ref="rxdbTreeItem"` 访问实例。
 */
@Directive({
  selector: '[rxdbTreeItem]',
  standalone: true,
  exportAs: 'rxdbTreeItem'
})
export class TreeItemDirective implements Highlightable {
  private readonly _active = signal(false);
  readonly isActive = this._active.asReadonly();

  setActiveStyles(): void {
    this._active.set(true);
  }

  setInactiveStyles(): void {
    this._active.set(false);
  }
}

/** 可搜索的关系字段选择器。 */
@Component({
  selector: 'rxdb-tree-select',
  imports: [
    Input,
    NgTemplateOutlet,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Tree,
    TreeGroup,
    TreeItem,
    TreeItemLabel,
    LucideDynamicIcon,
    LucideChevronRight,
    LucideCheck
  ],
  template: `
    <ng-container [controller]="popup" (openChange)="$event && query.set('')" uiPopover>
      <button
        class="select select-sm w-auto max-w-full text-left"
        [style.min-width]="minWidth()"
        data-rxdb-query-picker
        uiPopoverTrigger
      >
        <svg class="size-3.5 shrink-0" [class]="triggerColor()" [lucideIcon]="triggerIcon()" aria-hidden="true"></svg>
        <span class="min-w-0 grow truncate">{{ displayValue() }}</span>
      </button>
      <div
        class="bg-base-100 text-base-content rounded-box border-base-300 border shadow-xl"
        *uiPopoverContent="{ initialFocus: 'input' }"
        [style.min-width]="minWidth()"
      >
        <div class="mb-1 p-1">
          <input
            class="input input-sm w-full"
            #search
            [attr.aria-label]="t('text.174856a357')"
            [placeholder]="t('text.174856a357')"
            [value]="query()"
            (input)="query.set(search.value)"
            (keydown.arrowdown)="focusTree($event)"
            type="search"
            uiInput
          />
        </div>
        @if (view().items.length) {
          <div
            class="max-h-60 overflow-y-auto px-2 pb-2"
            [attr.aria-label]="placeholder() ?? t('text.da590a8fe3')"
            [controller]="tree"
            [expanded]="visibleExpansion()"
            [items]="view().items"
            [value]="selectedKey()"
            (action)="choose($event)"
            (expandedChange)="!query().trim() && expanded.set($event)"
            mode="single"
            uiTree
          >
            <ng-template #rows let-items>
              @for (item of items; track item.value) {
                <div
                  class="group/field-tree outline-none"
                  [attr.data-rxdb-field]="item.node.value"
                  [value]="item.value"
                  uiTreeItem
                >
                  <div
                    class="group-focus-visible/field-tree:bg-base-200 group-data-[selected]/field-tree:bg-primary/15 hover:bg-base-200 flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-sm"
                    uiTreeItemLabel
                  >
                    <svg
                      class="size-3.5 shrink-0"
                      [class]="typeColorMap[item.node.type] ?? defaultTypeColor"
                      [lucideIcon]="typeIconMap[item.node.type] ?? defaultTypeIcon"
                      aria-hidden="true"
                    ></svg>
                    <span class="min-w-0 grow truncate">{{ item.label }}</span>
                    @if (item.node.children?.length) {
                      <span class="text-xs opacity-40">{{ item.node.children.length }}</span>
                      <svg
                        class="size-3.5 opacity-50 group-data-[expanded]/field-tree:rotate-90"
                        aria-hidden="true"
                        lucideChevronRight
                      ></svg>
                    } @else {
                      <svg
                        class="text-primary hidden size-3 group-data-[selected]/field-tree:block"
                        aria-hidden="true"
                        lucideCheck
                      ></svg>
                    }
                  </div>
                  @if (item.children?.length) {
                    <div class="pl-3" *uiTreeGroup>
                      <ng-container
                        [ngTemplateOutlet]="rows"
                        [ngTemplateOutletContext]="{ $implicit: item.children }"
                      />
                    </div>
                  }
                </div>
              }
            </ng-template>
            <ng-container [ngTemplateOutlet]="rows" [ngTemplateOutletContext]="{ $implicit: view().items }" />
          </div>
        } @else {
          <p class="px-3 py-1.5 text-sm opacity-50" role="status">{{ t('text.1a399b1a95') }}</p>
        }
      </div>
    </ng-container>
  `
})
export class TreeSelectComponent {
  readonly #modelBinding = useModelI18n();
  protected readonly popup = createPopoverController();
  protected readonly tree = createTreeController();
  protected readonly query = signal('');
  protected readonly expanded = signal<string[]>([]);
  protected readonly view = computed(() => buildFieldTreeView(this.nodes(), this.query()));
  protected readonly visibleExpansion = computed(() => (this.query().trim() ? this.view().expanded : this.expanded()));
  protected readonly selectedKey = computed(
    () =>
      [...this.view().byId.values()].find(item => item.node.value === this.selected() && !item.node.children?.length)
        ?.value ?? null
  );

  protected readonly typeIconMap: Partial<Record<string, LucideIconInput>> = {
    string: TypeIcon,
    number: HashIcon,
    boolean: ToggleLeftIcon,
    date: CalendarIcon,
    array: ListIcon,
    object: BracesIcon,
    relation: Link2Icon,
    enum: ListChecksIcon,
    keyValue: TableIcon
  };
  protected readonly typeColorMap: Partial<Record<string, string>> = {
    string: 'text-success',
    number: 'text-warning',
    boolean: 'text-info',
    date: 'text-secondary',
    array: 'text-accent',
    object: 'text-base-content/60',
    relation: 'text-primary',
    enum: 'text-warning',
    keyValue: 'text-accent'
  };
  protected readonly defaultTypeIcon = TypeIcon;
  protected readonly defaultTypeColor = 'text-base-content/40';

  protected readonly triggerIcon = computed(
    () => this.typeIconMap[this.selectedNode()?.type ?? ''] ?? this.defaultTypeIcon
  );
  protected readonly triggerColor = computed(
    () => this.typeColorMap[this.selectedNode()?.type ?? ''] ?? this.defaultTypeColor
  );

  readonly nodes = input.required<FieldTreeNode[]>();
  readonly selected = input<string>('');
  readonly placeholder = input<string | undefined>(undefined);
  readonly minWidth = input<string>('14rem');
  readonly selectChange = output<string>();

  readonly displayValue = computed(() => {
    const sel = this.selected();
    return sel ? getDisplayNamePath(this.nodes(), sel) || sel : (this.placeholder() ?? this.t('text.da590a8fe3'));
  });

  readonly selectedNode = computed(() => {
    const sel = this.selected();
    return sel ? findNodeByValue(this.nodes(), sel) : null;
  });

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  protected focusTree(event: Event): void {
    event.preventDefault();
    this.tree.focus();
  }

  protected choose(action: TreeAction): void {
    const node = this.view().byId.get(action.value)?.node;
    if (!node || node.children?.length) return;
    this.selectChange.emit(node.value);
    void this.popup.close();
  }
}
