/**
 * @fileoverview 合并过去的行，上级在不在：目标上已经退掉的新行要不要一起带，带不了的那几行不合。
 *
 * @remarks
 * 两种本地库都到提交时才检查外键，一行的上级不在，整次合并就都失败，不相干的行也合不进来。所以先算好：
 * 照合完之后的样子，一行引用的上级，目标上没有、这次也不带，这一行和挂在它下面的就都不合，其余照常。
 *
 * 只在牵涉到目标上已经退掉的行时才算；别的合并照旧由外键约束拦下。看不出来的：几列一起、又不含主键的外键。
 */
import {
  type AiaoRx,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type EntityMetadata,
  type EntityType,
  getAiaoRxChangeKey,
  getAiaoRxEntityIdentityKey,
  type LocalAiaoRxAdapter,
  parseAiaoRxChangeKey,
  PropertyType
} from '@aiao/rx';
import { get_switch_version_actions, type SwitchBranchActionReaders } from './switch-branch-actions.js';
import type { ChangeInTableSet } from './table-set-scope.js';

type Patch = Readonly<Record<string, unknown>>;

/** 合并与合并预览要读的 */
export interface MergeReaders extends SwitchBranchActionReaders {
  /** 按实体名查元数据，认外键用；没有注册的实体为 `undefined` */
  readonly findMetadata: (entity: string, namespace: string) => EntityMetadata | undefined;
  /**
   * 目标那套表里，这几个主键里有哪些
   *
   * @remarks
   * 拉取删掉的行不进变更日志，只看日志不知道它已经没了。交回主键的字符串。
   */
  readonly findPresent: (entity: EntityMetadata, ids: readonly AiaoRxEntityId[]) => Promise<ReadonlySet<string>>;
}

/** 合并要搬的 */
export interface MergeSource {
  /** 整行带过去的新行，写成新建；彼此引用，要一次写完 */
  readonly restored: AiaoRxChange[];
  /** 源分支自己的变更，按变更号升序 */
  readonly changes: AiaoRxChange[];
  /** 缺上级、不合的 */
  readonly left: LeftRows;
}

/** 缺上级、不合的行 */
export interface LeftRows {
  /** 本来要搬的变更 */
  readonly changes: readonly AiaoRxChange[];
  /** 行 → 哪几个外键字段的上级不在，键见 `getAiaoRxChangeKey` */
  readonly fields: ReadonlyMap<string, readonly string[]>;
}

/** 一次查询最多问几个主键 */
const PRESENT_CHUNK = 500;

/** 从本地适配器读 {@link MergeReaders} */
export const merge_readers = (
  rx: Pick<AiaoRx, 'schemaManager'>,
  { adapter, ...repositories }: SwitchBranchActionReaders & { readonly adapter: LocalAiaoRxAdapter }
): MergeReaders => ({
  ...repositories,
  findMetadata: (entity, namespace) => rx.schemaManager.getEntityMetadata(entity, namespace),
  findPresent: async ({ name, namespace, propertyMap }, ids) => {
    const repository = adapter.getRepository(rx.schemaManager.getEntityType<EntityType>(name, namespace)!);
    const isBigint = propertyMap.get('id')?.type === PropertyType.bigint;
    const present = new Set<string>();
    for (let start = 0; start < ids.length; start += PRESENT_CHUNK) {
      const value = ids.slice(start, start + PRESENT_CHUNK).map(id => (isBigint ? BigInt(id) : id));
      const where = { combinator: 'and', rules: [{ field: 'id', operator: 'in', value }] };
      for (const row of await repository.find({ where, limit: value.length } as never)) {
        present.add(String((row as { readonly id: unknown }).id));
      }
    }
    return present;
  }
});

/** 一次引用：哪个字段，指向哪一行 */
interface Reference {
  readonly field: string;
  readonly to: string;
}

/** 一次写入引用了哪几行，键见 `getAiaoRxChangeKey`；几列一起的外键里没有主键的认不出 */
const referencesOf = (key: string, patch: Patch, { findMetadata }: MergeReaders): Reference[] => {
  const [namespace, entity] = parseAiaoRxChangeKey(key);
  const metadata = findMetadata(entity, namespace);
  if (!metadata) return [];
  const single = [...metadata.foreignKeyRelationMap].map(([field, relation]) => ({ ...relation, field }));
  const composite = metadata.foreignKeys.flatMap(foreignKey => {
    const field = foreignKey.properties[foreignKey.mappedProperties.indexOf('id')];
    return field === undefined ? [] : [{ ...foreignKey, field }];
  });
  return [...single, ...composite].flatMap(({ field, mappedEntity, mappedNamespace }) => {
    const id = patch[field] as AiaoRxEntityId | null | undefined;
    if (id == null) return [];
    return [{ field, to: `${mappedNamespace || namespace}:${mappedEntity}:${getAiaoRxEntityIdentityKey(id)}` }];
  });
};

/** 这几行里目标上有的 */
const present_among = async (readers: MergeReaders, keys: ReadonlySet<string>): Promise<ReadonlySet<string>> => {
  const present = new Set<string>();
  const asked = [...keys].map(key => ({ key, ref: parseAiaoRxChangeKey(key) }));
  for (const rows of Map.groupBy(asked, ({ ref: [namespace, entity] }) => `${namespace}:${entity}`).values()) {
    const [namespace, entity] = rows[0].ref;
    const found = await readers.findPresent(
      readers.findMetadata(entity, namespace)!,
      rows.map(({ ref }) => ref[2])
    );
    for (const { key, ref } of rows) if (found.has(String(ref[2]))) present.add(key);
  }
  return present;
};

