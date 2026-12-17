/**
 * @fileoverview 本地仓库类型定义
 * 定义了 AiaoRx 系统实体在本地适配器中的仓库接口
 *
 * 更改说明：
 * - 删除了 LocalAiaoRxMigrationRepository 接口，因为该接口未被使用，属于冗余代码
 * - 清理了相关的 AiaoRxMigration 导入，以减少不必要的依赖
 * - 删除了 AiaoRxSyncRepository：全仓零引用，且 `export declare class` 在运行时模块里
 *   声明一个没人 emit 的类 —— 本文件未进 index.ts 的桶，够不着才没出事
 */
import { CountOptions, FindOptions } from '../repository/query-options.interface.js';
import type { AiaoRxAdapterLocalBase, IAiaoRxAdapter } from '../rx-adapter.js';
import type { AiaoRxBranch } from './branch.js';
import type { AiaoRxChange } from './change.js';
import type {
  AiaoRxBranchOrderByField,
  AiaoRxBranchRuleGroup,
  AiaoRxChangeOrderByField,
  AiaoRxChangeRuleGroup
} from './types.js';

/**
 * AiaoRxBranch 本地仓库接口
 */
export interface LocalAiaoRxBranchRepository {
  /**
   * find 查询
   * @param options - 查询选项
   * @returns 返回查询结果数组
   */
  find(
    options: FindOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup, AiaoRxBranchOrderByField>
  ): Promise<AiaoRxBranch[]>;
  /**
   * count 查询
   * @param options - 查询选项
   * @returns 返回查询结果数量
   */
  count(options: CountOptions<typeof AiaoRxBranch, AiaoRxBranchRuleGroup>): Promise<number>;

  /**
   * 创建实体
   * @param entity - 要创建的实体
   * @returns 返回创建后的实体
   */
  create(entity: InstanceType<typeof AiaoRxBranch>): Promise<InstanceType<typeof AiaoRxBranch>>;

  /**
   * 更新实体
   * @param entity - 要更新的实体
   * @param patch - 更新数据
   * @returns 返回更新后的实体
   */
  update(
    entity: InstanceType<typeof AiaoRxBranch>,
    patch: Partial<InstanceType<typeof AiaoRxBranch>>
  ): Promise<InstanceType<typeof AiaoRxBranch>>;

  /**
   * 删除实体
   * @param entity - 要删除的实体
   * @returns 返回删除的实体
   */
  remove(entity: InstanceType<typeof AiaoRxBranch>): Promise<InstanceType<typeof AiaoRxBranch>>;
}

/**
 * AiaoRxChange 本地仓库接口
 */
export interface LocalAiaoRxChangeRepository extends AiaoRxAdapterLocalBase, IAiaoRxAdapter {
  /**
   * find 查询
   * @param options - 查询选项
   * @returns 返回查询结果数组
   */
  find(
    options: FindOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup, AiaoRxChangeOrderByField>
  ): Promise<InstanceType<typeof AiaoRxChange>[]>;

  /**
   * count 查询
   * @param options - 查询选项
   * @returns 返回查询结果数量
   */
  count(options: CountOptions<typeof AiaoRxChange, AiaoRxChangeRuleGroup>): Promise<number>;

  /**
   * 创建实体
   * @param entity - 要创建的实体
   * @returns 返回创建后的实体
   */
  create(entity: InstanceType<typeof AiaoRxChange>): Promise<InstanceType<typeof AiaoRxChange>>;

  /**
   * 更新实体
   * @param entity - 要更新的实体
   * @param patch - 更新数据
   * @returns 返回更新后的实体
   */
  update(
    entity: InstanceType<typeof AiaoRxChange>,
    patch: Partial<InstanceType<typeof AiaoRxChange>>
  ): Promise<InstanceType<typeof AiaoRxChange>>;

  /**
   * 删除实体
   * @param entity - 要删除的实体
   * @returns 返回删除的实体
   */
  remove(entity: InstanceType<typeof AiaoRxChange>): Promise<InstanceType<typeof AiaoRxChange>>;
}
