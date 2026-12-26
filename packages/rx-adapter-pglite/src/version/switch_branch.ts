import {
  ACTIVE_BRANCH_KEY,
  AiaoRxBranch,
  AiaoRxEntityLocalUpdatedEventData,
  AiaoRxError,
  AiaoRxUniqueHandoverError,
  AiaoRxUniqueViolationError,
  EntityLocalUpdatedEvent,
  EntityMetadata,
  EntityType,
  getEntityMetadata,
  isDurabilityLostError,
  settleCommitted,
  SwitchBranchOptions,
  WorktreeBranchHeldError,
  WorktreeTableSet
} from '@aiao/rx';
import type { Results } from '@electric-sql/pglite';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import remove_all_triggers_sql from '../table/remove_trigger_sql.js';
import generate_trigger_sql, { hasChangeTriggerInTableSet } from '../table/trigger_sql.js';
import { isStorageNotWritableError } from '../transaction/durability.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';
import { PGliteExecuteResult, transaction_pglite_result } from '../transaction_pglite_result.js';
import { applySwitchActions, dispatch_switch_events } from './execute_switch_actions.js';
import { executeSwitchStatements } from './execute_switch_statements.js';
import { readCurrentBranchId, type PGliteRowReader } from './read_current_branch_id.js';
import { convertSwitchResultToSql } from './switch-result.utils.js';

/**
 * 将 PGlite Results 转换为 PGliteExecuteResult 格式
 */
function convertResultsToPGliteExecuteResult<T>(results: Results<T>): PGliteExecuteResult<T> {
  return {
    rows: results.rows,
    rowsAffected: results.affectedRows ?? results.rows.length,
    elapsed: 0
  };
}

/**
 * 生成「把变更日志触发器重挂到指定分支」的 SQL 语句
 *
 * 只重建触发器，**不动 `rx_branch` 表**。
 *
 * @param adapter - AiaoRx PGlite 适配器实例
 * @param branchId - 触发器要写入的目标分支 ID
 * @returns SQL 语句字符串，用 ---STATEMENT_SEPARATOR--- 分隔；无可挂载实体时为空串
 *
 * @remarks
 * 与 {@link generateSwitchBranchSql} 分开导出，是因为「重挂触发器」和「切换激活分支」
 * 的调用方并不总是同一批。测试清库（`cleanup_db`）在 TRUNCATE 并重新写入
 * `main(activated=TRUE)` 之后只需要前者：此时那条 UPDATE 在取值上已是空操作，
 * 却仍会触发行级 NOTIFY，异步派发成一条 `inversePatch:{}` 的裸 AiaoRxBranch UPDATE 事件，
 * 污染下一个用例的事件监听窗口。
 */
export const generateBranchTriggerSql = (
  adapter: AiaoRxAdapterPGlite,
  tableSet: WorktreeTableSet,
  branchId: string
): string => generateBranchTriggerSqlFor(adapter, tableSet, branchId, adapter.rx.config.entities);

/**
 * 同 {@link generateBranchTriggerSql}，但只重挂**指定的**那几个实体
 *
 * @param adapter - AiaoRx PGlite 适配器实例
 * @param branchId - 触发器要写入的目标分支 ID
 * @param EntityTypes - 要重挂的实体；只有 `log !== false` 的会产出语句
 * @param missingColumns - 声明了、表里还没有的列；库正在升级时才会有
 * @returns SQL 语句字符串，用 ---STATEMENT_SEPARATOR--- 分隔；无可挂载实体时为空串
 *
 * @remarks
 * 建表路径（`AiaoRxAdapterPGlite.createTables`）必须收窄到本次建出来的那几张表，不能图省事
 * 走全量的 {@link generateBranchTriggerSql}：`AiaoRx.#ensureSystemTables` 那一趟补的是系统表，
 * 此时 `config.entities` 里的接入方实体表可能**还没建**，对它们下发 `CREATE TRIGGER`
 * 当场报 `relation … does not exist`，把整条 `connect()` 堵死。
 */