/** 一次合并要落的行，照合完之后的样子 */
class Placement {
  readonly #readers: MergeReaders;
  /** 源分支上这次新建的 */
  readonly #created: ReadonlySet<string>;
  /** 源分支写过的行，合完之后写成什么 */
  readonly #written: ReadonlyMap<string, Patch>;
  /** 可以整行带过去的 */
  readonly #carriable: ReadonlyMap<string, AiaoRxChange>;
  /** 目标上已经退掉的 */
  readonly #dropped: ReadonlySet<string>;

  /** 牵涉到目标上已经退掉的行 */
  get isAffected(): boolean {
    return [...this.#written].some(
      ([key, patch]) => this.#dropped.has(key) || this.#referencesOf(key, patch).some(({ to }) => this.#dropped.has(to))
    );
  }

  constructor(
    readers: MergeReaders,
    changes: AiaoRxChange[],
    dropped: ReadonlyMap<string, AiaoRxChange | null>,
    inTableSet: ChangeInTableSet
  ) {
    const { updates, inserts } = get_switch_version_actions(changes, true);
    this.#readers = readers;
    this.#created = new Set(inserts.keys());
    this.#written = new Map([...updates, ...inserts].map(([key, { patch }]) => [key, patch as Patch]));
    this.#dropped = new Set(dropped.keys());
    this.#carriable = new Map(
      [...dropped].flatMap(([key, row]) => (row && inTableSet(row.namespace, row.entity) ? [[key, row] as const] : []))
    );
  }

  /** 除了这几行，其余的要带哪几行过去；上级的上级也找全 */
  carriedWithout(left: ReadonlyMap<string, unknown>): ReadonlyMap<string, AiaoRxChange> {
    const carried = new Map<string, AiaoRxChange>();
    const needed = new Set<string>();
    for (const [key, patch] of this.#written) {
      if (left.has(key)) continue;
      needed.add(key);
      for (const { to } of this.#referencesOf(key, patch)) needed.add(to);
    }
    // Set 一边遍历一边追加
    for (const key of needed) {
      const row = this.#carriable.get(key);
      if (!row || this.#created.has(key) || left.has(key)) continue;
      carried.set(key, row);
      for (const { to } of this.#referencesOf(key, this.#finalOf(key, row))) needed.add(to);
    }
    return carried;
  }

  /** 上级不在的行 → 哪几个字段；挂在这些行下面的也在内 */
  async withoutParent(): Promise<ReadonlyMap<string, readonly string[]>> {
    const carried = this.carriedWithout(new Map());
    const isNew = (key: string): boolean => this.#created.has(key) || carried.has(key);
    const rows = [
      ...[...this.#written].filter(([key]) => !carried.has(key)),
      ...[...carried].map(([key, row]) => [key, this.#finalOf(key, row)] as const)
    ].map(([key, values]) => ({ key, references: this.#referencesOf(key, values) }));
    const elsewhere = new Set(
      rows.flatMap(({ references }) => references.map(({ to }) => to)).filter(to => !isNew(to))
    );
    const present = await present_among(this.#readers, elsewhere);
    const left = new Map<string, readonly string[]>();
    const missingOf = (references: readonly Reference[]): string[] =>
      references.filter(({ to }) => (isNew(to) ? left.has(to) : !present.has(to))).map(({ field }) => field);
    for (let found = true; found;) {
      const more = rows.filter(({ key, references }) => !left.has(key) && missingOf(references).length > 0);
      for (const { key, references } of more) left.set(key, missingOf(references));
      found = more.length > 0;
    }
    return left;
  }

  /** 带过去的一行，合完之后的样子 */
  #finalOf(key: string, { patch }: AiaoRxChange): Patch {
    return { ...patch, ...this.#written.get(key) };
  }

  #referencesOf(key: string, patch: Patch): Reference[] {
    return referencesOf(key, patch, this.#readers);
  }
}

/**
 * 要一起带过去的行，和缺上级、不合的行
 *
 * @param readers - 见 {@link MergeReaders}
 * @param changes - 源分支自己的变更，按变更号升序
 * @param dropped - 目标上被拒之后退掉的行 → 整行带过去的那一条，不能带的为 `null`
 * @param inTableSet - 只带落在目标那套表里的，见 `table_set_scope`
 */
export const place_rows = async (
  readers: MergeReaders,
  changes: AiaoRxChange[],
  dropped: ReadonlyMap<string, AiaoRxChange | null>,
  inTableSet: ChangeInTableSet
): Promise<MergeSource> => {
  const placement = new Placement(readers, changes, dropped, inTableSet);
  if (!placement.isAffected) return { restored: [], changes, left: { changes: [], fields: new Map() } };
  const fields = await placement.withoutParent();
  const isLeft = (change: AiaoRxChange): boolean => fields.has(getAiaoRxChangeKey(change));
  const everyRow = [...placement.carriedWithout(new Map()).values()];
  return {
    restored: [...placement.carriedWithout(fields).values()],
    changes: changes.filter(change => !isLeft(change)),
    left: { changes: [...everyRow, ...changes].filter(isLeft), fields }
  };
};
