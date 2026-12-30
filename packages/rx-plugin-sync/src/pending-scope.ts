/**
 * @packageDocumentation
 * 拉取的事务里，合并没推的改动要用到的：实体之间的外键、库里的业务行、这一批落库之后的样子。
 *
 * @remarks
 * 外键可以有几列，也可以不指着 `id`：有一列是空的就没有指着谁，其余按 `mappedProperties` 的值找父行。
 */
import {
  getEntityMetadata,
  getSyncCapability,
  getSyncType,
  OnDeleteAction,
  type AiaoRx,
  type AiaoRxChange,
  type Conflict,
  type EntityType,
  type RemoteChange,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { foreignKeysTo, type ReferencingForeignKey } from './bucket-cleanup-references.js';
import type { OwnChangeReach } from './pending-branches.js';
import type { ContestedRow } from './pending-echoes.js';
import type { HeldEdits } from './pending-held.js';
import { OwnChanges, type PullTransaction } from './pending-log.js';
import type { Row } from './pending-merge.js';
import { PulledRows, StoredRows, valuesLookup, type RowLookup } from './pending-rows.js';
import { rowKey } from './pull-cycle.js';
import { repositoryOf } from './pull-deleted-parents.js';

/** 一个实体的一条外键 */
export interface Pointer {
  readonly Child: EntityType;
  readonly Parent: EntityType;
  /** 本侧的外键属性 */
  readonly properties: readonly string[];
  /** 父行上对应的属性 */
  readonly mappedProperties: readonly string[];
  readonly onDelete: string | undefined;
  /** 按指着的那几列找父行 */
  readonly lookup: RowLookup;
}

/** 指着 `Parent` 的一条外键 */
export const pointerTo = (
  Parent: EntityType,
  { EntityType: Child, properties, mappedProperties, onDelete }: ReferencingForeignKey
): Pointer => ({ Child, Parent, properties, mappedProperties, onDelete, lookup: valuesLookup(mappedProperties) });

/** 某个实体的一行 */
export interface EntityRow {
  readonly EntityClass: EntityType;
  readonly row: Row;
}

/** 重新建到远端的一行 */
export interface RecreatedRow extends EntityRow {
  /** 补记在哪条分支上 */
  readonly branchId: string;
}

/** 一行在哪：整数主键在远端的日志里可能是字符串，这里当成同一行 */
export const rowKeyOf = (EntityClass: EntityType, id: unknown): string => {
  const { namespace, entity } = repositoryOf(EntityClass);
  return rowKey(namespace, entity, String(id));
};

/** 一次拉取的事务里，合并没推的改动要用到的 */
export class PendingScope implements PullTransaction {
  readonly #pointers = new Map<EntityType, readonly Pointer[]>();
  /** 库里的业务行 */
  readonly stored: StoredRows;
  /** 别人删掉、本机留着、重新建到远端的行 */
  readonly recreated: RecreatedRow[] = [];
  /** 别人删掉的行，删之前改过、本机没有后来又改的字段，按 {@link rowKeyOf}：行要是因为里面有东西留下，得带上 */
  readonly lastEdits = new Map<string, Row>();
  /** 别人删掉的行，没推的改动，按 {@link rowKeyOf}：输给删除的在日志里已经作废，本地的行还是改过的样子 */
  readonly deletedPending = new Map<string, readonly AiaoRxChange[]>();
  /** 别人交来、本机没推的改动也留着的行，按变更键，见 `pending-echoes.ts` */
  readonly contested = new Map<string, ContestedRow>();
  /** 别人写的、这时写不下去先放着的，按变更键，见 `pending-held.ts` */
  readonly held = new Map<string, HeldEdits>();
  /** 定下跟着父行不要的行，按变更键。不再补回来：几行互相占着唯一值时，会来回补、来回去掉，没有完的时候 */
  readonly dropped = new Set<string>();
  /** 这一次拉到的，按远端 id 递增；自己推的也在里面。没有拉到的实体不在 */
  readonly arrivals = new Map<EntityType, readonly RemoteChange[]>();
  /** 这一次之前拉到了远端的哪一条；水位先动了的才记，别的照库里的 */
  readonly positions = new Map<EntityType, number>();
  /** 拉到哪条分支上 */
  readonly branchId: string;
  /** 这个事务里定下来的冲突，按 {@link rowKeyOf}，一行只有一条；见 `pending-lost.ts` */
  readonly conflicts = new Map<string, Conflict>();
  restated = false;
  pushed?: PullTransaction['pushed'];
  rowLogs?: PullTransaction['rowLogs'];

  /**
   * @param rx - 数据库实例
   * @param executor - 拉取所在的事务
   * @param reach - 拉到哪条分支上，它看得到哪些变更
   * @param isPartitioned - 按分区拉取：删除只说明行离开了这个分区，本地删不删、还被引用着的留不留，由 `planRowCleanup` 定
   */
  constructor(
    readonly rx: AiaoRx,
    readonly executor: TransactionExecutor,
    readonly reach: OwnChangeReach,
    readonly isPartitioned = false
  ) {
    this.stored = new StoredRows(executor);
    [this.branchId] = reach.keys();
  }

  /** 一个实体的外键 */
  pointersOf(Child: EntityType): readonly Pointer[] {
    const known = this.#pointers.get(Child) ?? this.#findPointers(Child);
    this.#pointers.set(Child, known);
    return known;
  }

  /** 指着一个实体的外键 */
  pointersTo(Parent: EntityType): readonly Pointer[] {
    return this.rx.config.entities.flatMap(Child =>
      this.pointersOf(Child).filter(pointer => pointer.Parent === Parent)
    );
  }

  /** 一个实体是不是只留在本机：改动从来不送出去，别处不知道有它，见 `SyncType.None` */
  isPrivate(EntityClass: EntityType): boolean {
    const { push, offlineWrite } = getSyncCapability(getSyncType(getEntityMetadata(EntityClass), this.rx.entitySync));
    return !push && !offlineWrite;
  }

  /** 一个实体的外键属性里，删父行时数据库会置空的 */
  clearableOf(Child: EntityType): ReadonlySet<string> {
    const pointers = this.pointersOf(Child).filter(({ onDelete }) => onDelete === OnDeleteAction.SET_NULL);
    return new Set(pointers.flatMap(({ properties }) => properties));
  }

  #findPointers(Child: EntityType): Pointer[] {
    return this.rx.config.entities.flatMap(Parent =>
      foreignKeysTo([Child], repositoryOf(Parent), () => true).map(foreignKey => pointerTo(Parent, foreignKey))
    );
  }
}

