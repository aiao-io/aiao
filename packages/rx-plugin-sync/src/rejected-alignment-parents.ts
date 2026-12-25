/**
 * @fileoverview 退回祖先分支上被拒的行时，它在远端的上级可能已经被当前分支删掉：这样的行不退回。
 *
 * @remarks
 * 祖先分支上的变更跟着子分支一起推，被拒之后要在本机退回远端的样子，而本机此刻是子分支的样子。子分支删掉了那一行原来的
 * 上级，退回去外键就不成立，这一轮的回执全都落不了库，以后每次推送都停在这里。
 */
import {
  type EntityType,
  getEntityMetadata,
  parseAiaoRxChangeKey,
  repositoryKey,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { buildDependencyGraph } from './dependency-graph.js';

type Patch = Readonly<Record<string, unknown>>;

/** 要退回的一行，和退回去之后引用的那几行 */
interface Restore {
  readonly key: string;
  readonly row: string;
  readonly parents: readonly { readonly repository: string; readonly id: unknown }[];
}

/** 外键值与主键值在两边的类型可能不同（数字与它的字符串），比的时候都按字符串 */
const rowKeyOf = (repository: string, id: unknown): string => `${repository}:${String(id)}`;

const locate = (key: string): { readonly repository: string; readonly id: unknown } => {
  const [namespace, entity, id] = parseAiaoRxChangeKey(key);
  return { repository: repositoryKey({ namespace, entity }), id };
};

const restoreReader = (entities: readonly EntityType[]): ((key: string, patch: Patch) => Restore) => {
  const graph = buildDependencyGraph(entities.map(entity => getEntityMetadata(entity)));
  return (key, patch) => {
    const { repository, id } = locate(key);
    const parents = (graph.get(repository)?.foreignKeys ?? []).flatMap(({ to, referencedIdProperty }) => {
      const parent = referencedIdProperty === undefined ? undefined : patch[referencedIdProperty];
      return parent === undefined || parent === null ? [] : [{ repository: repositoryKey(to), id: parent }];
    });
    return { key, row: rowKeyOf(repository, id), parents };
  };
};

/** 退回去之后要引用的行里，本地有哪些 */
const localParents = async (
  executor: TransactionExecutor,
  entities: readonly EntityType[],
  restores: readonly Restore[]
): Promise<Set<string>> => {
  const wanted = Map.groupBy(
    restores.flatMap(({ parents }) => parents),
    ({ repository }) => repository
  );
  const found = new Set<string>();
  for (const entity of entities) {
    const { namespace, name } = getEntityMetadata(entity);
    const repository = repositoryKey({ namespace, entity: name });
    const ids = wanted.get(repository)?.map(({ id }) => id);
    if (!ids) continue;
    const rows = await executor
      .getRepository(entity)
      .find({ where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: ids }] } } as never);
    for (const row of rows) found.add(rowKeyOf(repository, (row as { id: unknown }).id));
  }
  return found;
};

/**
 * 从对齐动作里去掉没有上级可挂的行
 *
 * @param executor - 写回执的事务
 * @param entities - 全部实体
 * @param actions - 要写的对齐动作，就地改
 * @param inherited - 祖先分支上被拒的行。当前分支自己的不看：它们的上级是途中才删掉的，下一轮推送就结清
 */
export async function dropOrphanedRestores(
  executor: TransactionExecutor,
  entities: readonly EntityType[],
  { updates, inserts }: SwitchVersionActions,
  inherited: readonly string[]
): Promise<void> {
  if (inherited.length === 0) return;
  const read = restoreReader(entities);
  let restores = inherited.flatMap(key => {
    const patch = (updates.get(key) ?? inserts.get(key))?.patch;
    return patch ? [read(key, patch)] : [];
  });
  const present = await localParents(executor, entities, restores);
  for (const key of inserts.keys()) present.add(read(key, {}).row);

  const isOrphaned = ({ parents }: Restore): boolean =>
    parents.some(({ repository, id }) => !present.has(rowKeyOf(repository, id)));
  // 一行不补回来，挂在它下面的也就没有上级，再看一遍
  for (let orphans = restores.filter(isOrphaned); orphans.length > 0; orphans = restores.filter(isOrphaned)) {
    for (const { key, row } of orphans) {
      updates.delete(key);
      if (inserts.delete(key)) present.delete(row);
    }
    restores = restores.filter(({ key }) => updates.has(key) || inserts.has(key));
  }
}
