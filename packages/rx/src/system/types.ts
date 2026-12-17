/**
 * @fileoverview 内部类型定义
 * system 目录下有一些内部表结构，这里主要为了让他们的 Repository 能够有静态类型支持
 *
 * 目前手写维护，与各 system 实体（AiaoRxChange/AiaoRxBranch/AiaoRxSync/AiaoRxMigration）保持同步。
 * 后续可考虑接入 rx-client-generator 自动生成，但当前文件量小、变更频率低，
 * 手写比维护 codegen 工具链更划算。
 */

import { AiaoRxEntityId, UUID } from '../entity/entity.interface.js';
import {
  CountOptions,
  FindAllOptions,
  FindByCursorOptions,
  FindOneOptions,
  FindOneOrFailOptions,
  FindOptions
} from '../repository/query-options.interface.js';
import {
  BooleanRules,
  DateRules,
  NumberRules,
  RuleGroupBase,
  StringRules,
  UUIDRules
} from '../repository/query.interface.js';
import {
  RelationBooleanRules,
  RelationDateRules,
  RelationExistsRules,
  RelationNumberRules,
  RelationStringRules,
  RelationUUIDRules
} from '../repository/relation-query.interface.js';
import { AiaoRxBranch } from './branch.js';
import { AiaoRxChange } from './change.js';
import { AiaoRxMigration } from './migration.js';
import { AiaoRxSync } from './sync.js';

/**
 * 规则
 */
declare type AiaoRxSyncRule =
  | StringRules<AiaoRxSync, 'id'>
  | StringRules<AiaoRxSync, 'namespace'>
  | StringRules<AiaoRxSync, 'entity'>
  | StringRules<AiaoRxSync, 'syncType'>
  | NumberRules<AiaoRxSync, 'lastPushedChangeId'>
  | DateRules<AiaoRxSync, 'lastPushedAt'>
  | DateRules<AiaoRxSync, 'lastPulledAt'>
  | NumberRules<AiaoRxSync, 'lastPullRemoteChangeId'>
  | StringRules<AiaoRxSync, 'remoteBackendId'>
  | BooleanRules<AiaoRxSync, 'enabled'>
  | DateRules<AiaoRxSync, 'createdAt'>
  | DateRules<AiaoRxSync, 'updatedAt'>
  | StringRules<AiaoRxSync, 'branchId'>
  | RelationExistsRules<'branch', AiaoRxBranchRuleGroup>
  | RelationStringRules<'branch.id', string>
  | RelationBooleanRules<'branch.activated', boolean>
  | RelationNumberRules<'branch.fromChangeId', number | null>
  | RelationBooleanRules<'branch.local', boolean>
  | RelationBooleanRules<'branch.remote', boolean>
  | RelationDateRules<'branch.createdAt', Date | null>
  | RelationDateRules<'branch.updatedAt', Date | null>
  | RelationStringRules<'branch.parentId', string | null>
  | RelationNumberRules<'branch.changes.id', number>
  | RelationNumberRules<'branch.changes.remoteId', number | null>
  | RelationNumberRules<'branch.changes.localId', number | null>
  | RelationStringRules<'branch.changes.type', string>
  | RelationUUIDRules<'branch.changes.transactionId', UUID | null>
  | RelationStringRules<'branch.changes.namespace', string>
  | RelationStringRules<'branch.changes.entity', string>
  | RelationUUIDRules<'branch.changes.entityId', AiaoRxEntityId>
  | RelationDateRules<'branch.changes.createdAt', Date>
  | RelationDateRules<'branch.changes.updatedAt', Date>
  | RelationDateRules<'branch.changes.revertChangedAt', Date | null>
  | RelationNumberRules<'branch.changes.revertChangeId', number | null>
  | RelationDateRules<'branch.changes.redoInvalidatedAt', Date | null>
  | RelationStringRules<'branch.changes.branchId', string | null>
  | RelationStringRules<'branch.children.id', string>
  | RelationBooleanRules<'branch.children.activated', boolean>
  | RelationNumberRules<'branch.children.fromChangeId', number | null>
  | RelationBooleanRules<'branch.children.local', boolean>
  | RelationBooleanRules<'branch.children.remote', boolean>
  | RelationDateRules<'branch.children.createdAt', Date | null>
  | RelationDateRules<'branch.children.updatedAt', Date | null>
  | RelationStringRules<'branch.children.parentId', string | null>
  | RelationStringRules<'branch.parent.id', string>
  | RelationBooleanRules<'branch.parent.activated', boolean>
  | RelationNumberRules<'branch.parent.fromChangeId', number | null>
  | RelationBooleanRules<'branch.parent.local', boolean>
  | RelationBooleanRules<'branch.parent.remote', boolean>
  | RelationDateRules<'branch.parent.createdAt', Date | null>
  | RelationDateRules<'branch.parent.updatedAt', Date | null>
  | RelationStringRules<'branch.parent.parentId', string | null>;

