import {
  EntityMetadata,
  EntityStaticType,
  EntityType,
  getEntityStatus,
  getEntityStorageMetadata,
  RepositoryBase
} from '@aiao/rx';
import { Results } from '@electric-sql/pglite';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { getEntityObjectFromResult } from '../pglite.utils.js';
import generate_query_find_by_row_ids_sql from '../query/find_by_row_ids_sql.js';
import { decodeAiaoRxChangeRow, isAiaoRxChangeMetadata } from '../system/change-row.js';

export class PGliteRepositoryBase<T extends EntityType> extends RepositoryBase<T> {
  public readonly metadata!: EntityMetadata;

  constructor(
    protected adapter: AiaoRxAdapterPGlite,
    EntityType: T
  ) {
    super(adapter.rx, EntityType);
    this.metadata = getEntityStorageMetadata(adapter.rx, EntityType);
  }

  /**
   * 通过行 ID 列表查询实体
   * 用于 handle_rx_change 中根据 NOTIFY 事件的 rowIds 查询实体
   *
   * @param rowIds - 行 ID 数组（string | number）
   * @returns 实体数组
   */
  async findByRowIds(rowIds: Array<string | number>): Promise<InstanceType<T>[]> {
    if (rowIds.length === 0) return [];
    const { sql, params } = generate_query_find_by_row_ids_sql(this.metadata, this.adapter.tableSet, rowIds);
    const result = await this.adapter.query(sql, params);
    return await this.addQueryCache(result);
  }

  /**
   * 把结果行合进身份映射。
   *
   * @param result - 查询或写入回执
   * @param forcedUpdate - 命中缓存的实体按外部数据刷新（脏实体逐字段避让本地编辑）
   * @param submissions - 写入回执专用：本次写入的提交记录（提交值 + 提交时的编辑序号，按被写的实体索引），
   *   命中的实体按 `EntityStatus.applyWriteResult` 收尾，以返回行推进基线并保留提交之后的新编辑
   */
  protected async addQueryCache(
    result: Results<Record<string, unknown>>,
    forcedUpdate = true,
    submissions?:
      | ReadonlyMap<InstanceType<T>, { readonly submitted: object; readonly mark: number }>
      | ((data: Partial<InstanceType<T>>) => void)
  ): Promise<InstanceType<T>[]> {
    return await Promise.all(
      result.rows.map(async row => {
        const rawData = await getEntityObjectFromResult(this.metadata, row, this.adapter.encryptionContext);
        const data = isAiaoRxChangeMetadata(this.metadata) ? decodeAiaoRxChangeRow(this.adapter, rawData) : rawData;
        const id = data['id'] as EntityStaticType<T, 'idType'>;
        const entityData = data as unknown as InstanceType<T>;
        let entity: InstanceType<T>;
        if (super.hasEntityRef(id)) {
          // 同下面那条边界：`getEntityRef` 也已如实返回 `EntityInstanceType<T>`。
          entity = super.getEntityRef(id)! as InstanceType<T>;
          this.#settleCachedEntity(entity, entityData, forcedUpdate, submissions);
        } else {
          // `RepositoryBase.createEntityRef` 现在如实返回实例类型（从前是塌陷成 `any` 的
          // `InstanceType<T>`）。本包这条链上的 `InstanceType<T>` 还没跟着改——改它会一路
          // 推到 `IRepository` 的返回类型，属于 `EntityType` 形状本身的问题，不在本轮范围内。
          // 这个断言就是那条边界：上游已经说真话了，下游还没有。
          entity = this.createEntityRef(entityData) as InstanceType<T>;
        }
        const state = getEntityStatus(entity);
        state.local = true;
        // 行在库里就不是已删除：重新写入的实例可能还带着 remove() 留下的标记
        state.removed = false;
        // 命中缓存的实例可能带着未保存编辑（`mergeExternal` 已保留它们）：只在没有差异时归零脏标记，
        // 否则之后的 `save()` 会因 `modified === false` 成为空操作
        if (Object.keys(state.patch).length === 0) state.modified = false;
        return entity!;
      })
    );
  }

  /** 已缓存实体：写入回执按提交值收尾，其余按外部数据刷新 */
  #settleCachedEntity(
    entity: InstanceType<T>,
    data: InstanceType<T>,
    forcedUpdate: boolean,
    submissions:
      | ReadonlyMap<InstanceType<T>, { readonly submitted: object; readonly mark: number }>
      | ((data: Partial<InstanceType<T>>) => void)
      | undefined
  ): void {
    if (typeof submissions === 'function') return submissions(data);
    const submission = submissions?.get(entity);
    if (submission) return getEntityStatus(entity).applyWriteResult(data, submission.submitted, submission.mark);
    if (forcedUpdate) super.updateEntity(entity, data);
  }
}
