import { entryKey, type RemoteFileEntry, type RemoteRoot } from './remote-files-protocol';

/** 一次最多渲染的行数；目录展开或过滤结果超过时提示用过滤缩小范围，不一次铺满几万行。 */
export const ROW_LIMIT = 2000;

/** 目录树里的一行：授权目录本身（`path` 为空串）或其中的条目；补出来的上级目录没有 `entry`。 */
export interface RemoteTreeRow {
  readonly key: string;
  readonly root: string;
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  readonly folder: boolean;
  readonly entry: RemoteFileEntry | null;
}

type TreeNode = Omit<RemoteTreeRow, 'depth'>;

/** 父目录键 → 直接子项（目录在前、按名称排序）。 */
export type RemoteTree = ReadonlyMap<string, readonly TreeNode[]>;

export interface RemoteRows {
  readonly rows: readonly RemoteTreeRow[];
  /** 超过 {@link ROW_LIMIT} 没有渲染的行数。 */
  readonly hidden: number;
}

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const byFolderThenName = (a: TreeNode, b: TreeNode): number =>
  Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name);

/** 条目、补出的目录与授权目录共用 `root/path` 作键，与本地索引的键一致。 */
export const rowKey = (root: string, path: string): string => entryKey({ root, path });

/**
 * 按父目录分组。索引被截断或还在分页时，文件的上级目录可能还没到：缺的上级目录补成目录行，
 * 等真正的目录条目到了再替换，不让文件因为父目录缺席而从树上消失。
 */
export function remoteTree(entries: readonly RemoteFileEntry[]): RemoteTree {
  const children = new Map<string, Map<string, TreeNode>>();
  const siblingsOf = (root: string, path: string): Map<string, TreeNode> => {
    const parent = rowKey(root, parentOf(path));
    let siblings = children.get(parent);
    if (!siblings) children.set(parent, (siblings = new Map()));
    return siblings;
  };
  for (const entry of entries) {
    const siblings = siblingsOf(entry.root, entry.path);
    const node = {
      key: rowKey(entry.root, entry.path),
      root: entry.root,
      path: entry.path,
      name: nameOf(entry.path),
      folder: entry.kind === 'directory',
      entry
    };
    siblings.set(entry.path, node);
    for (let path = parentOf(entry.path); path; path = parentOf(path)) {
      const above = siblingsOf(entry.root, path);
      if (above.has(path)) break;
      above.set(path, {
        key: rowKey(entry.root, path),
        root: entry.root,
        path,
        name: nameOf(path),
        folder: true,
        entry: null
      });
    }
  }
  return new Map([...children].map(([parent, nodes]) => [parent, [...nodes.values()].sort(byFolderThenName)]));
}

/** 授权目录作顶层，按展开状态铺开可见的行；超过上限的只计数。 */
export function visibleRows(
  roots: readonly RemoteRoot[],
  tree: RemoteTree,
  expanded: ReadonlySet<string>,
  limit = ROW_LIMIT
): RemoteRows {
  const rows: RemoteTreeRow[] = [];
  let hidden = 0;
  const visit = (node: TreeNode, depth: number): void => {
    if (rows.length < limit) rows.push({ ...node, depth });
    else hidden++;
    if (!node.folder || !expanded.has(node.key)) return;
    for (const child of tree.get(node.key) ?? []) visit(child, depth + 1);
  };
  for (const root of roots)
    visit({ key: rowKey(root.id, ''), root: root.id, path: '', name: root.name, folder: true, entry: null }, 0);
  return { rows, hidden };
}

/** 按文件名过滤（不分大小写），结果平铺、按路径排序；行名保留完整相对路径以便区分同名文件。 */
export function filterRows(entries: readonly RemoteFileEntry[], query: string, limit = ROW_LIMIT): RemoteRows {
  const needle = query.trim().toLocaleLowerCase();
  const matches = entries
    .filter(entry => nameOf(entry.path).toLocaleLowerCase().includes(needle))
    .sort((a, b) => a.root.localeCompare(b.root) || a.path.localeCompare(b.path));
  return {
    rows: matches.slice(0, limit).map(entry => ({
      key: rowKey(entry.root, entry.path),
      root: entry.root,
      path: entry.path,
      name: entry.path,
      depth: 0,
      folder: entry.kind === 'directory',
      entry
    })),
    hidden: Math.max(0, matches.length - limit)
  };
}

/** 远程内复制的候选目标：同一授权目录的顶层与其中每个目录（含补出的上级目录），按路径排序。 */
export function directoriesOf(tree: RemoteTree, root: string): readonly string[] {
  const found: string[] = [''];
  const walk = (parent: string): void => {
    for (const node of tree.get(rowKey(root, parent)) ?? []) {
      if (!node.folder) continue;
      found.push(node.path);
      walk(node.path);
    }
  };
  walk('');
  return found.sort((a, b) => a.localeCompare(b));
}

/** 一行能否读取或复制：普通文件且没有硬链接；符号链接、特殊文件与硬链接文件只显示、不可操作。 */
export const operable = (entry: RemoteFileEntry | null): boolean => entry?.kind === 'file' && !entry.linked;
