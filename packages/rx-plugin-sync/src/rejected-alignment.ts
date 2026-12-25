/**
 * @fileoverview 被远端拒绝的行在本机怎么退：这条改动没发生过的话，当前分支上这一行该是什么样子。
 *
 * @remarks
 * 推送带着祖先分支的改动一起走，被拒的那条未必是当前分支写的，它前后也未必只有这一条。逐条看变更日志才说得准：
 *
 * - **当前分支看不见的不退。** 分叉点之后父分支上的改动从没写进当前分支的数据，拿远端的行盖上来，就是把父分支的内容带了过来。
 * - **后来的改动留着。** 被拒之后又改过的字段是用户后来的意思，只退其余的；后来删掉或重建过的，已经不是当初那一行，不动。
 * - **远端的值不全是「没发生过」的样子。** 父分支在被拒的那条之后又改过、也收下了的，远端已经是后来的值，当前分支要的是更早的。
 *
 * 别的分支不用看：只有 `main` 写远端的业务表，它们的改动不影响远端这一行；切过去时历史插件会把记着的被拒的值换掉。
 */
import {
  type AiaoRxBranch,
  type AiaoRxChange,
  type AiaoRxChangeEntityMetadataResolver,
  encodeAiaoRxChangePatch,
  type EntityMetadata,
  PropertyType,
  type SwitchVersionActions
} from '@aiao/rx';

type Row = Readonly<Record<string, unknown>>;

/** 被拒的一条变更；旧值换掉之后还没写回 `source` */
export interface RefusedChange extends Pick<AiaoRxChange, 'id' | 'branchId' | 'type' | 'patch' | 'inversePatch'> {
  /** 日志里的那一行 */
  readonly source: AiaoRxChange;
}

/** 一行被拒的那几条，和这一行上还算数的改动 */
export interface RejectedRow {
  /** 见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 这一轮被拒的变更，按变更号升序 */
  readonly refused: readonly RefusedChange[];
  /** 没撤销、没被拒的：远端收下的，和还没推上去的；当前分支与它的祖先上的都在 */
  readonly standing: readonly AiaoRxChange[];
  /** 远端现在的这一行；没有时为 `undefined` */
  readonly remote: Row | undefined;
  /** 本机业务表里有没有这一行 */
  readonly isLocal: boolean;
}

/** 一条变更写进了当前分支的数据没有 */
export type ChangeVisibility = (change: Pick<AiaoRxChange, 'id' | 'branchId'>) => boolean;

/**
 * 按分叉点判断：当前分支上的都在，祖先分支上的只到分叉点
 *
 * @param branches - 这几条分支的行
 * @param branchIds - 当前分支及其全部祖先，从近到远
 */
export const visibilityOf = (branches: readonly AiaoRxBranch[], branchIds: readonly string[]): ChangeVisibility => {
  const forkPoints = new Map(branches.map(({ id, fromChangeId }) => [id, fromChangeId ?? 0]));
  const reach = new Map(
    branchIds.map((id, index) => [id, index === 0 ? Infinity : forkPoints.get(branchIds[index - 1])!])
  );
  return ({ id, branchId }) => id <= (reach.get(branchId!) ?? 0);
};

const fieldsOf = (changes: readonly Pick<AiaoRxChange, 'patch'>[]): Set<string> =>
  new Set(changes.flatMap(({ patch }) => Object.keys(patch ?? {})));

