/**
 * @fileoverview AiaoRxSync 实体定义
 * 用于追踪每个 repository 在每个分支上的同步状态
 */

import { Observable } from 'rxjs';
import { SYSTEM_ENTITY_PERMISSIONS } from '../entity/entity-permissions.js';
import { Entity } from '../entity/entity.decorator.js';
import { OnDeleteAction, PropertyType, RelationKind } from '../entity/metadata-options.interface.js';
import {
  CountOptions,
  FindAllOptions,
  FindByCursorOptions,
  FindOneOptions,
  FindOneOrFailOptions,
  FindOptions
} from '../repository/query-options.interface.js';
import { AiaoRxBranch } from './branch.js';
import { AiaoRxSyncOrderByField, AiaoRxSyncRuleGroup } from './types.js';

/**
 * Repository 同步元数据表
 *
 * 追踪每个 repository 在每个分支上的同步状态，包括：
 * - 同步类型（full/remote/local/none）
 * - 最后推送/拉取时间
 * - 最后推送/拉取的 changeId
 * - 游标所属的远端身份
 * - 是否启用同步
 */
@Entity({
  namespace: 'rx',
  name: 'AiaoRxSync',
  tableName: 'rx_sync',
  log: false,
  permissions: SYSTEM_ENTITY_PERMISSIONS,
  properties: [
    {
      name: 'id',
      type: PropertyType.string,
      primary: true
    },
    {
      name: 'namespace',
      type: PropertyType.string
    },
    {
      name: 'entity',
      type: PropertyType.string
    },
    {
      name: 'syncType',
      type: PropertyType.string,
      default: 'none'
    },
    {
      name: 'lastPushedChangeId',
      type: PropertyType.integer,
      nullable: true
    },
    {
      name: 'lastPushedAt',
      type: PropertyType.date,
      nullable: true
    },
    {
      name: 'lastPulledAt',
      type: PropertyType.date,
      nullable: true
    },
    {
      name: 'lastPullRemoteChangeId',
      type: PropertyType.integer,
      nullable: true
    },
    {
      name: 'remoteBackendId',
      type: PropertyType.string,
      nullable: true
    },
    {
      name: 'enabled',
      type: PropertyType.boolean,
      default: true
    },
    {
      name: 'createdAt',
      type: PropertyType.date,
      default: () => new Date(),
      readonly: true,
      nullable: true
    },
    {
      name: 'updatedAt',
      type: PropertyType.date,
      default: () => new Date(),
      readonly: true,
      nullable: true
    }
  ],
  indexes: [
    {
      name: 'idx_repo_sync_branch',
      properties: ['branchId']
    },
    {
      name: 'idx_repo_sync_entity',
      properties: ['namespace', 'entity', 'branchId'],
      unique: true
    },
    {
      name: 'idx_repo_sync_type',
      properties: ['syncType', 'branchId']
    }
  ],
  relations: [
    {
      name: 'branch',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'AiaoRxBranch',
      mappedProperty: 'syncs',
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
export class AiaoRxSync {
  /**
   * 主键ID
   * 格式: {namespace}:{entity}:{branchId}
   * @example "public:Todo:main"
   */
  id!: string;

  /**
   * 实体命名空间
   * @example "public"
   */
  namespace!: string;

  /**
   * 实体名称
   * @example "Todo"
   */
  entity!: string;

  /**
   * 所属分支ID
   */
  branchId!: string;

  /**
   * 同步类型
   * - full: 本地 ↔ 远程完全同步
   * - filter: 本地 ↔ 远程条件同步（只同步满足条件的数据）
   * - querycache: 查询缓存同步（根据查询结果集进行本地缓存与远程数据的一致性维护）
   * - remote: 只读远程数据（只 pull，不 push）
   * - local: 只在本地（只 push，不 pull）
   * - none: 不同步（系统表或临时数据）
   */
  syncType!: 'full' | 'filter' | 'querycache' | 'remote' | 'local' | 'none';

  /**
   * 最后推送的本地 changeId
   */
  lastPushedChangeId!: number | null;

  /**
   * 最后推送时间
   */
  lastPushedAt!: Date | null;

  /**
   * 最后拉取时间
   */
  lastPulledAt!: Date | null;

  /**
   * 最后拉取的远程 changeId
   */
  lastPullRemoteChangeId!: number | null;

  /**
   * 本行游标所属的远端身份（`AiaoRxAdapterRemoteBase.backendId()` 的返回值）
   *
   * @remarks
   * 远端 change id 只在同一个远端库里单调：远端重建后 id 从头计数，旧游标会越过新库的全部 id，
   * 拉取静默拉空。游标只在本列记下的远端上有效，同步入口发现远端身份变了就拒绝继续。
   * `null` 表示还没绑定（系统 schema 9 之前写下的行，或从未与远端交换过数据），首次同步时绑定。
   */
  remoteBackendId!: string | null;

  /**
   * 是否启用同步（手动禁用开关）
   */
  enabled!: boolean;

  /**
   * 创建时间
   */
  createdAt!: Date;

  /**
   * 更新时间
   */
  updatedAt!: Date;

  /**
   * 关联分支
   */
  branch?: AiaoRxBranch;

  // 静态方法（由 EntityManager 自动注入）
  declare static find: (
    options: FindOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>
  ) => Observable<AiaoRxSync[]>;

  declare static findAll: (
    options: FindAllOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>
  ) => Observable<AiaoRxSync[]>;

  declare static findOne: (
    options: FindOneOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>
  ) => Observable<AiaoRxSync | null>;

  declare static findOneOrFail: (
    options: FindOneOrFailOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>
  ) => Observable<AiaoRxSync>;

  declare static findByCursor: (
    options: FindByCursorOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>
  ) => Observable<AiaoRxSync[]>;

  declare static count: (options: CountOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup>) => Observable<number>;

  /**
   * 删除
   */
  declare remove: () => Promise<AiaoRxSync>;
  /**
   * 重置数据
   */
  declare reset: () => void;
  /**
   * 保存
   */
  declare save: () => Promise<AiaoRxSync>;
}
