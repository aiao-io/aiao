import { describe, expect, it } from 'vitest';
import { twinSchema } from './client/team-entities.testing.js';
import type { ChangeSet, Records, SchemaManifest } from './model.js';
import { planningSchema, uniqueFormsSchema } from './planning.testing.js';
import { assertRecordsFit } from './records-fit.testing.js';
import { assertChangesFit, namespaceOf, parseSchemaManifest, schemaModel, systemFieldOf } from './schema.js';
import { assetSchema, recordKeys } from './schema.testing.js';

/** 改写清单的副本：用来构造各种不合法的清单。 */
const edited = (change: (manifest: Record<string, unknown> & { entities: Record<string, unknown>[] }) => void) => {
  const copy = structuredClone(planningSchema) as unknown as Record<string, unknown> & {
    entities: Record<string, unknown>[];
  };
  change(copy);
  return copy;
};
const fieldsOf = (manifest: SchemaManifest, entity: string) =>
  schemaModel(manifest)
    .entity(entity)!
    .fields.map(field => field.name);

describe('数据模式清单', () => {
  it('记录字段只取普通属性与单值关联的外键，按清单顺序；系统字段、计算属性与一对多关联不进记录', () => {
    const model = schemaModel(assetSchema);
    expect(model.entities.map(entity => entity.entity)).toEqual(['AssetCategory', 'Asset', 'AssetEvent']);
    expect(fieldsOf(assetSchema, 'AssetCategory')).toEqual(['name', 'description']);
    expect(fieldsOf(assetSchema, 'Asset')).toEqual(['name', 'status', 'purchasePrice', 'purchaseDate', 'categoryId']);
    expect(fieldsOf(assetSchema, 'AssetEvent')).toEqual(['summary', 'cost', 'happenedAt', 'assetId']);
    expect(model.entity('Asset')!.field('categoryId')!.target).toBe('AssetCategory');
    expect(model.entity('Asset')!.field('category')).toBeUndefined();
    expect(model.entity('Asset')!.field('id')).toBeUndefined();
    expect(model.entities.map(entity => entity.title)).toEqual(['name', 'name', 'summary']);
    expect(fieldsOf(planningSchema, 'Milestone')).toEqual(['name', 'weight', 'dueOn', 'done', 'projectId', 'tagId']);
  });

  it('解析出的清单是全新对象，只含已知键，再解析一次不变', () => {
    const raw = structuredClone(assetSchema) as unknown as Record<string, unknown>;
    (raw['entities'] as Record<string, unknown>[])[0]['unknown'] = 'dropped';
    const parsed = parseSchemaManifest(raw);
    expect(parsed).toEqual(assetSchema);
    expect(parseSchemaManifest(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it.each([
    ['顶层多余的键', edited(value => (value['extra'] = 1))],
    ['版本号为 0', edited(value => (value['schemaVersion'] = 0))],
    ['版本号不是整数', edited(value => (value['schemaVersion'] = 1.5))],
    ['没有实体', edited(value => (value['entities'] = []))],
    ['字段描述格式错误', edited(value => (value.entities[0]['dtoVersion'] = 2))],
    ['实体名重复', edited(value => value.entities.push(structuredClone(value.entities[0])))],
    ['实体名不是安全标识', edited(value => (value.entities[2]['entity'] = '__proto__'))],
    ['关联指向清单外的实体', edited(value => value.entities.splice(2, 1))]
  ])('拒绝不合法的清单：%s', (_name, manifest) => {
    expect(() => parseSchemaManifest(manifest)).toThrow(expect.objectContaining({ code: 'invalid' }));
  });

  it('命名空间与实体名、变更单元同一字符集：连同指向它的关联一起改成不安全的标识也被拒绝', () => {
    for (const namespace of ['bad/name', 'has space', '1leading', '__proto__']) {
      const manifest = edited(value => {
        for (const entity of value.entities) {
          entity['namespace'] = namespace;
          for (const field of entity['fields'] as Record<string, unknown>[]) {
            const relation = field['relation'] as Record<string, unknown> | undefined;
            if (relation) relation['namespace'] = namespace;
          }
        }
      });
      expect(() => parseSchemaManifest(manifest), namespace).toThrow(
        expect.objectContaining({ code: 'invalid', details: { entity: 'Project' } })
      );
    }
  });

  it('拒绝协作记录无法承载的字段类型（数组、键值、JSON 等）', () => {
    const manifest = edited(value => {
      const fields = value.entities[0]['fields'] as Record<string, unknown>[];
      const code = fields.find(field => field['field'] === 'code')!;
      Object.assign(code, { valueType: 'stringArray', cardinality: 'multiple' });
    });
    expect(() => parseSchemaManifest(manifest)).toThrow('数据模式清单包含协作不支持的字段类型');
  });

  it('拒绝加密的记录字段与单值关联并定位到实体与字段（ADMIN-US-246）：服务端只见密文，查不了必填与唯一，也合并不了', () => {
    const property = edited(value => {
      const fields = value.entities[0]['fields'] as Record<string, unknown>[];
      fields.find(field => field['field'] === 'code')!['encrypted'] = true;
    });
    expect(() => parseSchemaManifest(property)).toThrow(
      expect.objectContaining({
        code: 'invalid',
        message: '数据模式清单包含加密字段',
        details: { entity: 'Project', field: 'code' }
      })
    );
    const relation = edited(value => {
      const milestone = value.entities.find(entity => entity['entity'] === 'Milestone')!;
      const fields = milestone['fields'] as Record<string, unknown>[];
      fields.find(field => field['field'] === 'project')!['encrypted'] = true;
    });
    expect(() => parseSchemaManifest(relation)).toThrow(
      expect.objectContaining({
        code: 'invalid',
        message: '数据模式清单包含加密字段',
        details: { entity: 'Milestone', field: 'projectId' }
      })
    );
    // 系统字段与计算属性不进记录，不受这一条约束；清单里现有的字段全部是 false
    expect(() => parseSchemaManifest(planningSchema)).not.toThrow();
    expect(
      assetSchema.entities.flatMap(entity => entity.fields).filter(field => 'encrypted' in field && field.encrypted)
    ).toEqual([]);
  });

  it('命名空间按实体取自清单，未知实体被拒绝', () => {
    expect(namespaceOf(assetSchema)('Asset')).toBe('assets');
    expect(namespaceOf(planningSchema)('Tag')).toBe('planning');
    expect(() => namespaceOf(assetSchema)('Tag')).toThrow('实体不受支持');
  });

  it('网络输入的记录与变更只能用清单里的实体、命名空间与记录字段', () => {
    const records: Records = { p: { entity: 'Project', fields: { title: 'A', code: null } } };
    expect(() => assertRecordsFit(planningSchema, records)).not.toThrow();
    expect(() => assertRecordsFit(planningSchema, { p: { entity: 'Asset', fields: {} } })).toThrow('实体不受支持');
    expect(() => assertRecordsFit(planningSchema, { p: { entity: 'Project', fields: { id: 'x' } } })).toThrow(
      '字段不受支持'
    );
    const change: ChangeSet = {
      namespace: 'planning',
      entity: 'Milestone',
      entityId: 'm',
      operation: 'update',
      patch: { projectId: 'p' },
      inversePatch: { projectId: 'q' }
    };
    expect(() => assertChangesFit(planningSchema, [change])).not.toThrow();
    for (const wrong of [
      { ...change, namespace: 'assets' },
      { ...change, entity: 'Unknown' },
      { ...change, patch: { project: 'p' } },
      { ...change, inversePatch: { id: 'm' } }
    ])
      expect(() => assertChangesFit(planningSchema, [wrong]), JSON.stringify(wrong)).toThrow();
  });

  it('系统字段（主键除外）随 working-tree 的落库形态出现在单元与记录里：按清单接受，但不是记录字段，不参与检查与键索引', () => {
    const asset = schemaModel(assetSchema).entity('Asset')!;
    expect(asset.system).toEqual(['createdAt', 'updatedAt', 'createdBy', 'updatedBy']);
    expect(['name', 'categoryId', 'createdAt', 'updatedBy'].map(name => asset.accepts(name))).toEqual([
      true,
      true,
      true,
      true
    ]);
    expect(['id', 'category', 'events', 'unknown'].map(name => asset.accepts(name))).toEqual([
      false,
      false,
      false,
      false
    ]);
    expect(asset.field('createdAt')).toBeUndefined();
    const system = systemFieldOf(assetSchema);
    expect([system('Asset', 'updatedAt'), system('Asset', 'name'), system('Tag', 'updatedAt')]).toEqual([
      true,
      false,
      false
    ]);
    // sqlite-wasm 上 working-tree 捕获的插入单元：整行字段，含审计时间（ISO 文本）与审计主体
    const captured: ChangeSet = {
      namespace: 'assets',
      entity: 'Asset',
      entityId: 'a1',
      operation: 'insert',
      patch: {
        name: '工作站',
        status: '在用',
        purchasePrice: 120,
        purchaseDate: '2026-11-16T00:00:00.000Z',
        createdAt: '2026-11-18T03:04:05.678Z',
        updatedAt: '2026-11-18T03:04:05.678Z',
        createdBy: 'user-1',
        updatedBy: 'user-1',
        categoryId: 'c1'
      },
      inversePatch: null
    };
    expect(() => assertChangesFit(assetSchema, [captured])).not.toThrow();
    expect(() => assertRecordsFit(assetSchema, { a1: { entity: 'Asset', fields: captured.patch! } })).not.toThrow();
    expect(() => assertChangesFit(assetSchema, [{ ...captured, patch: { ...captured.patch, id: 'a1' } }])).toThrow(
      '字段不受支持'
    );
    expect(recordKeys(assetSchema, { entity: 'Asset', fields: captured.patch! })).toEqual([
      { kind: 'unique', entity: 'Asset', field: 'name', value: '"工作站"' },
      { kind: 'reference', entity: 'Asset', field: 'categoryId', value: 'c1' }
    ]);
  });

  it('字段是否唯一：照描述里声明的；一对一关联描述里没有声明，照关联种类算唯一；多对一不算', () => {
    const asset = schemaModel(twinSchema).entity('Asset');
    expect(asset?.field('twinId')?.descriptor).toMatchObject({ unique: false, relation: { kind: '1:1' } });
    expect(asset?.fields.filter(field => field.unique).map(field => field.name)).toEqual(['name', 'twinId']);
  });

  it('键索引收唯一字段的非缺失取值与单值关联指向的标识', () => {
    expect(
      recordKeys(planningSchema, {
        entity: 'Milestone',
        fields: { name: '  ', projectId: 'p1', tagId: null }
      })
    ).toEqual([{ kind: 'reference', entity: 'Milestone', field: 'projectId', value: 'p1' }]);
    expect(recordKeys(planningSchema, { entity: 'Project', fields: { title: 'Alpha', code: ' ', budget: 1 } })).toEqual(
      [{ kind: 'unique', entity: 'Project', field: 'title', value: '"Alpha"' }]
    );
  });

  it('唯一键按归一后的取值收录：布尔 0 / 1 记为 false / true，有确定时刻的 ISO 日期记为该时刻的 toISOString 形态', () => {
    const keys = (fields: Record<string, string | number | boolean>) =>
      recordKeys(uniqueFormsSchema, { entity: 'Slot', fields }).map(key => `${key.field}=${key.value}`);
    expect(keys({ startsAt: '2026-03-01T08:00:00+08:00', pinned: 1 })).toEqual([
      'startsAt="2026-03-01T00:00:00.000Z"',
      'pinned=true'
    ]);
    expect(keys({ startsAt: '2026-03-01', pinned: 0 })).toEqual([
      'startsAt="2026-03-01T00:00:00.000Z"',
      'pinned=false'
    ]);
    expect(keys({ startsAt: '0050-01-01T23:59:59.999-00:30', pinned: false })).toEqual([
      'startsAt="0050-01-02T00:29:59.999Z"',
      'pinned=false'
    ]);
    // 不带时区的日期时间与其他写法按各环境的本地时间解读，时刻不确定：原样收录
    expect(keys({ startsAt: '2026-03-01T08:00:00' })).toEqual(['startsAt="2026-03-01T08:00:00"']);
    expect(keys({ startsAt: '2026-03-01 08:00:00Z' })).toEqual(['startsAt="2026-03-01 08:00:00Z"']);
  });
});
