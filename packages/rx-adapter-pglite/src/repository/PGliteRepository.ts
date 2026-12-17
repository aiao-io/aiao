import {
  CountOptions,
  EntityStaticType,
  EntityType,
  FindAllOptions,
  FindOptions,
  getEntityMetadata,
  getEntityStatus,
  IRepository,
  toStorageConstraintViolationError,
  tryGetEntityStatus
} from '@aiao/rx';
import generate_entity_delete_sql from '../entity/delete_sql.js';
import generate_entity_insert_sql from '../entity/insert_sql.js';
import generate_entity_update_sql from '../entity/update_sql.js';
import { AiaoRxAdapterPGliteError, getMonotonicUpdatedAt } from '../pglite.utils.js';
import { generate_count_sql, generate_find_sql } from '../query/query_sql.js';
import { dispatchUnloggedRemovals } from '../unlogged-removal-events.js';
import { PGliteRepositoryBase } from './PGliteRepositoryBase.js';
import { toUniqueViolationError } from './unique-violation.js';

export class PGliteRepository<T extends EntityType> extends PGliteRepositoryBase<T> implements IRepository<T> {
  async get(id: EntityStaticType<T, 'idType'>): Promise<InstanceType<T>> {
    const query: FindOptions<T> = {
      where: {
        combinator: 'and',
        rules: [{ field: 'id', operator: '=', value: id }]
      }
    };
    const d = await this.findOne(query);
    if (!d) throw new AiaoRxAdapterPGliteError(`Entity (${id}) not found`);
    return d;
  }

  async findOne(options: EntityStaticType<T, 'findOneOptions'>): Promise<InstanceType<T> | undefined> {
    const findOptions = { ...options, limit: 1, offset: 0 } as EntityStaticType<T, 'findOptions'>;
    const d = await this.find(findOptions);
    return d[0];
  }

  async find(options: EntityStaticType<T, 'findOptions'>): Promise<InstanceType<T>[]> {
    const { sql, params } = generate_find_sql(this.adapter, this.metadata, options as unknown as FindOptions);
    const result = await this.adapter.query<Record<string, unknown>>(sql, params);
    return this.addQueryCache(result);
  }

  async findAll(options: EntityStaticType<T, 'findAllOptions'>): Promise<InstanceType<T>[]> {
    const { sql, params } = generate_find_sql(this.adapter, this.metadata, options as unknown as FindAllOptions);
    const result = await this.adapter.query<Record<string, unknown>>(sql, params);
    return await this.addQueryCache(result);
  }

  async count(options: EntityStaticType<T, 'countOptions'>): Promise<number> {
    const { sql, params } = generate_count_sql(this.adapter, this.metadata, options as unknown as CountOptions);
    const result = await this.adapter.query<{ count: string | number }>(sql, params);
    return Number(result.rows[0].count);
  }

  async create(entity: InstanceType<T>): Promise<InstanceType<T>> {
    // INSERT 读的就是这一刻的字段值：生成器在第一个 await 之前同步取值
    const submitted = { ...entity };
    // 插件写系统表（迁移记录等）传进来的是没挂载的普通对象：没有编辑序号可记，也没有缓存实例要收尾
    const mark = tryGetEntityStatus(entity)?.writeMark(submitted);
    const { sql, params } = await generate_entity_insert_sql(this.metadata, this.adapter.tableSet, entity, {
      ...this.rx.context,
      encryption: this.adapter.encryptionContext
    });
    let result;
    try {
      result = await this.adapter.writeQuery(sql, params);
    } catch (error) {
      throw this.#normalizeWriteError(error, entity);
    }
    await this.addQueryCache(result, true, mark === undefined ? undefined : new Map([[entity, { submitted, mark }]]));
    return entity;
  }

  async update(entity: InstanceType<T>, patch: Partial<InstanceType<T>>): Promise<InstanceType<T>> {
    const pending = tryGetEntityStatus(entity)?.prepareUpdate(patch);
    try {
      const { sql, params } = await generate_entity_update_sql(this.metadata, this.adapter.tableSet, entity, patch, {
        ...this.rx.context,
        updatedAt: getMonotonicUpdatedAt(entity),
        encryption: this.adapter.encryptionContext
      });
      let result;
      try {
        result = await this.adapter.writeQuery(sql, params);
      } catch (error) {
        throw this.#normalizeWriteError(error, entity);
      }
      await this.addQueryCache(result, true, pending?.apply);
      return entity;
    } finally {
      pending?.release();
    }
  }

  async remove(entity: InstanceType<T>): Promise<InstanceType<T>> {
    const status = getEntityStatus(entity);
    if (status.local !== true) {
      const meta = getEntityMetadata(entity);
      throw new AiaoRxAdapterPGliteError(`Remove Error${meta.name}(${entity.id}) not saved local.`);
    }

    const { sql, params } = generate_entity_delete_sql(this.metadata, this.adapter.tableSet, entity);
    await this.adapter.writeQuery(sql, params);
    dispatchUnloggedRemovals(this.adapter, [entity], new Date());

    status.origin = structuredClone({ ...entity });
    status.modified = false;
    status.removed = true;
    status.local = false;

    return entity;
  }

  /**
   * 写入违约归一：唯一属性冲突（23505）→ AiaoRxUniqueViolationError，与 sqlite-core 仓储同一契约；
   * 其余交给存储约束归一：CHECK（23514）→ AiaoRxCheckViolationError、区间排他（23P01）→ AiaoRxExclusionViolationError。
   */
  #normalizeWriteError(error: unknown, entity: InstanceType<T>): unknown {
    const unique = toUniqueViolationError(error, this.metadata);
    if (unique !== error) return unique;
    return toStorageConstraintViolationError(error, this.metadata, [entity as unknown as Record<string, unknown>]);
  }
}
