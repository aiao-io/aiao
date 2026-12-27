/**
 * @fileoverview 净变化里没变的外键列，什么时候仍要照写。
 *
 * @remarks
 * 下级挂着的号在起点和终点一样，但这一趟里占着这个号的上级改了号或被删掉时，数据库会把下级带走、清空，或不让上级改。
 * 这几列要留在批里，写成终点的值（适配器也靠它认出哪些下级要核对）。
 *
 * 只认这一种：上级没动、号对不上的下级照旧按净变化过滤，拉来的值不会被日志盖掉。两样撞在一起时（日志说下级挂在
 * 要动的号上，表里却是拉来的别的号）以日志为准。
 *
 * 几列合起来的外键，只比得到路径上碰过的那几列，没碰过的不知道是什么值：别的列其实不同、碰过的列恰好一样的上级
 * 也会被认成它的上级，这时同样以日志为准。
 *
 * 下级在这段路径上没有任何日志的不用管：本机触发器把级联改动也记进日志，它要是被带动过就一定有日志。
 *
 * 一趟可能带着几千行，在主线程上算，所以不拿每个下级去比每个上级：下级按外键列的值排好，照上级的值直接取。
 */
import {
  OnDeleteAction,
  OnUpdateAction,
  type AiaoRxChange,
  type EntityMetadata,
  type SwitchVersionActions
} from '@aiao/rx';

type Row = Readonly<Record<string, unknown>>;

/** 按实体名取元数据；实体已经不在这个库里时给 `undefined` */
export type FindSwitchMetadata = (entity: string, namespace: string) => EntityMetadata | undefined;

/** 路径上碰过的一行，在起点上的样子 */
export interface TouchedRow {
  /** 这一行的任意一条变更：认实体与主键 */
  readonly change: AiaoRxChange;
  /** 起点上有这一行 */
  readonly present: boolean;
  /** 起点上的值；只有路径上碰过的字段 */
  readonly values: Row;
}

/** 一条上级一变就牵动下级的外键 */
interface Reference {
  readonly parent: string;
  readonly fields: readonly string[];
  readonly parentFields: readonly string[];
  /** 上级改号时，下级被带动，或上级被下级拦住 */
  readonly onRename: boolean;
  /** 上级删掉时，下级被删掉或清空 */
  readonly onRemove: boolean;
}

const RENAME_ACTIONS: ReadonlySet<unknown> = new Set([
  OnUpdateAction.CASCADE,
  OnUpdateAction.SET_NULL,
  OnUpdateAction.SET_DEFAULT,
  OnUpdateAction.RESTRICT
]);

const REMOVE_ACTIONS: ReadonlySet<unknown> = new Set([
  OnDeleteAction.CASCADE,
  OnDeleteAction.SET_NULL,
  OnDeleteAction.SET_DEFAULT
]);

const referencesOf = (metadata: EntityMetadata): Reference[] => {
  const relations = metadata.foreignKeyRelations.map(relation => ({
    parent: `${relation.mappedNamespace ?? metadata.namespace}:${relation.mappedEntity}`,
    fields: [`${relation.name}Id`],
    parentFields: ['id'],
    onUpdate: relation.onUpdate,
    onDelete: relation.onDelete
  }));
  const foreignKeys = (metadata.foreignKeys ?? []).map(foreignKey => ({
    parent: `${foreignKey.mappedNamespace}:${foreignKey.mappedEntity}`,
    fields: foreignKey.properties,
    parentFields: foreignKey.mappedProperties,
    onUpdate: foreignKey.onUpdate,
    onDelete: foreignKey.onDelete
  }));
  return [...relations, ...foreignKeys].map(({ onUpdate, onDelete, ...reference }) => ({
    ...reference,
    onRename: RENAME_ACTIONS.has(onUpdate),
    onRemove: REMOVE_ACTIONS.has(onDelete)
  }));
};

/** 外键列被净变化去掉的一行 */
interface Child {
  /** 见 `getAiaoRxChangeKey` */
  readonly key: string;
  readonly change: AiaoRxChange;
  /** 起点上的值 */
  readonly values: Row;
  /** 被去掉的列，终点上的值与起点相同 */
  readonly dropped: Row;
}

/** 一条外键，和照上级在起点上的值找挂在它下面的行 */
interface ReferencingRows {
  readonly reference: Reference;
  readonly takeUnder: (parent: Row) => readonly Child[];
}

/** 这一趟动到的上级；`renamed` 是写了哪几列，删掉的不给 */
interface MovedParent {
  readonly key: string;
  readonly renamed?: readonly string[];
}

const tableOf = ({ namespace, entity }: AiaoRxChange): string => `${namespace}:${entity}`;

/** 几列的值合成一个键；类型也算，`1` 与 `'1'` 不是一个号 */
const tupleOf = (row: Row, fields: readonly string[]): string =>
  JSON.stringify(fields.map(field => [typeof row[field], String(row[field])]));

/**
 * 把一条外键上的下级按外键列的值排好，照上级取：两边都知道的几列对得上就算；一列都不知道、或引用是空的不算
 *
 * @remarks
 * 取走的不再给，所以同一批下级不会被每个上级各看一遍。
 */
