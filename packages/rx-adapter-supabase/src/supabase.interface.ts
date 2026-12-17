/**
 * @fileoverview Supabase Adapter 核心类型定义
 */

import type { AiaoRxIdentity, IAiaoRxAdapterOptions } from '@aiao/rx';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseRlsCheckTable {
  /** 目标 schema，默认 public */
  schema?: string;

  /** 目标表名 */
  table: string;
}

/**
 * 一条远端变更历史：`rx_entity_history()` 返回的一行（US-229）
 *
 * @remarks
 * 只读得到调用者**当前**能编辑的行的历史（按每条历史记录时的行判定），四个正文字段只含调用者有列权限的列。
 * 修改的前像另判一次：调用者不能编辑改动前的行时（如换了租户），`beforeData` 与 `inversePatch` 为 `null`。
 */
export interface SupabaseEntityHistoryItem {
  /** 历史记录 id，按写入顺序递增；翻页时作为 {@link SupabaseEntityHistoryOptions.afterId} 传回 */
  id: number;

  /** 同一次写入在同步日志 `rx_change` 里的 id */
  changeId: number | null;

  /** 实体命名空间，即业务表所在 schema */
  namespace: string;

  /** 实体名 */
  entity: string;

  /** 行 id 的文本形式 */
  entityId: string;

  /** 写入时这一行所在的分区；未分区实体为 `null` */
  bucket: string | null;

  /** 写入的种类 */
  type: 'INSERT' | 'UPDATE' | 'DELETE';

  /** 这次写入改了什么 */
  patch: Record<string, unknown> | null;

  /** 撤回这次写入要改回什么；调用者不能编辑改动前的行时为 `null` */
  inversePatch: Record<string, unknown> | null;

  /** 写入之前的整行；新增，或调用者不能编辑改动前的行时为 `null` */
  beforeData: Record<string, unknown> | null;

  /** 写入之后的整行；删除为 `null` */
  afterData: Record<string, unknown> | null;

  /** 操作者 `auth.uid()`；`service_role` 或没有会话的写入为 `null` */
  actor: string | null;

  /** 写入时 JWT 里的角色 */
  role: string | null;

  /** 写入路径：直写业务表（同步触发器）、经 `rx_mutations` 推送、推送里父行删除带走的子行 */
  source: 'trigger' | 'push' | 'cascade';

  /** 推送方的客户端 id；直写与级联为 `null` */
  clientId: string | null;

  /** 推送方本地的 change id；直写与级联为 `null` */
  localId: number | null;

  /** 写入所在的分支，业务写只发生在 `main` */
  branchId: string;

  /** 写入时刻 */
  createdAt: Date;
}

/**
 * 读变更历史的分页选项（US-229）
 */
export interface SupabaseEntityHistoryOptions {
  /** 只返回 id 大于它的历史，传上一页最后一条的 `id`；不传从头读 */
  afterId?: number;

  /** 一页最多几条，1～1000；不传时服务端取 100 */
  limit?: number;
}

/**
 * 实体在远端的同步登记（`rx_entity_sync_info()` 的结果，US-033）
 */
export interface SupabaseEntitySyncInfo {
  /** 实体命名空间，即业务表所在 schema */
  namespace: string;

  /** 实体名 */
  entity: string;

  /** 业务表名；实体没经 `rx_enable_sync_for_table` 登记过时为 `null` */
  tableName: string | null;

  /** 业务表有 `rx_bucket` 列、按授权分区同步时为 `true` */
  bucketed: boolean;

  /** 服务端约束的行分区类型，未登记时读取所有授权分区。 */
  bucketScope?: 'public' | 'user';
}

/**
 * 待拉数探针：`rx_pending_change_counts()` 的一项入参（US-236）
 *
 * @remarks
 * 数一个实体（分区实体细到一个区）在游标之后、不是本库推上去的日志条数。
 */
export interface SupabasePendingChangeProbe {
  /** 实体命名空间 */
  readonly namespace: string;

  /** 实体名 */
  readonly entity: string;

  /** 分区；数未分区日志时为 `null` */
  readonly bucket: string | null;

  /** 游标：只数 id 大于它的日志 */
  readonly afterId: number;

  /** 本库推上去的远端 id（推送回执写下的 `AiaoRxChange.remoteId`）：落在范围里的不算 */
  readonly excludeIds: readonly number[];
}

/**
 * 同步插件绑定本地库时用的调用者身份，与 `AiaoRxAdapterSupabase.callerIdentity()` 同一编码（US-033）
 */
export type SupabaseScopedSyncIdentity = AiaoRxIdentity;

export interface SupabaseRlsCheckOptions {
  /** 自检使用的 RPC 名称 */
  rpcName?: string;