export const generateBranchTriggerSqlFor = (
  adapter: AiaoRxAdapterPGlite,
  tableSet: WorktreeTableSet,
  branchId: string,
  EntityTypes: readonly EntityType[],
  missingColumns?: (metadata: EntityMetadata) => readonly string[] | undefined
): string => {
  const sqlParts: string[] = [];

  // 遍历给定实体，只给这套表里挂触发器的实体重挂：记日志、且影子表集只算成员（见 hasChangeTriggerInTableSet）
  EntityTypes.forEach(EntityType => {
    const metadata = getEntityMetadata(EntityType);

    if (hasChangeTriggerInTableSet(metadata, tableSet)) {
      const triggerSql = generate_trigger_sql(metadata, {
        branchId,
        tableSet,
        missingColumns: missingColumns?.(metadata),
        resolveEntityMetadata: adapter.encryptionContext.resolveEntityMetadata
      });
      if (triggerSql.trim()) {
        sqlParts.push(triggerSql);
      }
    }
  });

  return sqlParts.join('\n---STATEMENT_SEPARATOR---\n');
};

/**
 * 生成切换分支的 SQL 语句数组
 *
 * 此函数负责生成切换数据库分支时所需的所有 SQL 语句，包括：
 * 1. 为所有启用了日志功能的实体重新生成触发器（使用新的分支 ID）
 * 2. 更新分支表，激活目标分支并停用其他所有分支
 *
 * @param adapter - AiaoRx PGlite 适配器实例
 * @param branchId - 要切换到的目标分支 ID
 * @returns SQL 语句字符串，用 ---STATEMENT_SEPARATOR--- 分隔
 *
 * **另一个后端有一份平行实现**（`packages/rx-adapter-sqlite-core/src/version/switch_branch.ts`）。
 * 两端的**机制已经一致**（都是「先熄灭、后点亮」两条带 `RETURNING` 的 UPDATE，理由见上），
 * 剩下的分歧只在**语句收集协议**：sqlite 侧交出语句数组（要行的调用方逐条执行，不要行的才用
 * `join('')` 的那个变体），pglite 侧交出一整段 `---STATEMENT_SEPARATOR---` 分隔的字符串。
 * 合一的前提是先统一这个协议，而两个适配器互不依赖、公共层该落在哪个包本身未定——
 * 与 `version/switch-result.utils.ts` 的判定是同一件事（那两份文件的 `@fileoverview` 里写了
 * 「抽完只剩壳」的具体理由）。顺延记录见 `requirements/roadmap.md` 的「epic-006 评审顺延的架构项」。
 *
 * 在合一之前，这两条 UPDATE 的**任何**改动都必须两端同改：`activeKey` 的唯一索引是
 * 「至多一条激活分支」的唯一机械保证（口径见 `packages/rx/src/system/branch.ts`），
 * 而 `RETURNING` 少一条就意味着那一侧翻转过的行不进事件派发。
 */
