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
 * - 父行落库之后不会在本地（删除在更早的一次拉取里已经落库，或者在同一批里、排在子行这条变更之前）：
 *   读远端现在的子行，它确实不再指着这个父行；或者子行后来自己也删了，日志里看得到那条删除。
 *
 * 其余的原样交回，让提交如实撞外键：远端仍指着它，说明父行还在、只是本地没有；子行读不到、也看不到它的删除，
 * 可能只是没有读权限。
 *
 * 只管单列外键。复合外键整组置空会把租户那样的列也带空，哪几列可空、远端实际置空了哪几列这里不知道，照旧交回。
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
  /** 远端日志里这个仓库在 main 上、某个 id 之后的下一页，按 id 递增，不带行级过滤条件；到头了是空的 */
  readonly logAfter: (repository: RepositoryIdentifier, sinceId: number) => Promise<RemoteChange[]>;
}

/** 往后翻日志时一页多少条 */
const LOG_PAGE_SIZE = 1000;

/** 一条删父行时会被置空的外键 */
interface NullableReference {
  /** 持有外键的仓库键 */
  readonly from: string;
  readonly Parent: EntityType;
  /** 父行的仓库键 */
  readonly to: string;
  /** 本侧的外键属性 */
  readonly property: string;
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

/** 只有单列、指着父行 `id` 的外键 */
const nullableReferences = (entities: readonly EntityType[]): NullableReference[] =>
  entities.flatMap(Parent => {
    const target = repositoryOf(Parent);
    return foreignKeysTo(entities, target, action => action === OnDeleteAction.SET_NULL).flatMap(
      ({ repository, properties, mappedProperties }) => {
        if (properties.length !== 1 || mappedProperties[0] !== 'id') return [];
        return [{ from: repositoryKey(repository), Parent, to: repositoryKey(target), property: properties[0] }];
      }
    );
  });

const pointersOf = (changes: readonly RemoteChange[], references: readonly NullableReference[]): Pointer[] =>
  changes.flatMap(change => {
    if (change.type === 'DELETE') return [];
    const from = repositoryKey(change);
    return references.flatMap(reference => {
      const parentId = (change.patch as Row | null)?.[reference.property];
      return reference.from === from && parentId != null ? [{ change, reference, parentId: String(parentId) }] : [];
    });
  });

const chunked = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / REFERENCE_QUERY_CHUNK) }, (_, index) =>
    items.slice(index * REFERENCE_QUERY_CHUNK, (index + 1) * REFERENCE_QUERY_CHUNK)
  );

const parentKey = ({ reference, parentId }: Pointer): string => rowKey(reference.to, parentId);

/** 每一行最后一次出现在哪个远端 id 上 */
const latestOf = (changes: readonly RemoteChange[]): ReadonlyMap<string, number> => {
  const latest = new Map<string, number>();
  for (const change of changes) {
    const key = rowKey(repositoryKey(change), change.entityId);
    latest.set(key, Math.max(change.id, latest.get(key) ?? 0));
  }
  return latest;
};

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

/** 这些变更里，日志后面看得到那一行自己的删除的；都属于同一个仓库 */
async function deletedAfterwards(
  source: DeletedParentSource,
  changes: readonly RemoteChange[]
): Promise<ReadonlySet<RemoteChange>> {
  const deleted = new Set<RemoteChange>();
  const waiting = new Set(changes);
  let sinceId = changes.reduce((min, { id }) => Math.min(min, id), Infinity);
  while (waiting.size > 0) {
    const page = await source.logAfter(changes[0], sinceId);
    if (page.length === 0) break;
    const deletedAt = new Map(
      page.flatMap(({ type, entityId, id }) => (type === 'DELETE' ? [[String(entityId), id]] : []))
    );
    for (const change of waiting) {
      if ((deletedAt.get(String(change.entityId)) ?? 0) <= change.id) continue;
      deleted.add(change);
      waiting.delete(change);
    }
    sinceId = page[page.length - 1].id;
  }
  return deleted;
}

/** 远端现在已经不指着这个父行的那些；远端业务表只有 main 的数据，别的分支上的变更不拿它判 */
async function abandonedRemotely(source: DeletedParentSource, pointers: readonly Pointer[]): Promise<Pointer[]> {
  const onMain = pointers.filter(({ change }) => (change.branchId ?? MAIN_BRANCH_ID) === MAIN_BRANCH_ID);
  const children = new Map(onMain.map(({ change }) => [repositoryKey(change), change]));
  const current = new Map<string, Row>();
  /** 子行自己后来也删了：这里的外键只是个中间值 */
  const gone = new Set<RemoteChange>();
  for (const [from, { namespace, entity }] of children) {
    const changes = onMain.flatMap(({ change }) => (repositoryKey(change) === from ? [change] : []));
    const ids = new Set(changes.map(({ entityId }) => String(entityId)));
    const rows = await source.remoteRows({ namespace, entity }, [...ids]);
    for (const row of rows) current.set(rowKey(from, row['id']), row);
    const unread = changes.filter(({ entityId }) => !current.has(rowKey(from, entityId)));
    if (unread.length === 0) continue;
    for (const change of await deletedAfterwards(source, unread)) gone.add(change);
  }
  return onMain.filter(({ change, reference: { from, property }, parentId }) => {
    const row = current.get(rowKey(from, change.entityId));
    return row ? property in row && String(row[property]) !== parentId : gone.has(change);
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

  // 本机推的删除不看：分出来之后在祖先分支上删的，当前分支里父行还在；真删掉了的，下面会发现父行不在本地
  const deletes = changes.filter(change => change.type === 'DELETE');
  const deletedAt = latestOf(await source.selectForeign(deletes));
  // 判断父行会不会到，本机推的删除也算：本机建了又删的，这一批里两条都在，它不会再到
  const removedAt = latestOf(deletes);
  const insertedAt = latestOf(changes.filter(change => change.type === 'INSERT'));
  const deletedLater = (pointer: Pointer): boolean => (deletedAt.get(parentKey(pointer)) ?? 0) > pointer.change.id;

  const unexplained = Map.groupBy(
    pointers.filter(pointer => !deletedLater(pointer)),
    (pointer): 'arriving' | 'leaving' | 'elsewhere' => {
      const key = parentKey(pointer);
      if ((insertedAt.get(key) ?? 0) > (removedAt.get(key) ?? 0)) return 'arriving';
      return deletedAt.has(key) ? 'leaving' : 'elsewhere';
    }
  );
  // 推送先推删除再推新建，所以删父行可以排在子行指过去之前：这一批落库之前父行还在本地，落库之后就没有了
  const missing = [
    ...(unexplained.get('leaving') ?? []),
    ...(await withoutLocalParent(source.read, unexplained.get('elsewhere') ?? []))
  ];
  const abandoned = missing.length > 0 ? await abandonedRemotely(source, missing) : [];

  const emptied = new Map<RemoteChange, string[]>();
  for (const { change, reference } of [...pointers.filter(deletedLater), ...abandoned]) {
    emptied.set(change, [...(emptied.get(change) ?? []), reference.property]);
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
    firstValueFrom(remoteAdapter.findByIds<Row>(`${namespace}:${entity}`, ids)),
  logAfter: ({ namespace, entity }, sinceId) =>
    remoteAdapter.pullChanges(sinceId, LOG_PAGE_SIZE, [`${namespace}:${entity}`], undefined, MAIN_BRANCH_ID)
});
