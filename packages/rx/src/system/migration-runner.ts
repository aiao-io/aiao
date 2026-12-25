import { EntityManager } from '../entity/entity-manager.js';
import { AiaoRxAdapterLocalBase } from '../rx-adapter.js';
import { MigrationType } from '../rx.interface.js';
import { withoutEnsureSchema } from '../transaction/migration-executor.js';
import type { MigrationExecutor } from '../transaction/transaction-executor.interface.js';
import { AiaoRxMigration, AiaoRxMigrationClaimConflictError, isUniqueConstraintViolation } from './migration.js';

/**
 * 迁移执行权竞争的重试次数
 *
 * 每次重试都会重读一遍已提交的迁移名，正常竞争下一次就能收敛（对手的记录已可见）。
 * 给到 3 次是为了容忍多实例同时启动；再认领失败就是异常，宁可抛错也不静默跳过迁移。
 */
const MIGRATION_CLAIM_RETRIES = 3;

/**
 * 跑一段会认领迁移的事务；认领撞上别的实例时整段重来。
 *
 * @remarks
 * 「读出已执行集合」只是一次快照，两个实例可以读到同一份空快照并各跑一遍同一条
 * 非幂等迁移。仲裁只能交给 `rx_migration.name` 上的唯一索引：先认领执行权（INSERT）
 * 再执行 `up()`，输掉竞争的一方在认领处就被数据库挡下。
 *
 * 冲突不能在事务内 `continue` —— Postgres 里一条失败语句会让整个事务进入 aborted
 * 状态，后续语句一律报错。所以整批回滚、重读、重跑；已经提交的那些名字会在重读时
 * 出现在快照里被跳过，不会重复执行。
 *
 * @param transact - 开一个事务，在里面调 {@link applyMigrations}
 */
export async function retryMigrationClaims(transact: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await transact();
      return;
    } catch (error) {
      // 只有执行权竞争可以重试。重试次数用尽仍认领失败说明不是正常竞争（例如唯一索引
      // 挡下的是别的东西），静默跳过会让这条迁移永远不执行，必须抛出来。
      if (!(error instanceof AiaoRxMigrationClaimConflictError) || attempt >= MIGRATION_CLAIM_RETRIES) throw error;
    }
  }
}

/**
 * 在一个事务里执行待处理的系统迁移；应用迁移跟着升级业务表的事务走，见 {@link applyMigrations}
 *
 * @param migrations - 待执行的迁移列表，空或未配置时为空操作
 * @param adapter - 本地适配器（引导期事务在它上面跑）
 * @param entityManager - 用于实例化 {@link AiaoRxMigration} 记录
 *
 * @remarks
 * 引导期事务：此刻 `connect()` 的 promise 还没 settle，走普通 transaction() 会撞上
 * 适配器的就绪门（它等的就是这个 promise）而永久挂起。
 *
 * 不写事务日志（第二个参数 `false`）是承重的：sqlite 侧带日志的事务开头会按 `config.entities`
 * 的**全部**实体重建变更触发器，而既有库上新增实体的表要到迁移之后才补建——写日志就是对一张
 * 还不存在的表 `CREATE TRIGGER`，整条 `connect()` 以 `no such table` 失败。系统迁移自
 * `0004-working-tree-commits` 起每次 `connect()` 都会走到这里。
 * 迁移里的写入照样由表上已有的触发器记进 `rx_change`，少的只是共享的 `transactionId`：
 * 若对迁移写入做 history 撤销，粒度是逐条而不是整次迁移（UI 的撤销路径碰不到迁移写入）。
 */
export async function runMigrations(
  migrations: MigrationType[] | undefined,
  adapter: AiaoRxAdapterLocalBase,
  entityManager: EntityManager
): Promise<void> {
  if (!migrations || migrations.length === 0) return;
  await retryMigrationClaims(() =>
    adapter.bootstrapTransaction(
      executor =>
        applyMigrations(
          migrations,
          withoutEnsureSchema(executor, 'ensureSchema 只能在应用的 migrations 里用，系统迁移自己建表'),
          entityManager
        ),
      false
    )
  );
}

/**
 * 在调用方的事务里执行待处理的迁移：认领执行权成功才执行，任一处失败由调用方整批回滚
 *
 * @param migrations - 待执行的迁移列表，空或未配置时为空操作
 * @param executor - 调用方事务的执行器
 * @param entityManager - 用于实例化 {@link AiaoRxMigration} 记录
 * @throws AiaoRxMigrationClaimConflictError 认领执行权撞唯一约束（可重试，见 {@link retryMigrationClaims}）
 */
export async function applyMigrations(
  migrations: MigrationType[] | undefined,
  executor: MigrationExecutor,
  entityManager: EntityManager
): Promise<void> {
  if (!migrations || migrations.length === 0) return;
  // 按名称排序：迁移之间可能有先后依赖，重试时的顺序必须和首轮一致
  const sorted = [...migrations].sort((a, b) => a.name.localeCompare(b.name));
  // 读写都走 executor 的仓库：事务体内经普通 adapter.query() 的调用会排在自己这个事务
  // 后面（队列并发度 1），而且这里原先用的是 entityManager 的**活查询** findAll ——
  // 在事务体内注册活查询任务本身就会泄漏订阅（该查询会在事务外重跑）。
  const repository = executor.getRepository(AiaoRxMigration);
  const records = await repository.find({ where: { combinator: 'and', rules: [] } });
  const executedNames = new Set(records.map(record => record.name));

  for (const migration of sorted) {
    if (executedNames.has(migration.name)) continue;
    const record = entityManager.instantiate(AiaoRxMigration);
    record.name = migration.name;
    record.executedAt = new Date();
    try {
      await repository.create(record);
    } catch (error) {
      // 唯一约束判定只夹在这一条 INSERT 上。放宽到整段就会把用户迁移自己撞到的
      // 唯一约束当成执行权竞争重试，非幂等的 up() 被跑第二遍。
      if (isUniqueConstraintViolation(error)) {
        throw new AiaoRxMigrationClaimConflictError(migration.name, error);
      }
      throw error;
    }
    try {
      // 用户代码是唯一能在事务体内运行的外部代码，必须把 executor 交给它 ——
      // 否则用户在 up() 里的写会落回队列并排在本事务之后（裁决④）
      await migration.up(executor);
    } catch (error) {
      console.error(`Migration failed: ${migration.name}`, error);
      throw error;
    }
  }
}

/**
 * 按已配置的迁移名生成初始水位线记录（建表时写入 `rx_migration` 表）。
 *
 * @param migrations - 已配置的迁移列表
 * @param entityManager - 用于实例化 {@link AiaoRxMigration} 记录
 */
export function createMigrationWatermarks(
  migrations: MigrationType[] | undefined,
  entityManager: EntityManager
): AiaoRxMigration[] {
  const names = (migrations ?? []).map(migration => migration.name);
  const executedAt = new Date();
  return names.map(name => {
    const record = entityManager.instantiate(AiaoRxMigration);
    record.name = name;
    record.executedAt = executedAt;
    return record;
  });
}