/**
 * 规则组基类
 */
export declare type AiaoRxSyncRuleGroup = RuleGroupBase<
  typeof AiaoRxSync,
  | 'id'
  | 'namespace'
  | 'entity'
  | 'syncType'
  | 'lastPushedChangeId'
  | 'lastPushedAt'
  | 'lastPulledAt'
  | 'lastPullRemoteChangeId'
  | 'remoteBackendId'
  | 'enabled'
  | 'createdAt'
  | 'updatedAt'
  | 'branchId'
  | 'branch'
  | 'branch.id'
  | 'branch.activated'
  | 'branch.fromChangeId'
  | 'branch.local'
  | 'branch.remote'
  | 'branch.createdAt'
  | 'branch.updatedAt'
  | 'branch.parentId'
  | 'branch.changes.id'
  | 'branch.changes.remoteId'
  | 'branch.changes.localId'
  | 'branch.changes.type'
  | 'branch.changes.transactionId'
  | 'branch.changes.namespace'
  | 'branch.changes.entity'
  | 'branch.changes.entityId'
  | 'branch.changes.createdAt'
  | 'branch.changes.updatedAt'
  | 'branch.changes.revertChangedAt'
  | 'branch.changes.revertChangeId'
  | 'branch.changes.redoInvalidatedAt'
  | 'branch.changes.branchId'
  | 'branch.children.id'
  | 'branch.children.activated'
  | 'branch.children.fromChangeId'
  | 'branch.children.local'
  | 'branch.children.remote'
  | 'branch.children.createdAt'
  | 'branch.children.updatedAt'
  | 'branch.children.parentId'
  | 'branch.parent.id'
  | 'branch.parent.activated'
  | 'branch.parent.fromChangeId'
  | 'branch.parent.local'
  | 'branch.parent.remote'
  | 'branch.parent.createdAt'
  | 'branch.parent.updatedAt'
  | 'branch.parent.parentId',
  AiaoRxSyncRule
>;

/**
 * 排序字段
 */
export declare type AiaoRxSyncOrderByField =
  | 'id'
  | 'namespace'
  | 'entity'
  | 'syncType'
  | 'lastPushedChangeId'
  | 'lastPushedAt'
  | 'lastPulledAt'
  | 'lastPullRemoteChangeId'
  | 'remoteBackendId'
  | 'enabled'
  | 'createdAt'
  | 'updatedAt';

/**
 * 规则
 */
declare type AiaoRxMigrationRule =
  NumberRules<AiaoRxMigration, 'id'> | StringRules<AiaoRxMigration, 'name'> | DateRules<AiaoRxMigration, 'executedAt'>;

/**
 * 规则组基类
 */
export declare type AiaoRxMigrationRuleGroup = RuleGroupBase<
  typeof AiaoRxMigration,
  'id' | 'name' | 'executedAt',
  AiaoRxMigrationRule
>;

/**
 * 排序字段
 */
export declare type AiaoRxMigrationOrderByField = 'id' | 'name' | 'executedAt';

/**
 * 规则
 */
