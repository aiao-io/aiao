import { Results } from '@electric-sql/pglite';

import { AiaoRxEntityId, EntityData, EntityMetadata, type WorktreeTableSet } from '@aiao/rx';

/** 一条插入 / 更新写的是哪一行，以及写下去的、排次序要看的字段（JS 形态）。 */
export interface SwitchWriteRow {
  /** 行的主键 */
  readonly id: AiaoRxEntityId;
  /** 字段名 → 值，见核心 `uniqueWriteFieldsOf` */
  readonly values: Readonly<Record<string, unknown>>;
  /** 是不是插入 */
  readonly inserted?: boolean;
}

/** 一批切换 SQL 写到哪里。 */
export interface SwitchWriteTarget {
  /** 写到哪一套业务表上 */
  readonly tableSet: WorktreeTableSet;
  /** 库里全部实体的元数据：要拆唯一索引时，据此避开被外键引用着的 */
  readonly schema: () => readonly EntityMetadata[];
  /** 级联改动是不是都记在这一批里，见 `SwitchVersionActions.includesCascades` */
  readonly includesCascades: boolean;
}

/**
 * 版本切换 SQL 操作项
 *
 * 表示单个实体表的切换操作（删除/插入/更新）
 */
export interface SwitchVersionSqlItem {
  /** 实体元数据 */
  metadata: EntityMetadata;

  /** 受影响的实体 ID 集合 */
  ids: Set<AiaoRxEntityId>;

  /** PostgreSQL SQL 语句 */
  sql: string;

  /** PostgreSQL 参数数组 */
  params: unknown[];

  /** 与 `sql` 里的语句按下标对应的行；删除项不给 */
  rows?: SwitchWriteRow[];

  /** 执行结果：插入与更新是 `RETURNING` 读回的行，删除是这一批落库之前库里有的那几行 */
  successResults?: Results<Record<string, unknown>>;

  /**
   * 实体变更映射：key 为 entityId，value 为对应的 SwitchVersionChange
   * 用于事件发送时获取精准的 patch/inversePatch
   */
  changes: Map<AiaoRxEntityId, { patch: EntityData | null; inversePatch: EntityData | null }>;

  /**
   * 更新项是否排在全部插入之前执行，见核心 `writesUpdatesBeforeInserts`。
   * 声明了区间排他的实体，语句已按「收窄类在前」排好（US-030 AC#14，见核心 `orderExclusionUpdates`）。
   */
  beforeInserts?: boolean;
}

/**
 * 版本切换 SQL 结果
 *
 * 包含所有需要执行的 SQL 操作，按操作类型分组
 */
export interface SwitchVersionSqlResult {
  /** 写到哪里 */
  target: SwitchWriteTarget;

  /** 删除操作列表 */
  deletes: SwitchVersionSqlItem[];

  /** 插入操作列表 */
  inserts: SwitchVersionSqlItem[];

  /** 更新操作列表 */
  updates: SwitchVersionSqlItem[];
}
