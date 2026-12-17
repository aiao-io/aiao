/**
 * @fileoverview AiaoRx Graph 插件
 * 图数据库插件入口，提供 GraphRepository 注册和能力扩展
 *
 * @module rx-plugin-graph
 */

import { AiaoRx, AiaoRxPluginBase, IAiaoRxPlugin, Plugin } from '@aiao/rx';
import type { LifecycleScope } from '@aiao/utils';
import { GraphRepository } from './GraphRepository.js';
import { graphEdgeEntityFactory } from './graph-edge-entity.factory.js';
import { EntityMetadataGraphFeatures } from './graph-metadata.interface.js';

type AiaoRxPluginGraphOptions = object;

export class AiaoRxPluginGraph extends AiaoRxPluginBase implements IAiaoRxPlugin {
  readonly lifecycle = 'scoped' as const;
  name: Uncapitalize<string> = 'graph';

  install(scope: LifecycleScope) {
    // 传 scope：断开连接时这条注册跟着一起撤销。改造前这里注册完就不再有人管，
    // 断连后 GraphRepository 仍挂在 rx 上，指向的却是一个已经拆掉的纪元。
    this.rx.repository(
      'GraphRepository',
      {
        entityGenerator: graphEdgeEntityFactory,
        class: GraphRepository,
        // 规则形式按行判定落在门面写入口上（US-029）；边是 addEdge() 直写边表的，判定管不到
        unsupportedPermissionRules:
          'addEdge() / removeEdge() 直写边表、不经门面写入口，规则判定管不到这些写；节点权限请用 both / system 简写。'
      },
      scope
    );
  }
}

declare module '@aiao/rx' {
  interface AiaoRx {
    graph: AiaoRxPluginGraph;
  }
  /**
   * 把 `GraphRepository` 登进门面轴注册表
   *
   * @remarks
   * 与上面 `install()` 里的 `rx.repository('GraphRepository', …)` 成对：
   * 那一处是运行期登记，这一处是类型登记。少了它，`@Entity({ repository: 'GraphRepository' })`
   * 只能落到 `AiaoRxRepositoryName` 的 `(string & {})` 那一支，补全里一个字都没有。
   */
  interface AiaoRxRepositories {
    GraphRepository: typeof GraphRepository;
  }
  /**
   * 扩展 EntityMetadataFeatures，添加 graph 字段
   */
  interface EntityMetadataFeatures {
    /**
     * Graph 特性配置
     * 由 rx-plugin-graph 插件提供
     */
    graph?: EntityMetadataGraphFeatures;
  }
}

export const aiaoRxPluginGraph: Plugin<AiaoRxPluginGraphOptions> = (db: AiaoRx) => new AiaoRxPluginGraph(db);
