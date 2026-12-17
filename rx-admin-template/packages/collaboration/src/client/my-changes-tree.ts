/**
 * 「我的修改」页改动清单的节点模型（2026-12-10）：把改动的记录按「树」或「列表」摊平成一维的节点序列，虚拟滚动、键盘与无障碍属性都按这个序列算。
 * 修改页签（待推送的记录）与历史页签的版本详情（这个版本改动的记录）共用（2026-12-11）。
 *
 * @remarks
 * 照 VS Code 源代码管理的两种视图：树形时每个实体是一个可折叠的文件夹，记录在它下面；列表时只有记录，一行一条。文件夹只在它下面有要显示的记录时出现；
 * 它写的条数是这个实体全部改动的记录数（不随筛选与「隐藏相同项」变，与侧栏上各实体的徽标同一口径）。纯函数，不碰 DOM。
 */
import type { PendingOperation } from './pending-rows.js';

/** 清单里一条记录的最小形状：待推送的行（`PendingRow`）与历史版本里改动的记录都满足它。 */
export interface ChangeRecord {
  /** 清单里的唯一键：选中、焦点键与键盘走位都认它 */
  readonly key: string;
  readonly entity: string;
  readonly recordId: string;
  readonly operation: PendingOperation;
}

/** 清单的视图：树形（按实体分文件夹）或列表（一行一条记录）。 */
export type ChangesView = 'tree' | 'list';

/** 树形里的实体文件夹。 */
export interface FolderNode {
  readonly kind: 'folder';
  /** `folder:实体名`，同时是焦点键 */
  readonly key: string;
  readonly entity: string;
  /** 这个实体全部改动的记录数 */
  readonly total: number;
  readonly expanded: boolean;
  /** 在同级（所有文件夹）里的位置，从 1 起，给 `aria-posinset` */
  readonly posinset: number;
  /** 同级一共几个文件夹，给 `aria-setsize` */
  readonly setsize: number;
}

/** 一条记录。 */
export interface RecordNode<T extends ChangeRecord = ChangeRecord> {
  /** 与 {@link ChangeRecord.key} 同一个标识 */
  readonly kind: 'row';
  readonly key: string;
  readonly row: T;
  /** 树形里在文件夹下是 2，列表里是 1 */
  readonly level: 1 | 2;
  /** 在同级里的位置：树形里是在这个文件夹下要显示的记录中的位置，列表里是在整份清单中的位置 */
  readonly posinset: number;
  /** 同级一共几条，给 `aria-setsize` */
  readonly setsize: number;
}

/** 清单里的一个节点。 */
export type ChangeNode<T extends ChangeRecord = ChangeRecord> = FolderNode | RecordNode<T>;

/** 文件夹的焦点键。 */
export const folderKey = (entity: string): string => `folder:${entity}`;

/** 节点的焦点键（`data-focus-key`）：记录是 `row:键`，文件夹是 `folder:实体名`；重绘之后据此把焦点还给同一个节点。 */
export const nodeFocusKey = (node: ChangeNode<ChangeRecord>): string =>
  node.kind === 'folder' ? node.key : `row:${node.key}`;

/** {@link changeNodes} 的选项。 */
export interface ChangeNodesOptions {
  readonly view: ChangesView;
  /** 折叠着的实体（只在树形里有意义） */
  readonly collapsed: ReadonlySet<string>;
  /** 各实体全部改动的记录数（文件夹上写的条数） */
  readonly totals: ReadonlyMap<string, number>;
}

/**
 * 把要显示的记录摊平成节点序列。
 *
 * @param rows - 要显示的记录（已经按筛选与「隐藏相同项」过滤），同一个实体的记录相邻
 * @param options - 视图、折叠着的实体与各实体的总数
 * @returns 节点序列：树形里是「文件夹、它下面展开着的记录」依次排开，列表里只有记录
 */
export function changeNodes<T extends ChangeRecord>(rows: readonly T[], options: ChangeNodesOptions): ChangeNode<T>[] {
  if (options.view === 'list') {
    return rows.map((row, index) => ({
      kind: 'row',
      key: row.key,
      row,
      level: 1,
      posinset: index + 1,
      setsize: rows.length
    }));
  }
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(row.entity, [...(groups.get(row.entity) ?? []), row]);
  const nodes: ChangeNode<T>[] = [];
  let folder = 0;
  for (const [entity, members] of groups) {
    const expanded = !options.collapsed.has(entity);
    nodes.push({
      kind: 'folder',
      key: folderKey(entity),
      entity,
      total: options.totals.get(entity) ?? members.length,
      expanded,
      posinset: ++folder,
      setsize: groups.size
    });
    if (!expanded) continue;
    members.forEach((row, index) =>
      nodes.push({ kind: 'row', key: row.key, row, level: 2, posinset: index + 1, setsize: members.length })
    );
  }
  return nodes;
}

/**
 * 各实体全部改动的记录数。
 *
 * @param rows - 全部改动的记录
 * @returns 实体名到记录数
 */
export function entityTotals(rows: readonly ChangeRecord[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.entity, (totals.get(row.entity) ?? 0) + 1);
  return totals;
}

/**
 * 一条记录所在文件夹在序列里的下标（树形时 ←键回到它）。
 *
 * @param nodes - 节点序列
 * @param index - 记录的下标
 * @returns 文件夹的下标；不是树形里的记录时为 -1
 */
export function folderIndexOf(nodes: readonly ChangeNode<ChangeRecord>[], index: number): number {
  const node = nodes[index];
  if (!node || node.kind !== 'row' || node.level !== 2) return -1;
  for (let at = index - 1; at >= 0; at--) if (nodes[at].kind === 'folder') return at;
  return -1;
}