declare type AiaoRxChangeRule =
  | NumberRules<AiaoRxChange, 'id'>
  | NumberRules<AiaoRxChange, 'remoteId'>
  | NumberRules<AiaoRxChange, 'localId'>
  | StringRules<AiaoRxChange, 'type'>
  | StringRules<AiaoRxChange, 'tableSetSuffix'>
  | UUIDRules<AiaoRxChange, 'transactionId'>
  | StringRules<AiaoRxChange, 'namespace'>
  | StringRules<AiaoRxChange, 'entity'>
  | UUIDRules<AiaoRxChange, 'entityId', AiaoRxEntityId>
  | DateRules<AiaoRxChange, 'createdAt'>
  | DateRules<AiaoRxChange, 'updatedAt'>
  | DateRules<AiaoRxChange, 'rejectedAt'>
  | DateRules<AiaoRxChange, 'revertChangedAt'>
  | NumberRules<AiaoRxChange, 'revertChangeId'>
  | DateRules<AiaoRxChange, 'redoInvalidatedAt'>
  | StringRules<AiaoRxChange, 'branchId'>
  | RelationExistsRules<'branch', AiaoRxBranchRuleGroup>
  | RelationStringRules<'branch.id', string>
  | RelationBooleanRules<'branch.activated', boolean>
  | RelationNumberRules<'branch.fromChangeId', number | null>
  | RelationBooleanRules<'branch.local', boolean>
  | RelationBooleanRules<'branch.remote', boolean>
  | RelationDateRules<'branch.createdAt', Date | null>
  | RelationDateRules<'branch.updatedAt', Date | null>
  | RelationStringRules<'branch.parentId', string | null>
  | RelationStringRules<'branch.syncs.id', string>
  | RelationStringRules<'branch.syncs.namespace', string>
  | RelationStringRules<'branch.syncs.entity', string>
  | RelationStringRules<'branch.syncs.syncType', string>
  | RelationNumberRules<'branch.syncs.lastPushedChangeId', number | null>
  | RelationDateRules<'branch.syncs.lastPushedAt', Date | null>
  | RelationDateRules<'branch.syncs.lastPulledAt', Date | null>
  | RelationNumberRules<'branch.syncs.lastPullRemoteChangeId', number | null>
  | RelationStringRules<'branch.syncs.remoteBackendId', string | null>
  | RelationBooleanRules<'branch.syncs.enabled', boolean>
  | RelationDateRules<'branch.syncs.createdAt', Date | null>
  | RelationDateRules<'branch.syncs.updatedAt', Date | null>
  | RelationStringRules<'branch.syncs.branchId', string>
  | RelationStringRules<'branch.children.id', string>
  | RelationBooleanRules<'branch.children.activated', boolean>
  | RelationNumberRules<'branch.children.fromChangeId', number | null>
  | RelationBooleanRules<'branch.children.local', boolean>
  | RelationBooleanRules<'branch.children.remote', boolean>
  | RelationDateRules<'branch.children.createdAt', Date | null>
  | RelationDateRules<'branch.children.updatedAt', Date | null>
  | RelationStringRules<'branch.children.parentId', string | null>
  | RelationStringRules<'branch.parent.id', string>
  | RelationBooleanRules<'branch.parent.activated', boolean>
  | RelationNumberRules<'branch.parent.fromChangeId', number | null>
  | RelationBooleanRules<'branch.parent.local', boolean>
  | RelationBooleanRules<'branch.parent.remote', boolean>
  | RelationDateRules<'branch.parent.createdAt', Date | null>
  | RelationDateRules<'branch.parent.updatedAt', Date | null>
  | RelationStringRules<'branch.parent.parentId', string | null>;

/**
 * 规则组基类
 */
export declare type AiaoRxChangeRuleGroup = RuleGroupBase<
  typeof AiaoRxChange,
  | 'id'
  | 'remoteId'
  | 'localId'
  | 'type'
  | 'transactionId'
  | 'namespace'
  | 'entity'
  | 'entityId'
  | 'createdAt'
  | 'updatedAt'
  | 'rejectedAt'
  | 'revertChangedAt'
  | 'revertChangeId'
  | 'redoInvalidatedAt'
  | 'branchId'
  | 'branch'
  | 'branch.id'
  | 'branch.activated'
  | 'branch.fromChangeId'
  | 'branch.local'
  | 'branch.remote'
  | 'branch.createdAt'
  | 'branch.updatedAt'
  | 'branch.parentId'
  | 'branch.syncs.id'
  | 'branch.syncs.namespace'
  | 'branch.syncs.entity'
  | 'branch.syncs.syncType'
  | 'branch.syncs.lastPushedChangeId'
  | 'branch.syncs.lastPushedAt'
  | 'branch.syncs.lastPulledAt'
  | 'branch.syncs.lastPullRemoteChangeId'
  | 'branch.syncs.remoteBackendId'
  | 'branch.syncs.enabled'
  | 'branch.syncs.createdAt'
  | 'branch.syncs.updatedAt'
  | 'branch.syncs.branchId'
  | 'branch.children.id'
  | 'branch.children.activated'
  | 'branch.children.fromChangeId'
  | 'branch.children.local'
  | 'branch.children.remote'
  | 'branch.children.createdAt'
  | 'branch.children.updatedAt'
  | 'branch.children.parentId'
  | 'branch.parent.id'
  | 'branch.parent.activated'
  | 'branch.parent.fromChangeId'
  | 'branch.parent.local'
  | 'branch.parent.remote'
  | 'branch.parent.createdAt'
  | 'branch.parent.updatedAt'
  | 'branch.parent.parentId',
  AiaoRxChangeRule