export const generateSwitchBranchSql = (adapter: AiaoRxAdapterPGlite, branchId: string): string => {
  const triggerSql = generateBranchTriggerSql(adapter, adapter.tableSet, branchId);

  // 获取分支表的元数据和表名
  const metadata = getEntityMetadata(AiaoRxBranch);
  const tableName = getTableNameByMetadata(metadata, WorktreeTableSet.MAIN);

  // 转义分支 ID 中的单引号，防止 SQL 注入
  const escapedBranchId = branchId.replace(/'/g, "''");

  // 生成更新分支状态的 SQL：熄灭旧的 active 行，再点亮目标分支
  // PostgreSQL 使用 TRUE/FALSE 代替 1/0
  //
  // 熄灭与点亮是**两条**语句，不是一条 `SET activated = CASE ... END`。
  // `activeKey` 的唯一索引是逐行立即检查的（`SET CONSTRAINTS ALL DEFERRED` 对普通唯一索引
  // 无效），在同一条语句里把哨兵值从 A 行搬到 B 行，会按行处理顺序瞬时撞上自己。
  // 先熄灭再点亮，哨兵值在任何一个时刻都只被一行持有。
  //
  // `updatedAt` 只在**真正翻转**的行上推进这一既有语义保持不变（两处 inversePatch 依赖它）：
  // 熄灭那条的 WHERE 已经把没翻转的行排除干净，所以无条件推进；点亮那条会扫到
  // 「本来就是当前分支」的行，条件必须留着。
  //
  // 两条都带 RETURNING：少一条，那一侧翻转过的行就不进事件派发。
  const deactivateSql = `
    UPDATE ${tableName}
    SET
      activated = FALSE,
      "activeKey" = NULL,
      "updatedAt" = NOW()
    WHERE activated = TRUE AND id != '${escapedBranchId}'
    RETURNING *`;
  const activateSql = `
    UPDATE ${tableName}
    SET
      activated = TRUE,
      "activeKey" = '${ACTIVE_BRANCH_KEY}',
      "updatedAt" = CASE WHEN activated = FALSE THEN NOW() ELSE "updatedAt" END
    WHERE id = '${escapedBranchId}'
    RETURNING *`;
  const branchUpdateSql = `${deactivateSql}\n---STATEMENT_SEPARATOR---\n${activateSql}`;

  return triggerSql ? `${triggerSql}\n---STATEMENT_SEPARATOR---\n${branchUpdateSql}` : branchUpdateSql;
};

/**
 * 切到 `branchId` 之前的检查：它在别人手里就抛（主检出位 US-314 B1.2，可写检出位 B2.2）。
 *
 * @param reader - 切换事务的直发门面
 * @param branchId - 目标分支
 * @param tableSet - 本实例挂的那套表：主检出位的哨兵对可写检出位来说也是「别人」
 * @throws {@link WorktreeBranchHeldError} 目标分支被别的检出位持有时（主检出位切过去时是可写检出位的持有键，
 *   可写检出位切过去时还包括主检出位的哨兵）
 *
 * @remarks
 * 唯一索引兜不住这一条：点亮那条 UPDATE 写的是哨兵，正好把持有键覆盖掉，索引里始终只有一个哨兵。
 * 只能在点亮之前读一次，而且必须在切换事务里读——在事务外读，读与点亮之间写下的持有键照样会被覆盖。
 * 列名与 {@link generateSwitchBranchSql} 里熄灭、点亮两条语句同写字面量：三处指的必须是同一列。
 *
 * **另一个后端有一份同样的检查**（`packages/rx-adapter-sqlite-core/src/version/switch_branch.ts`），
 * 判定本身在核心（`WorktreeBranchHeldError.throwIfHeld`），两端各自只剩读那一格的 SQL。
 */
const assertBranchNotHeld = async (
  reader: PGliteRowReader,
  branchId: string,
  tableSet: WorktreeTableSet
): Promise<void> => {
  const tableName = getTableNameByMetadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN);
  const result = await reader.query<{ activeKey: unknown }>(
    `SELECT "activeKey" FROM ${tableName} WHERE id = $1::text`,
    [branchId]
  );
  const activeKey = result.rows[0]?.activeKey;
  WorktreeBranchHeldError.throwIfHeld(branchId, typeof activeKey === 'string' ? activeKey : null, tableSet.holderKey);
};

/**
 * 可写检出位里切分支（US-314 B2.2）：按目标分支重挂这套表的触发器、放开原来持有的分支、持有目标分支。
 *
 * @param sink - 切换事务的直发门面
 * @param tableSet - 本实例挂的那套影子表
 * @param branchId - 目标分支
 * @returns 放开与持有两条语句交回的分支行，用来刷缓存、派事件
 * @throws {@link AiaoRxAdapterPGliteError} 目标分支没持有到（分支不在）时，整笔回滚
 *
 * @remarks
 * 与 sqlite-core 的同名实现同口径。主检出位那一行（`activated` 与哨兵）一格不动：可写检出位持有分支只写
 * `"activeKey"`，`activated` 恒为假。先放后拿：`"activeKey"` 的唯一索引逐行立即检查，同一个持有键在两行上
 * 同时出现一瞬就撞。拿的那条只认 `activated = FALSE` 且没人持有（或已是自己）的行，索引之外多一道「不覆盖别人的键」。
 * `"updatedAt"` 只在真正翻转的行上推进，与主检出位那两条同口径。
 */
