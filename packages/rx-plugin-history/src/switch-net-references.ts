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
 */
import {
  getAiaoRxChangeKey,
  OnDeleteAction,
  OnUpdateAction,
  type AiaoRxChange,
  type EntityMetadata,
  type SwitchVersionActions
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';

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

/** 起点上下级是不是挂在这一行下面：知道值的几列都对得上；一列都不知道、或引用是空的不算 */
const isUnder = (child: Row, parent: Row, { fields, parentFields }: Reference): boolean => {
  const known = fields
    .map((field, index) => [child[field], parent[parentFields[index]]] as const)
    .filter(([own, upper]) => own !== undefined && upper !== undefined);
  return known.length > 0 && known.every(([own, upper]) => own !== null && isEqual(own, upper));
};

/** 这一批里有没有哪个上级，让起点上挂在它下面的这一行受牵连 */
const isDisturbed = (
  child: Row,
  reference: Reference,
  net: SwitchVersionActions,
  rows: ReadonlyMap<string, TouchedRow>
): boolean => {
  const isParent = (key: string): boolean => {
    const { change, values } = rows.get(key)!;
    if (`${change.namespace}:${change.entity}` !== reference.parent) return false;
    return isUnder(child, { id: change.entityId, ...values }, reference);
  };
  const renamed = [...net.updates].filter(([, { patch }]) =>
    reference.parentFields.some(field => Object.hasOwn(patch!, field))
  );
  return (
    (reference.onRemove && [...net.deletes.keys()].some(isParent)) ||
    (reference.onRename && renamed.some(([key]) => isParent(key)))
  );
};

/** 这一行被净变化去掉、又要留下的外键列 */
const keptFieldsOf = (
  { change, values }: TouchedRow,
  touched: Row,
  net: SwitchVersionActions,
  rows: ReadonlyMap<string, TouchedRow>,
  findMetadata: FindSwitchMetadata
): string[] => {
  const written = net.updates.get(getAiaoRxChangeKey(change))?.patch ?? {};
  const isDropped = (field: string): boolean => Object.hasOwn(touched, field) && !Object.hasOwn(written, field);
  if (!Object.keys(touched).some(isDropped)) return [];
  const metadata = findMetadata(change.entity, change.namespace);
  if (!metadata) return [];
  return referencesOf(metadata)
    .filter(reference => reference.fields.some(isDropped) && isDisturbed(values, reference, net, rows))
    .flatMap(({ fields }) => fields.filter(isDropped));
};

/** 把这几列照终点的值（与起点相同）放回修改里 */
const keepFields = (net: SwitchVersionActions, key: string, touched: Row, fields: readonly string[]): void => {
  const kept = Object.fromEntries(fields.map(field => [field, touched[field]]));
  const update = net.updates.get(key);
  net.updates.set(key, {
    patch: { ...update?.patch, ...kept },
    inversePatch: { ...update?.inversePatch, ...kept }
  });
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
 * 放回去的下级自己也可能是别人的上级（它的号随这几列一起被带动），所以做到没有新增为止。
 *
 * @internal
 */
export const keep_disturbed_references = (
  actions: SwitchVersionActions,
  net: SwitchVersionActions,
  rows: ReadonlyMap<string, TouchedRow>,
  findMetadata: FindSwitchMetadata
): void => {
  let isGrowing = true;
  while (isGrowing) {
    isGrowing = false;
    for (const [key, row] of rows) {
      const touched = (actions.inserts.get(key) ?? actions.updates.get(key))?.patch as Row | undefined;
      // 整行删掉或整行写入的没有丢掉的列
      if (!touched || !row.present || net.deletes.has(key) || net.inserts.has(key)) continue;
      const fields = keptFieldsOf(row, touched, net, rows, findMetadata);
      if (fields.length === 0) continue;
      keepFields(net, key, touched, fields);
      isGrowing = true;
    }
  }
};
