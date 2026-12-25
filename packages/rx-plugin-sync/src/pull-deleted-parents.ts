/**
 * @packageDocumentation
 * 拉取时，外键指向的父行已经在远端删掉：照着远端把外键置空。
 *
 * @remarks
 * 可空外键的删除动作默认是 `SET NULL`。远端删父行时数据库顺手把子行的外键置空，日志里只有父行那条 `DELETE`，
 * 没有子行的这一笔。照日志重放，子行的外键就指向一个已经删掉的父行：外键检查失败、整个事务回滚，
 * 水位不动，之后每次拉取都停在同一个地方。
 *
 * 两处依据，都不猜：
 *
 * - 同一批里就有父行的删除，而且排在子行这条变更之后；
 * - 父行不在本地、也不在这一批里（删除在更早的一次拉取里已经落库）：读远端现在的子行，它确实不再指着这个父行。
 *   远端仍指着它，说明父行还在、只是本地没有，原样交回，让提交如实撞外键。
 */
import {
  AiaoRxChange,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  OnDeleteAction,
  repositoryKey,
  type AiaoRxAdapterLocalBase,
  type AiaoRxAdapterRemoteBase,
  type EntityType,
  type RemoteChange,
  type RepositoryIdentifier
} from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { foreignKeysTo, REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { localIdCandidates } from './entity-id-candidates.js';
import type { LocalRowReader } from './pull-departures.js';
import { selectForeignChanges } from './pull-round.js';
import type { SyncManager } from './SyncManager.js';

type Row = Readonly<Record<string, unknown>>;

/** {@link settleDeletedParents} 需要的本地与远端读 */
export interface DeletedParentSource {
  /** 本实例的全部实体 */
  readonly entities: readonly EntityType[];
  /** 本地仓库的读取口 */
  readonly read: LocalRowReader;
  /** 其中别人推的 */
  readonly selectForeign: (changes: RemoteChange[]) => Promise<RemoteChange[]>;
  /** 远端业务表里这些行现在的样子；没有的不在结果里 */
  readonly remoteRows: (repository: RepositoryIdentifier, ids: string[]) => Promise<Row[]>;
}

/** 一条删父行时会被置空的外键 */
interface NullableReference {
  /** 持有外键的仓库键 */
  readonly from: string;
  readonly Parent: EntityType;
  /** 父行的仓库键 */
  readonly to: string;
  /** 本侧的全部外键属性：复合外键整组一起置空 */
  readonly properties: readonly string[];
  /** 其中存着父行 id 的那个 */
  readonly idProperty: string;
}

/** 一条变更里指着父行的一处 */
interface Pointer {
  readonly change: RemoteChange;
  readonly reference: NullableReference;
  readonly parentId: string;
}

const repositoryOf = (EntityClass: EntityType): RepositoryIdentifier => {
  const { namespace, name } = getEntityMetadata(EntityClass);
  return { namespace, entity: name };
};

const rowKey = (repository: string, id: unknown): string => `${repository}#${String(id)}`;

/** 引用了父行别的唯一列、没有引用 `id` 的复合外键认不出是哪一行，不在其中 */
const nullableReferences = (entities: readonly EntityType[]): NullableReference[] =>
  entities.flatMap(Parent => {
    const target = repositoryOf(Parent);
    return foreignKeysTo(entities, target, action => action === OnDeleteAction.SET_NULL).flatMap(
      ({ repository, properties, mappedProperties }) => {
        const idProperty = properties[mappedProperties.indexOf('id')];
        if (idProperty === undefined) return [];
        return [{ from: repositoryKey(repository), Parent, to: repositoryKey(target), properties, idProperty }];
      }
    );
  });

const pointersOf = (changes: readonly RemoteChange[], references: readonly NullableReference[]): Pointer[] =>
  changes.flatMap(change => {
    if (change.type === 'DELETE') return [];
    const from = repositoryKey(change);
    return references.flatMap(reference => {
      const parentId = (change.patch as Row | null)?.[reference.idProperty];
      return reference.from === from && parentId != null ? [{ change, reference, parentId: String(parentId) }] : [];
    });
  });

const chunked = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / REFERENCE_QUERY_CHUNK) }, (_, index) =>
    items.slice(index * REFERENCE_QUERY_CHUNK, (index + 1) * REFERENCE_QUERY_CHUNK)
  );

const parentKey = ({ reference, parentId }: Pointer): string => rowKey(reference.to, parentId);

