import { AiaoRx, AiaoRxUniqueViolationError, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../index.js';

/**
 * `unique: true` 属性的唯一冲突在 PGlite 上同样归一成 {@link AiaoRxUniqueViolationError}（与 sqlite-core 仓储同一契约），
 * rx-model 据此把保存失败归到属性上。
 */
@Entity({
  name: 'UniqueCategory',
  namespace: 'assets',
  tableName: 'asset_category',
  properties: [{ name: 'label', columnName: 'name', type: PropertyType.string, unique: true }]
})
class UniqueCategory extends EntityBase {
  declare label: string;
}

/** 唯一索引名 `idx_<命名空间>_<表名>_<属性名>` 超过 63 字节：PG 建索引时截断，违约里报的也是截断后的名字。 */
@Entity({
  name: 'LongNamedCategory',
  namespace: 'assets',
  tableName: 'asset_category_with_a_rather_long_physical_table_name',
  properties: [{ name: 'labelWithAnEvenLongerPropertyName', type: PropertyType.string, unique: true }]
})
class LongNamedCategory extends EntityBase {
  declare labelWithAnEvenLongerPropertyName: string;
}

describe.sequential('PGliteRepository 唯一属性冲突', () => {
  let rx: AiaoRx;

  beforeAll(async () => {
    rx = new AiaoRx({
      dbName: `pglite-unique-violation-${Date.now()}`,
      context: { userId: 'userId' },
      entities: [UniqueCategory, LongNamedCategory],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    await rx.connect('pglite');
  });

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  const category = async (label: string, save = true) => {
    const entity = new UniqueCategory();
    entity.label = label;
    if (save) await entity.save();
    return entity;
  };

  it('新增重复值：归一为 AiaoRxUniqueViolationError 并指向属性名，保留原始错误', async () => {
    await category('办公设备');
    const duplicate = await category('办公设备', false);

    const error = await duplicate.save().then(
      () => undefined,
      (cause: unknown) => cause
    );

    expect(error).toBeInstanceOf(AiaoRxUniqueViolationError);
    expect(error).toMatchObject({ namespace: 'assets', entity: 'UniqueCategory', field: 'label' });
    expect((error as AiaoRxUniqueViolationError).cause).toMatchObject({ code: '23505' });
  });

  it('把已保存记录改成另一条记录占用的值：同样归一', async () => {
    await category('网络设备');
    const other = await category('安防设备');
    other.label = '网络设备';

    await expect(other.save()).rejects.toMatchObject({
      name: 'AiaoRxUniqueViolationError',
      namespace: 'assets',
      entity: 'UniqueCategory',
      field: 'label'
    });
  });

  it('唯一索引名超过 63 字节被 PG 截断时，仍归到对应属性', async () => {
    const first = new LongNamedCategory();
    first.labelWithAnEvenLongerPropertyName = 'same';
    await first.save();
    const duplicate = new LongNamedCategory();
    duplicate.labelWithAnEvenLongerPropertyName = 'same';

    await expect(duplicate.save()).rejects.toMatchObject({
      name: 'AiaoRxUniqueViolationError',
      entity: 'LongNamedCategory',
      field: 'labelWithAnEvenLongerPropertyName'
    });
  });
});