const pick = (row: Row, fields: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(fields.map(field => [field, row[field]]));

const isRebuilt = (changes: readonly AiaoRxChange[]): boolean => changes.some(({ type }) => type !== 'UPDATE');

/** 同一条分支上排在它后面、远端也收下了的：远端这几个字段是它们写的 */
const acceptedAfter = ({ standing }: RejectedRow, { id, branchId }: RefusedChange): AiaoRxChange[] =>
  standing.filter(change => change.remoteId != null && change.branchId === branchId && change.id > id);

/**
 * 远端的值能不能照样记进变更日志
 *
 * @remarks
 * 加密的字段不能：日志里存的是信封，写回执这条路不加密，写进去就是明文落盘，旧值留着不换。二进制在远端的行里可能是字符串。
 */
const isRecordable = (metadata: EntityMetadata, field: string, value: unknown): boolean => {
  if (metadata.encryptedPropertyMap?.has(field)) return false;
  return metadata.propertyMap.get(field)?.type !== PropertyType.binary || value === null || value instanceof Uint8Array;
};

/** 远端把大整数交成字符串或数字，日志的编码只认 `bigint` */
const toRecorded = (metadata: EntityMetadata, field: string, value: unknown): unknown =>
  metadata.propertyMap.get(field)?.type === PropertyType.bigint && value != null ? BigInt(value as string) : value;

/**
 * 被拒的这条改写之后的旧值：远端现在的值，退它就退到远端的样子，不是本机更早的旧值
 *
 * @param metadata - 这张表
 * @param row - 见 {@link RejectedRow}
 * @param change - 被拒的一条
 * @returns 远端没有这一行、或后来又收下过删除与重建的，照旧；后来收下的改动写过的字段也照旧。新建的带上远端的整行：
 * 那一行本来就有，压缩变更时也是这个约定
 */
export function rebasedInverse(
  metadata: EntityMetadata,
  row: RejectedRow,
  change: RefusedChange
): AiaoRxChange['inversePatch'] {
  const { inversePatch, patch, type } = change;
  const after = acceptedAfter(row, change);
  if (!row.remote || isRebuilt(after)) return inversePatch;
  const rewritten = fieldsOf(after);
  // 远端的行按列名来，日志按属性名记
  const values = Object.entries(row.remote).map(
    ([column, value]) => [metadata.columnNameToPropertyName.get(column) ?? column, value] as const
  );
  const remote = values.filter(
    ([field, value]) =>
      Object.hasOwn((type === 'INSERT' ? patch : inversePatch) ?? {}, field) &&
      !rewritten.has(field) &&
      isRecordable(metadata, field, value)
  );
  return {
    ...inversePatch,
    ...Object.fromEntries(remote.map(([field, value]) => [field, toRecorded(metadata, field, value)]))
  };
}

/**
 * 换掉被拒的变更记下的旧值，见 {@link rebasedInverse}
 *
 * @param metadata - 这张表
 * @param rows - 这张表被拒的行
 * @param resolveEntityMetadata - 外键的类型要到对端实体上找
 * @returns 换过的；`rows` 与日志里的行都不改
 */
export const rebaseRefused = (
  metadata: EntityMetadata,
  rows: readonly RejectedRow[],
  resolveEntityMetadata: AiaoRxChangeEntityMetadataResolver
): RejectedRow[] =>
  rows.map(row => ({
    ...row,
    refused: row.refused.map(change => {
      const inverse = rebasedInverse(metadata, row, change);
      if (inverse === change.inversePatch) return change;
      return { ...change, inversePatch: encodeAiaoRxChangePatch(metadata, inverse, resolveEntityMetadata) };
    })
  }));

/**
 * 整行退不了时，逐个字段退：没有更晚的改动写过的，写回被拒的那条记下的旧值
 *
 * @remarks
 * 远端没有的一行，被拒的新建之前是另一次的行，已经删掉了：只退到这次新建为止。
 */
const fieldsToRestore = (visible: readonly RefusedChange[], standing: readonly AiaoRxChange[]): Row => {
  const created = visible.findLastIndex(({ type, inversePatch }) => type === 'INSERT' && !inversePatch);
  return Object.assign(
    {},
    // 连着几条被拒的写过同一个字段，最早那条记的才是没被拒过的值，放在最后写
    ...visible
      .slice(created + 1)
      .toReversed()
      .map(({ id, inversePatch }) => {
        const rewritten = fieldsOf(standing.filter(change => change.id > id));
        return pick(
          inversePatch ?? {},
          Object.keys(inversePatch ?? {}).filter(field => !rewritten.has(field))
        );
      })
  );
};

/**
 * 把一行的对齐动作加进去；不用动的什么都不加
 *
 * @param actions - 就地改
 * @param row - 见 {@link RejectedRow}，旧值已经换过
 * @param isVisible - 见 {@link visibilityOf}
 */
export function addAlignment(
  { deletes, updates, inserts }: SwitchVersionActions,
  row: RejectedRow,
  isVisible: ChangeVisibility
): void {
  const { key, remote, isLocal } = row;
  const refused = row.refused.filter(isVisible);
  const last = refused.at(-1);
  if (!last) return;
  const standing = row.standing.filter(isVisible);
  const later = standing.filter(({ id }) => id > last.id);
  if (isRebuilt(later)) return;
  const isRemoteAhead = acceptedAfter(row, last).some(change => !isVisible(change));

  if (later.length === 0 && !isRemoteAhead) {
    if (remote) (isLocal ? updates : inserts).set(key, { patch: remote, inversePatch: null });
    // 前像由适配器在落库之前从本地行取得，不在这里伪造
    else if (isLocal && last.type !== 'DELETE') deletes.set(key, { patch: null, inversePatch: null });
    return;
  }
  if (!isLocal) {
    if (later.length === 0 && last.type === 'DELETE')
      inserts.set(key, { patch: last.inversePatch!, inversePatch: null });
    return;
  }
  const patch = fieldsToRestore(refused, standing);
  if (Object.keys(patch).length > 0) updates.set(key, { patch, inversePatch: null });
}