/** 父行不在本地的那些 */
async function withoutLocalParent(read: LocalRowReader, pointers: readonly Pointer[]): Promise<Pointer[]> {
  const parents = new Map(pointers.map(pointer => [pointer.reference.to, pointer.reference.Parent]));
  const local = new Set<string>();
  for (const [to, Parent] of parents) {
    const ids = new Set(pointers.flatMap(({ reference, parentId }) => (reference.to === to ? [parentId] : [])));
    for (const value of chunked([...ids].flatMap(localIdCandidates))) {
      const rows = await read(Parent).find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value }] }
      });
      for (const row of rows) local.add(rowKey(to, Reflect.get(row, 'id')));
    }
  }
  return pointers.filter(pointer => !local.has(parentKey(pointer)));
}

/** 远端现在已经不指着这个父行的那些；远端业务表只有 main 的数据，别的分支上的变更不拿它判 */
async function abandonedRemotely(source: DeletedParentSource, pointers: readonly Pointer[]): Promise<Pointer[]> {
  const onMain = pointers.filter(({ change }) => (change.branchId ?? MAIN_BRANCH_ID) === MAIN_BRANCH_ID);
  const children = new Map(onMain.map(({ change }) => [repositoryKey(change), change]));
  const current = new Map<string, Row>();
  for (const [from, { namespace, entity }] of children) {
    const ids = onMain.flatMap(({ change }) => (repositoryKey(change) === from ? [String(change.entityId)] : []));
    const rows = await source.remoteRows({ namespace, entity }, [...new Set(ids)]);
    for (const row of rows) current.set(rowKey(from, row['id']), row);
  }
  return onMain.filter(({ change, reference: { from, idProperty }, parentId }) => {
    const row = current.get(rowKey(from, change.entityId));
    // 子行自己也没了：它的删除在日志后面，这里的外键只是个中间值
    return !row || (idProperty in row && String(row[idProperty]) !== parentId);
  });
}

/**
 * 找出外键要跟着远端置空的变更
 *
 * @param source - 本地与远端读
 * @param changes - 这一批远端变更，可以跨仓库
 * @returns 把一条变更换成置空之后的；不用改的原样交回
 *
 * @remarks
 * 只读，不写库。没有变更指着缺失的父行时，不向远端多要一次。
 */
export async function settleDeletedParents(
  source: DeletedParentSource,
  changes: readonly RemoteChange[]
): Promise<(change: RemoteChange) => RemoteChange> {
  const pointers = pointersOf(changes, nullableReferences(source.entities));
  if (pointers.length === 0) return change => change;

  const deletedAt = new Map<string, number>();
  // 本机推的删除不看：分出来之后在祖先分支上删的，当前分支里父行还在；真删掉了的，下面会发现父行不在本地
  const deletes = await source.selectForeign(changes.filter(change => change.type === 'DELETE'));
  for (const change of deletes) {
    const key = rowKey(repositoryKey(change), change.entityId);
    deletedAt.set(key, Math.max(change.id, deletedAt.get(key) ?? 0));
  }
  const arriving = new Set(
    changes.flatMap(change => (change.type === 'INSERT' ? [rowKey(repositoryKey(change), change.entityId)] : []))
  );
  const deletedLater = (pointer: Pointer): boolean => (deletedAt.get(parentKey(pointer)) ?? 0) > pointer.change.id;

  const unexplained = pointers.filter(pointer => !deletedLater(pointer) && !arriving.has(parentKey(pointer)));
  const missing = await withoutLocalParent(source.read, unexplained);
  const abandoned = missing.length > 0 ? await abandonedRemotely(source, missing) : [];

  const emptied = new Map<RemoteChange, string[]>();
  for (const { change, reference } of [...pointers.filter(deletedLater), ...abandoned]) {
    emptied.set(change, [...(emptied.get(change) ?? []), ...reference.properties]);
  }
  return change => {
    const properties = emptied.get(change);
    if (!properties) return change;
    const patch = { ...change.patch, ...Object.fromEntries(properties.map(property => [property, null])) };
    return { ...change, patch } as RemoteChange;
  };
}

/**
 * 按当前实例接好 {@link DeletedParentSource}
 *
 * @param sm - 同步管理器
 * @param localAdapter - 本地适配器，不在事务里
 * @param remoteAdapter - 远端适配器
 */
export const deletedParentSource = (
  sm: SyncManager,
  localAdapter: AiaoRxAdapterLocalBase,
  remoteAdapter: AiaoRxAdapterRemoteBase
): DeletedParentSource => ({
  entities: sm.rx.config.entities,
  read: EntityClass => localAdapter.getRepository(EntityClass),
  selectForeign: changes =>
    selectForeignChanges(localAdapter.getRepository(AiaoRxChange), changes, sm.rx.context.clientId),
  remoteRows: ({ namespace, entity }, ids) =>
    firstValueFrom(remoteAdapter.findByIds<Row>(`${namespace}:${entity}`, ids))
});