>;

/**
 * 排序字段
 */
export declare type AiaoRxChangeOrderByField =
  | 'id'
  | 'remoteId'
  | 'localId'
  | 'type'
  | 'transactionId'
  | 'namespace'
  | 'entity'
  | 'entityId'
  | 'tableSetSuffix'
  | 'inversePatch'
  | 'patch'
  | 'createdAt'
  | 'updatedAt'
  | 'revertChangedAt'
  | 'revertChangeId'
  | 'redoInvalidatedAt';

/**
 * 规则
 */
declare type AiaoRxBranchRule =
  | StringRules<AiaoRxBranch, 'id'>
  | BooleanRules<AiaoRxBranch, 'activated'>
  | StringRules<AiaoRxBranch, 'activeKey'>
  | NumberRules<AiaoRxBranch, 'fromChangeId'>
  | BooleanRules<AiaoRxBranch, 'local'>
  | BooleanRules<AiaoRxBranch, 'remote'>
  | DateRules<AiaoRxBranch, 'createdAt'>
  | DateRules<AiaoRxBranch, 'updatedAt'>
  | StringRules<AiaoRxBranch, 'parentId'>
  | RelationExistsRules<'changes', AiaoRxChangeRuleGroup>
  | RelationNumberRules<'changes.id', number>
  | RelationNumberRules<'changes.remoteId', number | null>
  | RelationNumberRules<'changes.localId', number | null>
  | RelationStringRules<'changes.type', string>
  | RelationUUIDRules<'changes.transactionId', UUID | null>
  | RelationStringRules<'changes.namespace', string>
  | RelationStringRules<'changes.entity', string>
  | RelationUUIDRules<'changes.entityId', AiaoRxEntityId>
  | RelationDateRules<'changes.createdAt', Date>
  | RelationDateRules<'changes.updatedAt', Date>
  | RelationDateRules<'changes.revertChangedAt', Date | null>
  | RelationNumberRules<'changes.revertChangeId', number | null>
  | RelationDateRules<'changes.redoInvalidatedAt', Date | null>
  | RelationStringRules<'changes.branchId', string | null>
  | RelationExistsRules<'syncs', AiaoRxSyncRuleGroup>
  | RelationStringRules<'syncs.id', string>
  | RelationStringRules<'syncs.namespace', string>
  | RelationStringRules<'syncs.entity', string>
  | RelationStringRules<'syncs.syncType', string>
  | RelationNumberRules<'syncs.lastPushedChangeId', number | null>
  | RelationDateRules<'syncs.lastPushedAt', Date | null>
  | RelationDateRules<'syncs.lastPulledAt', Date | null>
  | RelationNumberRules<'syncs.lastPullRemoteChangeId', number | null>
  | RelationStringRules<'syncs.remoteBackendId', string | null>
  | RelationBooleanRules<'syncs.enabled', boolean>
  | RelationDateRules<'syncs.createdAt', Date | null>
  | RelationDateRules<'syncs.updatedAt', Date | null>
  | RelationStringRules<'syncs.branchId', string>
  | RelationExistsRules<'children', AiaoRxBranchRuleGroup>
  | RelationStringRules<'children.id', string>
  | RelationBooleanRules<'children.activated', boolean>
  | RelationNumberRules<'children.fromChangeId', number | null>
  | RelationBooleanRules<'children.local', boolean>
  | RelationBooleanRules<'children.remote', boolean>
  | RelationDateRules<'children.createdAt', Date | null>
  | RelationDateRules<'children.updatedAt', Date | null>
  | RelationStringRules<'children.parentId', string | null>
  | RelationExistsRules<'parent', AiaoRxBranchRuleGroup>
  | RelationStringRules<'parent.id', string>
  | RelationBooleanRules<'parent.activated', boolean>
  | RelationNumberRules<'parent.fromChangeId', number | null>
  | RelationBooleanRules<'parent.local', boolean>
  | RelationBooleanRules<'parent.remote', boolean>
  | RelationDateRules<'parent.createdAt', Date | null>
  | RelationDateRules<'parent.updatedAt', Date | null>
  | RelationStringRules<'parent.parentId', string | null>;

/**
 * 规则组基类
 */