const switchCheckoutBranch = async (
  sink: AiaoRxAdapterPGlite,
  tableSet: WorktreeTableSet,
  branchId: string
): Promise<Results<Record<string, unknown>>> => {
  const tableName = getTableNameByMetadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN);
  const triggers = generateBranchTriggerSql(sink, tableSet, branchId);
  if (triggers) await executeSwitchStatements(sink, triggers);
  const released = await sink.query<Record<string, unknown>>(
    `UPDATE ${tableName} SET "activeKey" = NULL, "updatedAt" = NOW()
     WHERE "activeKey" = $1::text AND id != $2::text
     RETURNING *`,
    [tableSet.holderKey, branchId]
  );
  const held = await sink.query<Record<string, unknown>>(
    `UPDATE ${tableName}
     SET "activeKey" = $1::text, "updatedAt" = CASE WHEN "activeKey" IS NULL THEN NOW() ELSE "updatedAt" END
     WHERE id = $2::text AND activated = FALSE AND ("activeKey" IS NULL OR "activeKey" = $1::text)
     RETURNING *`,
    [tableSet.holderKey, branchId]
  );
  if (held.rows.length !== 1) {
    throw new AiaoRxAdapterPGliteError(`表集 ${tableSet.suffix} 持有不了分支 ${branchId}：分支不在`);
  }
  return { ...held, rows: [...released.rows, ...held.rows] };
};

/**
 * 切换到指定分支
 *
 * @param adapter - PGlite 适配器实例
 * @param options - 分支切换选项；省略 `branchId` 即「留在当前激活分支」，仅套用 actions：
 *   不查持有、不写分支表，只按当前分支重挂触发器
 * @param tableSet - 发起切换时的表集，等待通知或事务期间换挂则拒绝切换
 * @throws {@link WorktreeBranchHeldError} 目标分支在可写检出位手里时；原样抛出，一行都没动
 * @throws {@link AiaoRxAdapterPGliteError} `DURABILITY_LOST`：已经切过去、没写进 IndexedDB；原样抛出，缓存与事件照常收尾
 */