const takerOf = ({ fields, parentFields }: Reference, children: readonly Child[]): ReferencingRows['takeUnder'] => {
  const knownOf = ({ values }: Child): number[] => [...fields.keys()].filter(at => values[fields[at]] !== undefined);
  const groups = [...Map.groupBy(children, child => knownOf(child).join()).values()].map(sameKnown => ({
    known: knownOf(sameKnown[0]),
    sameKnown,
    /** 拿哪几列比 → 这几列的值 → 下级 */
    sorted: new Map<string, Map<string, Child[]>>()
  }));
  return parent =>
    groups.flatMap(({ known, sameKnown, sorted }) => {
      const shared = known.filter(at => parent[parentFields[at]] !== undefined);
      if (shared.length === 0 || shared.some(at => parent[parentFields[at]] === null)) return [];
      const own = shared.map(at => fields[at]);
      const byTuple = sorted.get(own.join()) ?? Map.groupBy(sameKnown, ({ values }) => tupleOf(values, own));
      sorted.set(own.join(), byTuple);
      const tuple = tupleOf(
        parent,
        shared.map(at => parentFields[at])
      );
      const under = byTuple.get(tuple) ?? [];
      byTuple.delete(tuple);
      return under;
    });
};

/** 有列被净变化去掉的行 */
const childrenOf = (
  { inserts, updates }: SwitchVersionActions,
  net: SwitchVersionActions,
  rows: ReadonlyMap<string, TouchedRow>
): Child[] =>
  [...rows].flatMap(([key, { change, present, values }]) => {
    const touched = (inserts.get(key) ?? updates.get(key))?.patch;
    // 整行删掉或整行写入的没有丢掉的列
    if (!touched || !present || net.deletes.has(key) || net.inserts.has(key)) return [];
    const written = net.updates.get(key)?.patch ?? {};
    const dropped = Object.entries(touched).filter(([field]) => !Object.hasOwn(written, field));
    return dropped.length === 0 ? [] : [{ key, change, values, dropped: Object.fromEntries(dropped) }];
  });

/** 上级的表 → 引用它的外键 */
const referencingRowsOf = (
  children: readonly Child[],
  findMetadata: FindSwitchMetadata
): ReadonlyMap<string, readonly ReferencingRows[]> => {
  const found = [...Map.groupBy(children, ({ change }) => tableOf(change)).values()].flatMap(sameTable => {
    const { entity, namespace } = sameTable[0].change;
    const metadata = findMetadata(entity, namespace);
    if (!metadata) return [];
    return referencesOf(metadata).map(reference => {
      const affected = sameTable.filter(({ dropped }) => reference.fields.some(field => Object.hasOwn(dropped, field)));
      return { reference, takeUnder: takerOf(reference, affected) };
    });
  });
  return Map.groupBy(found, ({ reference }) => reference.parent);
};

/** 上级这样动，会不会牵动照这条外键挂着的下级 */
const isDisturbing = ({ renamed }: MovedParent, { onRemove, onRename, parentFields }: Reference): boolean =>
  renamed ? onRename && parentFields.some(field => renamed.includes(field)) : onRemove;

/** 把一条外键上被去掉的列放回修改里；交回放回了哪几列 */
const keepFields = (net: SwitchVersionActions, { key, dropped }: Child, { fields }: Reference): string[] => {
  const update = net.updates.get(key);
  const kept = fields.filter(
    field => Object.hasOwn(dropped, field) && !(update && Object.hasOwn(update.patch!, field))
  );
  const values = Object.fromEntries(kept.map(field => [field, dropped[field]]));
  net.updates.set(key, {
    patch: { ...update?.patch, ...values },
    inversePatch: { ...update?.inversePatch, ...values }
  });
  return kept;
};

/**
 * 把会被上级牵连的外键列放回净变化里，见本文件说明。
 *
 * @param actions - 去掉没变的部分之前的增删改
 * @param net - 净变化；就地补列
 * @param rows - 路径上碰过的行在起点上的样子
 * @param findMetadata - 取实体元数据
 *
 * @remarks
 * 放回去的下级自己也可能是别人的上级（它的号随这几列一起被带动），所以接在后面也当成上级看一遍，看完为止。
 *
 * @internal
 */
export const keep_disturbed_references = (
  actions: SwitchVersionActions,
  net: SwitchVersionActions,
  rows: ReadonlyMap<string, TouchedRow>,
  findMetadata: FindSwitchMetadata
): void => {
  const referencing = referencingRowsOf(childrenOf(actions, net, rows), findMetadata);
  const moved: MovedParent[] = [
    ...[...net.deletes.keys()].map(key => ({ key })),
    ...[...net.updates].map(([key, { patch }]) => ({ key, renamed: Object.keys(patch!) }))
  ];
  // 数组一边遍历一边追加
  for (const parent of moved) {
    const { change, values } = rows.get(parent.key)!;
    const under = (referencing.get(tableOf(change)) ?? [])
      .filter(({ reference }) => isDisturbing(parent, reference))
      .flatMap(({ reference, takeUnder }) =>
        takeUnder({ id: change.entityId, ...values }).map(child => ({ child, reference }))
      );
    for (const { child, reference } of under) {
      const renamed = keepFields(net, child, reference);
      if (renamed.length > 0) moved.push({ key: child.key, renamed });
    }
  }
};