export declare type AiaoRxBranchRuleGroup = RuleGroupBase<
  typeof AiaoRxBranch,
  | 'id'
  | 'activated'
  | 'activeKey'
  | 'fromChangeId'
  | 'local'
  | 'remote'
  | 'createdAt'
  | 'updatedAt'
  | 'parentId'
  | 'changes'
  | 'changes.id'
  | 'changes.remoteId'
  | 'changes.localId'
  | 'changes.type'
  | 'changes.transactionId'
  | 'changes.namespace'
  | 'changes.entity'
  | 'changes.entityId'
  | 'changes.createdAt'
  | 'changes.updatedAt'
  | 'changes.revertChangedAt'
  | 'changes.revertChangeId'
  | 'changes.redoInvalidatedAt'
  | 'changes.branchId'
  | 'syncs'
  | 'syncs.id'
  | 'syncs.namespace'
  | 'syncs.entity'
  | 'syncs.syncType'
  | 'syncs.lastPushedChangeId'
  | 'syncs.lastPushedAt'
  | 'syncs.lastPulledAt'
  | 'syncs.lastPullRemoteChangeId'
  | 'syncs.remoteBackendId'
  | 'syncs.enabled'
  | 'syncs.createdAt'
  | 'syncs.updatedAt'
  | 'syncs.branchId'
  | 'children'
  | 'children.id'
  | 'children.activated'
  | 'children.fromChangeId'
  | 'children.local'
  | 'children.remote'
  | 'children.createdAt'
  | 'children.updatedAt'
  | 'children.parentId'
  | 'parent'
  | 'parent.id'
  | 'parent.activated'
  | 'parent.fromChangeId'
  | 'parent.local'
  | 'parent.remote'
  | 'parent.createdAt'
  | 'parent.updatedAt'
  | 'parent.parentId',
  AiaoRxBranchRule
>;

/**
 * 排序字段
 */
export declare type AiaoRxBranchOrderByField =
  'id' | 'activated' | 'fromChangeId' | 'local' | 'remote' | 'createdAt' | 'updatedAt';

/**
 * 静态类型
 */
export interface AiaoRxSyncStaticTypes {
  /**
   * id 类型
   */
  idType: string;
  /**
   * 查询选项
   */
  getOptions: string;
  /**
   * 查询选项
   */
  findOneOrFailOptions: FindOneOrFailOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>;
  /**
   * 查询选项
   */
  findOptions: FindOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>;
  /**
   * 查询选项
   */
  findOneOptions: FindOneOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>;
  /**
   * 查询选项
   */
  findAllOptions: FindAllOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>;
  /**
   * 查询选项
   */
  findByCursorOptions: FindByCursorOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup, AiaoRxSyncOrderByField>;
  /**
   * 查询选项
   */
  countOptions: CountOptions<typeof AiaoRxSync, AiaoRxSyncRuleGroup>;
}

/**
 * 初始化数据
 */
export interface AiaoRxSyncInitData {
  /**
   * id
   */
  id?: string;
  /**
   * 命名空间
   */
  namespace?: string;
  /**
   * 实体
   */
  entity?: string;
  /**
   * 同步类型
   * @default 'none'
   */
  syncType?: 'full' | 'filter' | 'querycache' | 'remote' | 'local' | 'none';
  /**
   * 最后推送的变更 ID
   */
  lastPushedChangeId?: number | null;
  /**
   * 最后推送时间
   */
  lastPushedAt?: Date | null;
  /**
   * 最后拉取时间
   */
  lastPulledAt?: Date | null;
  /**
   * 最后拉取的远程变更 ID
   */
  lastPullRemoteChangeId?: number | null;
  /**
   * 是否启用
   */
  enabled?: boolean;
  /**
   * 创建时间
   * @default new Date()
   */
  createdAt?: Date | null;
  /**
   * 更新时间
   * @default new Date()
   */
  updatedAt?: Date | null;
}

/**
 * 静态类型
 */