export const switch_branch = async (
  adapter: AiaoRxAdapterPGlite,
  options: SwitchBranchOptions,
  tableSet = adapter.tableSet
) => {
  const { branchId, actions, prepare } = options;

  let switchAction: Awaited<ReturnType<typeof convertSwitchResultToSql>> | undefined;
  let branchSwitchResult: Results<Record<string, unknown>> | undefined;
  let targetBranchId = branchId;
  // 前置校验被拒是一条日常路径，不是适配器故障；下面的 catch 靠它决定包不包。
  let preflightRejected = false;

  try {
    // switch_branch 自管触发器和变更日志，跳过事务日志以免重复
    const committing = adapter.transaction(async executor => {
      if (executor.tableSet.suffix !== tableSet.suffix) {
        preflightRejected = true;
        throw new AiaoRxError('切分支排队期间表集已改变，请重新发起切换');
      }
      const sink = (executor as PGliteTransactionExecutor).adapter;
      // 省略 branchId = 「作用于当前激活分支」，必须在本事务内解析：在事务外采样再传进来，
      // 采样与提交之间的一次真实切换会让这条调用把 activated 与全部触发器倒回旧分支。
      targetBranchId ??= await readCurrentBranchId(sink, tableSet);
      // 目标分支在可写检出位手里就拒。排在前置校验之前，与 git 同序：先答「这条分支能不能检出」，
      // 再问「工作树干不干净」；也排在动第一行之前，被拒时连触发器都还在。留在当前分支时没有要拿下的分支，不查。
      if (branchId !== undefined) await assertBranchNotHeld(sink, targetBranchId, tableSet);
      // 前置校验排在这里而不是本事务之外：外面那一版留下一个「校验通过到真正切换」的窗口，
      // 窗口里的一次写能让刚判过的「工作树干净」变成假的，而切换照样完成。
      // 抛出即整次回滚——此刻一行都还没动，连触发器都还在。
      await prepare({ executor, targetBranchId }).catch((error: unknown) => {
        preflightRejected = true;
        throw error;
      });
      switchAction =
        actions &&
        (await convertSwitchResultToSql(sink, actions).catch((error: unknown) => {
          preflightRejected = true;
          throw error;
        }));
      // 移除所有表触发器，避免触发器在批量操作时干扰数据
      const removeAllTriggers = remove_all_triggers_sql(sink, tableSet);
      if (removeAllTriggers) await executeSwitchStatements(sink, removeAllTriggers);

      // 执行切换分支的操作
      if (switchAction) {
        // 与 undo / redo 同一份执行顺序，见 applySwitchActions
        await applySwitchActions(sink, switchAction);
      }

      // 更新 AiaoRxChange 序列号（如果提供）
      // is_called=true：下一次 nextval() 返回 updateAiaoRxChangeSequence + 1
      //（契约：值 = 最后已用 id，与 SQLite 端 sqlite_sequence 语义一致）。
      // 用 false 会让 undo 后首个新写入拿到的 id 恰好等于 redo 失效水位，被误判为迟到通知。
      if (actions?.updateAiaoRxChangeSequence !== undefined) {
        await executor.query('SELECT setval($1::regclass, $2, true)', [
          'rx.rx_change_id_seq',
          actions.updateAiaoRxChangeSequence
        ]);
      }

      // 留在当前分支（撤销 / 重做、重做栈失效）只重挂本实例这套表的触发器，不写分支表：从前也照跑熄灭 + 点亮，
      // 点亮那条的 RETURNING 行还派出一条「activated 翻转了」的假事件（US-314 B1.3）。
      if (branchId === undefined) {
        const rebuildTriggers = generateBranchTriggerSql(sink, executor.tableSet, targetBranchId);
        if (rebuildTriggers) await executeSwitchStatements(sink, rebuildTriggers);
        return;
      }

      // 恢复 trigger 和更新分支状态必须与数据变更共用同一事务，失败时整体回滚。
      // 可写检出位那一支只动自己的持有键（US-314 B2.2）。
      branchSwitchResult =
        tableSet.isMain ?
          await executeSwitchStatements(sink, generateSwitchBranchSql(sink, targetBranchId))
        : await switchCheckoutBranch(sink, tableSet, targetBranchId);
    }, false);

    const _dispatch_update_event = (metadata: EntityMetadata, result: AiaoRxBranch[]) => {
      if (result.length === 0) return;
      const switchBranchEvent: AiaoRxEntityLocalUpdatedEventData<typeof AiaoRxBranch>[] = result.map(entity => ({
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'UPDATE',
        id: entity.id,
        patch: { ...entity },
        // inversePatch 反映切换前那一格（activated 为布尔、true↔false 互换；可写检出位翻自己的持有键 ↔ NULL），
        // 使 undo/redo 消费者可正确还原前一状态
        inversePatch:
          tableSet.isMain ?
            { ...entity, activated: !entity.activated }
          : { ...entity, activeKey: entity.activeKey ? null : tableSet.holderKey },
        recordAt: entity.updatedAt || entity.createdAt || new Date()
      }));
      adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(switchBranchEvent));
    };

    await settleCommitted(committing, async () => {
      if (branchSwitchResult) {
        const pgliteResult = convertResultsToPGliteExecuteResult(branchSwitchResult);
        const result = await transaction_pglite_result(adapter, AiaoRxBranch, pgliteResult, true);
        const metadata = getEntityMetadata(AiaoRxBranch);
        _dispatch_update_event(metadata, result);
      }

      // 发送实体变更事件（复用公共逻辑）
      if (switchAction) {
        await dispatch_switch_events(adapter, switchAction, tableSet);
      }
    });
  } catch (cause) {
    // `prepare` 的拒绝是**调用方的领域错误**（工作树不干净、凭据过期……），调用方按类型接住它。
    // 包进 AiaoRxAdapterPGliteError 会把类型抹平成「适配器出错」，`instanceof WorkingTreeDirtyError`
    // 这类判断随之全部失效——而这条路径上一行都没动过，本来就不是适配器的故障。
    // 目标分支被可写检出位持有同理。
    // 唯一值真的重复、或换手排不开，说的是数据而不是适配器：调用方要按实体与字段提示用户。
    if (cause instanceof AiaoRxUniqueViolationError || cause instanceof AiaoRxUniqueHandoverError) throw cause;
    // 落盘失败也原样抛：分支已经切过去了，包成「switch branch failed」会丢掉错误码、把它说成没切成。
    // 写不进去被拒绝同理：调用方靠错误码知道腾出空间再切一次就行。
    if (preflightRejected || cause instanceof WorktreeBranchHeldError) throw cause;
    if (isDurabilityLostError(cause) || isStorageNotWritableError(cause)) throw cause;
    const message = cause instanceof Error ? cause.message : String(cause);
    const originalError = cause instanceof Error ? cause : new Error(message, { cause });
    throw new AiaoRxAdapterPGliteError(
      `switch branch ${targetBranchId ?? '<current>'} failed: ${message}`,
      undefined,
      originalError
    );
  }
};
