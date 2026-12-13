import {
  buildFieldTreeView,
  cn,
  findNodeByValue,
  getDisplayNamePath,
  type FieldTreeNode,
  type FieldTreeViewItem
} from '@aiao/rxdb-model';
import { Input } from '@ui-sdk/react/input';
import { createPopoverController, Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { createTreeController, Tree, TreeGroup, TreeItem, TreeItemLabel } from '@ui-sdk/react/tree';
import {
  Braces,
  Calendar,
  Check,
  ChevronRight,
  Hash,
  Link2,
  List,
  ListChecks,
  Table,
  ToggleLeft,
  Type,
  type LucideIcon
} from 'lucide-react';
import { useMemo, useState, type JSX } from 'react';
import { useModelI18n } from '../../i18n.js';

/**
 * 树节点高亮指令（Angular 侧 `TreeItemDirective` 的 React 等价物）。
 *
 * @remarks
 * 树组件使用独立的焦点管理，本类保留供自定义主题使用；
 * 自定义主题需要按 `Highlightable` 约定与树节点交互时使用。
 */
export class TreeItemDirective {
  #active = false;

  /** 当前节点是否处于激活（高亮）状态。 */
  get isActive(): boolean {
    return this.#active;
  }

  /** 设置激活样式（键盘导航命中时）。 */
  setActiveStyles(): void {
    this.#active = true;
  }

  /** 清除激活样式。 */
  setInactiveStyles(): void {
    this.#active = false;
  }
}

/** 类型 → lucide 图标映射（Angular 侧 `typeIconMap` 同表）。 */
const typeIconMap: Partial<Record<string, LucideIcon>> = {
  string: Type,
  number: Hash,
  boolean: ToggleLeft,
  date: Calendar,
  array: List,
  object: Braces,
  relation: Link2,
  enum: ListChecks,
  keyValue: Table
};

/** 类型 → 图标颜色映射（Angular 侧 `typeColorMap` 同表）。 */
const typeColorMap: Partial<Record<string, string>> = {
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

const defaultTypeIcon = Type;
const defaultTypeColor = 'text-base-content/40';

/** {@link TreeSelect} 的 props。 */
export interface TreeSelectProps {
  /** 树节点。 */
  nodes: FieldTreeNode[];
  /** 当前选中值。 */
  selected?: string;
  /** 占位文案，缺省 `'请选择'`。 */
  placeholder?: string;
  /** 触发器与弹层最小宽度，缺省 `'14rem'`。 */
  minWidth?: string;
  /** 选中回调。 */
  onSelectChange?: (value: string) => void;
}

function TreeRows({ items }: { items: FieldTreeViewItem[] }) {
  return items.map(item => {
    const Icon = typeIconMap[item.node.type] ?? defaultTypeIcon;
    const count = item.node.children?.length;
    return (
      <TreeItem
        data-rxdb-field={item.node.value}
        value={item.value}
        key={item.value}
        className='group/field-tree outline-none'
      >
        <TreeItemLabel className='group-focus-visible/field-tree:bg-base-200 group-data-[selected]/field-tree:bg-primary/15 hover:bg-base-200 flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-sm'>
          <Icon
            aria-hidden='true'
            className={cn('size-3.5 shrink-0', typeColorMap[item.node.type] ?? defaultTypeColor)}
          />
          <span className='min-w-0 grow truncate'>{item.label}</span>
          {count ?
            <>
              <span className='text-xs opacity-40'>{count}</span>
              <ChevronRight
                aria-hidden='true'
                className='size-3.5 opacity-50 group-data-[expanded]/field-tree:rotate-90'
              />
            </>
          : <Check aria-hidden='true' className='text-primary hidden size-3 group-data-[selected]/field-tree:block' />}
        </TreeItemLabel>
        {!!item.children?.length && (
          <TreeGroup className='pl-3'>
            <TreeRows items={item.children} />
          </TreeGroup>
        )}
      </TreeItem>
    );
  });
}

/** 可搜索的关系字段选择器。 */
export function TreeSelect({
  nodes,
  selected = '',
  placeholder,
  minWidth = '14rem',
  onSelectChange
}: TreeSelectProps): JSX.Element {
  const { t } = useModelI18n();
  const [popup] = useState(() => createPopoverController<unknown, string>());
  const [tree] = useState(createTreeController);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string[]>([]);
  const { items, expanded: matchingPaths, byId } = useMemo(() => buildFieldTreeView(nodes, query), [nodes, query]);
  const selectedNode = findNodeByValue(nodes, selected);
  const value =
    [...byId.values()].find(item => item.node.value === selected && !item.node.children?.length)?.value ?? null;
  const label = placeholder ?? t('text.da590a8fe3');
  const searchLabel = t('text.174856a357');
  const Icon = selectedNode ? (typeIconMap[selectedNode.type] ?? defaultTypeIcon) : defaultTypeIcon;

  return (
    <Popover
      controller={popup}
      onOpenChange={open => {
        if (open) setQuery('');
      }}
    >
      <PopoverTrigger
        data-rxdb-query-picker
        className='select select-sm w-auto max-w-full text-left'
        style={{ minWidth }}
      >
        <Icon
          aria-hidden='true'
          className={cn('size-3.5 shrink-0', (selectedNode && typeColorMap[selectedNode.type]) || defaultTypeColor)}
        />
        <span className='min-w-0 grow truncate'>
          {selected ? getDisplayNamePath(nodes, selected) || selected : label}
        </span>
      </PopoverTrigger>
      <PopoverContent
        initialFocus='input'
        className='bg-base-100 text-base-content rounded-box border-base-300 border shadow-xl'
        style={{ minWidth }}
      >
        <div className='mb-1 p-1'>
          <Input
            type='search'
            aria-label={searchLabel}
            placeholder={searchLabel}
            className='input input-sm w-full'
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'ArrowDown') return;
              event.preventDefault();
              tree.focus();
            }}
          />
        </div>
        {items.length ?
          <Tree
            aria-label={label}
            controller={tree}
            items={items}
            mode='single'
            value={value}
            expanded={query.trim() ? matchingPaths : expanded}
            onExpandedChange={next => {
              if (!query.trim()) setExpanded(next);
            }}
            onAction={key => {
              const node = byId.get(key)?.node;
              if (!node || node.children?.length) return;
              onSelectChange?.(node.value);
              void popup.close();
            }}
            className='max-h-60 overflow-y-auto px-2 pb-2'
          >
            <TreeRows items={items} />
          </Tree>
        : <p role='status' className='px-3 py-1.5 text-sm opacity-50'>
            {t('text.1a399b1a95')}
          </p>
        }
      </PopoverContent>
    </Popover>
  );
}