export interface AiaoRxMigrationStaticTypes {
  /**
   * id 类型
   */
  idType: number;
  /**
   * 查询选项
   */
  getOptions: number;
  /**
   * 查询选项
   */
  findOneOrFailOptions: FindOneOrFailOptions<
    typeof AiaoRxMigration,
    AiaoRxMigrationRuleGroup,
    AiaoRxMigrationOrderByField
  >;
  /**
   * 查询选项
   */
  findOptions: FindOptions<typeof AiaoRxMigration, AiaoRxMigrationRuleGroup, AiaoRxMigrationOrderByField>;
  /**
   * 查询选项
   */
  findOneOptions: FindOneOptions<typeof AiaoRxMigration, AiaoRxMigrationRuleGroup, AiaoRxMigrationOrderByField>;
  /**
   * 查询选项
   */
  findAllOptions: FindAllOptions<typeof AiaoRxMigration, AiaoRxMigrationRuleGroup, AiaoRxMigrationOrderByField>;
  /**
   * 查询选项
   */
  findByCursorOptions: FindByCursorOptions<
    typeof AiaoRxMigration,
    AiaoRxMigrationRuleGroup,
    AiaoRxMigrationOrderByField
  >;
  /**
   * 查询选项
   */
  countOptions: CountOptions<typeof AiaoRxMigration, AiaoRxMigrationRuleGroup>;
}

/**
 * 初始化数据
 */
export interface AiaoRxMigrationInitData {
  /**
   * id
   */
  id?: number;
  /**
   * 名称
   */
  name?: string;
  /**
   * 执行时间
   * @default new Date()
   */
  executedAt?: Date;
}

/**
 * 静态类型
 */
export interface AiaoRxChangeStaticTypes {
  /**
   * id 类型
   */
  idType: number;
  /**
   * 查询选项
   */
  getOptions: number;
  /**
   * 查询选项
   */
  findOneOrFailOptions: FindOneOrFailOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>;
  /**
   * 查询选项
   */
  findOptions: FindOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>;
  /**
   * 查询选项
   */
  findOneOptions: FindOneOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>;
  /**
   * 查询选项
   */
  findAllOptions: FindAllOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>;
  /**
   * 查询选项
   */
  findByCursorOptions: FindByCursorOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>;
  /**
   * 查询选项
   */
  countOptions: CountOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup>;
}

/**
 * 初始化数据
 */
export interface AiaoRxChangeInitData {
  /**
   * id
   */
  id?: number;
  /**
   * 远程 ID
   */
  remoteId?: number | null;
  /**
   * 类型
   */
  type?: string;
  /**
   * 事务 ID
   */
  transactionId?: UUID | null;
  /**
   * 命名空间
   */
  namespace?: string;
  /**
   * 实体
   */
  entity?: string;
  /**
   * 实体 ID
   */
  entityId?: AiaoRxEntityId;
  /**
   * 逆向补丁
   */
  inversePatch?: Record<string, unknown> | null;
  /**
   * 补丁
   */
  patch?: Record<string, unknown> | null;
  /**
   * 创建时间
   * @default new Date()
   */
  createdAt?: Date;
  /**
   * 更新时间
   * @default new Date()
   */
  updatedAt?: Date;
  /**
   * 撤销时间
   */
  revertChangedAt?: Date | null;
  /**
   * 撤销变更 ID
   */
  revertChangeId?: number | null;
  /**
   * Redo 失效时间
   */
  redoInvalidatedAt?: Date | null;
}

/**
 * 静态类型
 */
export interface AiaoRxBranchStaticTypes {
  /**
   * id 类型
   */
  idType: string;
  /**
   * 查询选项
   */
  getOptions: string;
  /**
   * 查询选项
   */
  findOneOrFailOptions: FindOneOrFailOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup, AiaoRxBranchOrderByField>;
  /**
   * 查询选项
   */
  findOptions: FindOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup, AiaoRxBranchOrderByField>;
  /**
   * 查询选项
   */
  findOneOptions: FindOneOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup, AiaoRxBranchOrderByField>;
  /**
   * 查询选项
   */
  findAllOptions: FindAllOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup, AiaoRxBranchOrderByField>;
  /**
   * 查询选项
   */
  findByCursorOptions: FindByCursorOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup, AiaoRxBranchOrderByField>;
  /**
   * 查询选项
   */
  countOptions: CountOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup>;
  /**
   * 查询的实体
   */
  entity: AiaoRxBranch;
}

/**
 * 初始化数据
 */
export interface AiaoRxBranchInitData {
  /**
   * id
   */
  id?: string;
  /**
   * 是否激活
   */
  activated?: boolean;
  /**
   * 来源变更 ID
   */
  fromChangeId?: number | null;
  /**
   * 是否本地
   */
  local?: boolean;
  /**
   * 是否远程
   */
  remote?: boolean;
  /**
   * 创建时间
   * @default new Date()
   */
  createdAt?: Date | null;
  /**
   * 更新时间
   * @default new Date()
   */
  updatedAt?: Date | null;
}