/** 删父行时数据库把它置空。几列的不算：整组置空会把租户那样的列也带空，见 `pull-deleted-parents.ts` */
export const isClearable = ({ onDelete, properties }: Pointer): boolean =>
  onDelete === OnDeleteAction.SET_NULL && properties.length === 1;

/** 删父行时数据库把它一起删掉 */
export const isCascading = ({ onDelete }: Pointer): boolean => onDelete === OnDeleteAction.CASCADE;

/** 子行指着的父行该是什么值 */
export const targetOf = ({ properties, mappedProperties }: Pointer, child: Row): Row =>
  Object.fromEntries(mappedProperties.map((mapped, index) => [mapped, child[properties[index]]]));

/** 这几个字段里有没有这条外键的 */
export const hasAny = (row: object | null | undefined, { properties }: Pointer): boolean =>
  properties.some(property => Object.hasOwn(row ?? {}, property));

/** 这条外键的字段是不是都在里面；几列的可以只写其中一列，别的列在库里 */
export const hasAll = (row: object, { properties }: Pointer): boolean =>
  properties.every(property => Object.hasOwn(row, property));

/** 一轮里要用到的：落库之后的行、本机没推的改动，都照这一轮开始时的样子 */
export interface Round {
  readonly scope: PendingScope;
  readonly rows: PulledRows;
  readonly own: OwnChanges;
}

export const roundOf = (scope: PendingScope, planned: SwitchVersionActions, own = new OwnChanges(scope)): Round => ({
  scope,
  rows: new PulledRows(scope.stored, [planned]),
  own
});
