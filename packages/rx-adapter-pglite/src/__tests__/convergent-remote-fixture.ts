/**
 * @fileoverview 几台设备共用的远端替身：业务表、日志与回执都照参考 SQL 的 `rx_mutations` 来。
 *
 * @remarks
 * 只认两张表：清单，和可空地挂在清单下面的卡片（外键 `SET NULL`）。与服务端一致、又容易写错的几处：
 *
 * - 业务表只有 `main` 的数据；别的分支推上来的只记日志，也不会被拒；
 * - 业务写按「新建、修改、删除」的次序执行，日志按源变更原来的次序逐条记，补丁是没压缩过的；
 * - 修改一条已经不在的行回 `gone`，外键指向的清单不在回 `dependency`，这一行的变更都不进日志；
 * - 删清单时卡片的外键由数据库置空，日志里**没有**这一笔。
 */
import {
  getAiaoRxChangeKey,
  MAIN_BRANCH_ID,
  type AiaoRx,
  type IAiaoRxChange,
  type RemoteChange,
  type RemoteChangeResult,
  type RemoteMergeResult,
  type SwitchVersionActions
} from '@aiao/rx';
import { newScript, rejected, ScriptedRemote } from './scripted-remote-fixture.js';

/** 业务表里的一行：清单只有标题，卡片还有备注与所在清单 */
export type ConvergentRow = Record<string, unknown>;
/** `命名空间:实体:行 id` → 行 */
export type ConvergentRows = Map<string, ConvergentRow>;

export const LIST_ENTITY = 'ConvergentList';
export const CARD_ENTITY = 'ConvergentCard';

const rowKey = (entity: string, id: unknown): string => `public:${entity}:${String(id)}`;
const isRowOf = (entity: string, key: string): boolean => key.startsWith(rowKey(entity, ''));

/** 清单不在了：还挂在它下面的卡片外键置空 */
const releaseCards = (rows: ConvergentRows, listId: string): void => {
  for (const [key, row] of rows) if (isRowOf(CARD_ENTITY, key) && row['listId'] === listId) row['listId'] = null;
};

const removeRow = (rows: ConvergentRows, entity: string, id: string): void => {
  rows.delete(rowKey(entity, id));
  if (entity === LIST_ENTITY) releaseCards(rows, id);
};

/** 卡片指着的清单在不在 */
const hasParent = (rows: ConvergentRows, patch: ConvergentRow): boolean =>
  patch['listId'] == null || rows.has(rowKey(LIST_ENTITY, patch['listId']));

/**
 * 按 id 次序把日志放一遍，得到这条分支上应有的数据
 *
 * @param log - 远端日志
 * @param branchIds - 分支及其全部祖先
 *
 * @remarks
 * 挂到已经删掉的清单下面的，外键是空的：远端数据库会置空或拒绝，本地外键也不许它留着。
 */
export const replayLog = (log: readonly RemoteChange[], branchIds: readonly string[]): ConvergentRows => {
  const rows: ConvergentRows = new Map();
  for (const { entity, entityId, type, patch, branchId } of [...log].sort((left, right) => left.id - right.id)) {
    if (!branchIds.includes(branchId!)) continue;
    const id = String(entityId);
    if (type === 'DELETE') {
      removeRow(rows, entity, id);
      continue;
    }
    const existing = rows.get(rowKey(entity, id));
    if (type === 'UPDATE' && !existing) continue;
    const written = { ...existing, ...(patch as ConvergentRow) };
    rows.set(rowKey(entity, id), hasParent(rows, written) ? written : { ...written, listId: null });
  }
  return rows;
};

type Refusal = 'gone' | 'dependency';

/** 远端的状态，几台设备共用一份 */
export class ConvergentBackend {
  readonly rows: ConvergentRows = new Map();
  readonly log: RemoteChange[] = [];
  /** 被拒的源变更：`设备 实体#行 原因` */
  readonly rejections: string[] = [];

  /** 收下一批：业务写、回执与日志 */
  merge(
    clientId: string,
    actions: SwitchVersionActions,
    branchId: string,
    changes: readonly IAiaoRxChange[]
  ): RemoteChangeResult[] {
    const rowKeys = new Map(
      changes.map(change => [getAiaoRxChangeKey(change), rowKey(change.entity, change.entityId)])
    );
    const refused = branchId === MAIN_BRANCH_ID ? this.#write(actions, rowKeys) : new Map<string, Refusal>();
    return changes.map(change => {
      const id = String(change.entityId);
      const reason = refused.get(rowKey(change.entity, id));
      if (reason) {
        this.rejections.push(`${clientId} ${change.entity}#${id} ${reason}`);
        return this.#refuse(change, reason);
      }
      const remoteId = this.log.length + 1;
      const { namespace, entity, type, patch, inversePatch, createdAt, updatedAt, transactionId } = change;
      this.log.push({
        ...{ id: remoteId, localId: change.id, clientId, branchId, namespace, entity, entityId: id, type },
        ...{ patch: structuredClone(patch), inversePatch: structuredClone(inversePatch) },
        ...{ createdAt, updatedAt, transactionId }
      } as unknown as RemoteChange);
      return { localId: change.id, status: 'applied', remoteId };
    });
  }

  #refuse(change: IAiaoRxChange, reason: Refusal): RemoteChangeResult {
    const receipt = rejected(change, 'dependency');
    if (reason === 'gone' && receipt.status === 'rejected') {
      const { message, entity } = receipt.rejection;
      return { ...receipt, rejection: { code: 'RX001', reason, message, entity } };
    }
    return receipt;
  }

  /** @returns 被拒的行与原因 */
  #write(
    { inserts, updates, deletes }: SwitchVersionActions,
    rowKeys: ReadonlyMap<string, string>
  ): Map<string, Refusal> {
    const refused = new Map<string, Refusal>();
    const write = (key: string, patch: ConvergentRow, existing: ConvergentRow | undefined): void => {
      if (!hasParent(this.rows, patch)) return void refused.set(key, 'dependency');
      // 补丁里不带 id，它在变更的身份里
      this.rows.set(key, { ...existing, ...structuredClone(patch), id: key.split(':')[2] });
    };
    // 客户端按依赖排好次序：清单在卡片前面
    const parentsFirst = (entries: SwitchVersionActions['inserts']): [string, ConvergentRow][] =>
      [...entries]
        .map(([key, { patch }]): [string, ConvergentRow] => [rowKeys.get(key)!, patch as ConvergentRow])
        .sort(([left], [right]) => Number(isRowOf(CARD_ENTITY, left)) - Number(isRowOf(CARD_ENTITY, right)));

    for (const [key, patch] of parentsFirst(inserts)) write(key, patch, this.rows.get(key));
    for (const [key, patch] of parentsFirst(updates)) {
      const existing = this.rows.get(key);
      if (existing) write(key, patch, existing);
      else refused.set(key, 'gone');
    }
    for (const key of deletes.keys()) {
      const [, entity, id] = rowKeys.get(key)!.split(':');
      removeRow(this.rows, entity, id);
    }
    return refused;
  }
}

/** 一台设备看到的远端 */
export class ConvergentRemote extends ScriptedRemote {
  readonly #backend: ConvergentBackend;

  constructor(rx: AiaoRx, backend: ConvergentBackend) {
    super(rx, { ...newScript(), log: backend.log, rows: backend.rows });
    this.#backend = backend;
  }

  override async mergeChanges(
    actions: unknown,
    branchId: string = MAIN_BRANCH_ID,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    const clientId = this.rx.context.clientId!;
    return { results: this.#backend.merge(clientId, actions as SwitchVersionActions, branchId, changes) };
  }
}