  /** 检查失败时仅告警还是直接阻断连接 */
  failureMode?: 'warn' | 'throw';

  /** 自定义要检查的表；默认从 rx.entities 推导 */
  tables?: SupabaseRlsCheckTable[];
}

/**
 * 公开分区的目录版本清单（US-248）：生成时远端的身份，与每个实体在公开分区的日志水位
 */
export interface SupabasePublicSnapshotManifest {
  /** 生成清单时远端的身份（`rx_backend_id()`） */
  readonly backendId: string;
  /** 每个实体（`namespace:entity`）在公开分区的日志水位：快照读到这一刻为止 */
  readonly versions: Readonly<Record<string, number>>;
}

/**
 * 按版本共享的公开分区快照（US-248）：一个实体在某个水位的首页
 */
export interface SupabasePublicSnapshot {
  /** 生成快照时远端的身份 */
  readonly backendId: string;
  /** 快照读到的水位；可以比请求的新（清单之后又发布过） */
  readonly version: number;
  /** 批读的 `snapshot` 页（`kind`、`point`、`rows`、`hasMore`），适配器按批读的规则校验 */
  readonly page: unknown;
}

/**
 * 取一份共享快照的请求（US-248）
 */
export interface SupabasePublicSnapshotRequest {
  /** 实体的命名空间 */
  readonly namespace: string;
  /** 实体名 */
  readonly entity: string;
  /** 清单里的版本（日志水位） */
  readonly version: number;
  /** 清单里、也是本机绑定的远端身份：放进缓存键，远端重建之后同一个版本号不会取到旧远端的快照 */
  readonly backendId: string;
  /** 这一次批读每页多少行：快照首页按它读，适配器按它校验 */
  readonly limit: number;
}

/**
 * 公开分区的共享快照与版本清单（US-248），由应用提供
 *
 * @remarks
 * 通常是同源服务上的两个地址：清单短时间缓存（陈旧多久由部署决定），快照按远端身份、版本与每页行数缓存，CDN 与浏览器共享。
 * 只在 `bucketExchange: 'public'` 且调用者是匿名（访客）时使用：快照是匿名调用者看到的那一份，登录的调用者照常按自己的身份批读。
 * 批读公开分区时先看清单，本机已读到清单的水位就不发请求，本机还没有快照就取清单版本的快照；
 * 本机落后于清单、清单没有这个实体或清单的远端身份不是本机绑定的那一个时照常批读。清单与快照取不到、形状不对
 * （版本不是非负整数、快照的远端身份不符、页不合批读的规则）时照样报错。
 */
export interface SupabasePublicSnapshotSource {
  /** 当前的版本清单 */
  manifest(): Promise<SupabasePublicSnapshotManifest>;
  /** 一个实体在清单版本的快照首页 */
  snapshot(request: SupabasePublicSnapshotRequest): Promise<SupabasePublicSnapshot>;
}

/**
 * Supabase Adapter 配置选项
 *
 * 支持两种初始化方式：
 * 1. 传入 URL + Key，适配器内部创建客户端
 * 2. 传入已有的 SupabaseClient 实例，复用现有客户端
 */
export interface SupabaseAdapterOptions extends IAiaoRxAdapterOptions {
  /** 整库的可拉取实体均登记在同一类单分区时，启用主干批读。个人区的读取权限须与 rx_caller_scopes 一致。 */
  bucketExchange?: 'public' | 'user';

  /** 公开分区的共享快照与版本清单（US-248）：只在 `bucketExchange: 'public'` 且调用者匿名时使用，见 {@link SupabasePublicSnapshotSource} */
  publicSnapshot?: SupabasePublicSnapshotSource;

  /** Supabase 项目 URL（与 supabaseKey 配合使用） */
  supabaseUrl?: string;

  /** Supabase API Key（与 supabaseUrl 配合使用） */
  supabaseKey?: string;

  /** 自定义 Supabase 客户端（优先级高于 URL + Key） */
  client?: SupabaseClient;

  /**
   * 连接时执行 RLS 自检。
   *
   * - `false`: 禁用自检
   * - `true` / `undefined`: 使用默认 RPC `rx_check_rls`，失败时告警但不中断连接
   * - `object`: 自定义 RPC、失败模式或检查表列表
   *
   * @remarks
   * 自检只确认目标表存在且已启用 RLS。事务写 RPC 以 `SECURITY INVOKER` 执行，
   * 因而目标表权限和 RLS policy 都按调用者身份判定，不要求 `FORCE ROW LEVEL SECURITY`。
   * 自检不验证 policy 内容、认证 claims、tenant ownership 或表级 grants。
   */
  rlsCheck?: boolean | SupabaseRlsCheckOptions;
}
