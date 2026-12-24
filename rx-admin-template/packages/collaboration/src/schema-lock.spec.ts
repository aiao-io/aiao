import {
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  type EntityMetadataOptions,
  type EntityType
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { channelManifest } from './channel-entities.js';
import { Asset, assetEntities, assetEntitiesWith, planningEntities } from './client/team-entities.testing.js';
import type { SchemaManifest } from './model.js';
import {
  checkSchemaManifest,
  manifestDifferences,
  parseSchemaLock,
  planSchemaGeneration,
  schemaFingerprint,
  schemaLockEntry,
  schemaShape,
  unsupportedSchemaChanges,
  type SchemaLock
} from './schema-lock.js';

/** 编号 2 的注册清单（资产与 planning）；门禁与生成都要给出注册清单。 */
const registered = [...assetEntities, ...planningEntities];
const v1 = channelManifest(assetEntities, 1);
const v2 = channelManifest(registered, 2);
/** 已登记编号 2 的指纹表（含资产与 planning）。 */
const lockedV2 = async (): Promise<SchemaLock> => ({
  versions: [await schemaLockEntry(v1), await schemaLockEntry(v2)]
});

/** 改写一份清单的副本（各种改动的夹具）。 */
function edited(manifest: SchemaManifest, schemaVersion: number, change: (copy: SchemaManifest) => void) {
  const copy = structuredClone({ ...manifest, schemaVersion }) as SchemaManifest;
  change(copy);
  return copy;
}
const entityOf = (manifest: SchemaManifest, name: string) => manifest.entities.find(entity => entity.entity === name)!;
const fieldsOf = (manifest: SchemaManifest, name: string) =>
  entityOf(manifest, name).fields as unknown as Record<string, unknown>[];

/** 编号 3：给已登记的资产加一个字段 `serial`，默认可空、非必填。 */
const withField = (constraints: Record<string, unknown> = {}) =>
  edited(v2, 3, copy => {
    const asset = entityOf(copy, 'Asset') as unknown as { fields: Record<string, unknown>[] };
    const status = asset.fields.find(field => field['field'] === 'status')!;
    asset.fields.push({ ...status, field: 'serial', displayName: '序列号', ...constraints });
  });

type RelationOptions = NonNullable<EntityMetadataOptions['relations']>[number];
/** 注册清单：资产多一个可空字段 `serial` 与一个可空的单值关联 `spare`，字段的其余声明由用例给。 */
const assetsWithSerial = (declared: object = {}, relation: object = {}): EntityType[] => [
  ...assetEntitiesWith(
    [{ name: 'serial', type: PropertyType.string, displayName: '序列号', nullable: true, ...declared }],
    [
      {
        name: 'spare',
        displayName: '备用分类',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'AssetCategory',
        nullable: true,
        ...relation
      } as RelationOptions
    ]
  ),
  ...planningEntities
];

describe('数据模式清单的指纹表（ADMIN-US-246）', () => {
  it('指纹只看清单内容（不含编号），与键的顺序无关；记录实体与各记录字段的取值类型，不记约束', async () => {
    const reordered = JSON.parse(
      JSON.stringify(v2, (_key, value: unknown) =>
        value && typeof value === 'object' && !Array.isArray(value) ?
          Object.fromEntries(Object.entries(value).reverse())
        : value
      )
    ) as SchemaManifest;
    expect(await schemaFingerprint(reordered)).toBe(await schemaFingerprint(v2));
    expect(await schemaFingerprint({ ...v2, schemaVersion: 9 })).toBe(await schemaFingerprint(v2));
    expect(await schemaFingerprint(v2)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(await schemaFingerprint(v1)).not.toBe(await schemaFingerprint(v2));
    expect(schemaShape(v2)).toEqual({
      'assets/AssetCategory': { name: 'string', description: 'string' },
      'assets/Asset': {
        name: 'string',
        status: 'string',
        purchasePrice: 'number',
        purchaseDate: 'date',
        categoryId: 'uuid -> assets/AssetCategory'
      },
      'assets/AssetEvent': {
        summary: 'string',
        cost: 'number',
        happenedAt: 'date',
        assetId: 'uuid -> assets/Asset'
      },
      'planning/Project': { title: 'string', active: 'boolean' },
      'planning/Milestone': { label: 'string', points: 'integer', due: 'date', projectId: 'uuid -> planning/Project' }
    });
    const tightened = edited(v2, 3, copy => {
      fieldsOf(copy, 'Milestone').find(field => field['field'] === 'points')!['required'] = true;
    });
    expect(schemaShape(tightened)).toEqual(schemaShape(v2));
    expect(await schemaFingerprint(tightened)).not.toBe(await schemaFingerprint(v2));
  });

  it('指纹表只收形状正确、编号严格递增的行', async () => {
    const lock = await lockedV2();
    expect(parseSchemaLock(JSON.parse(JSON.stringify(lock)))).toEqual(lock);
    expect(() => parseSchemaLock({ versions: [...lock.versions].reverse() })).toThrow('strictly increasing');
    expect(() => parseSchemaLock({ versions: [{ ...lock.versions[0], fingerprint: 'md5:1' }] })).toThrow('fingerprint');
    expect(() => parseSchemaLock({ versions: [{ ...lock.versions[0], entities: { 'a/B': { c: 1 } } }] })).toThrow(
      'entities'
    );
    expect(() => parseSchemaLock([])).toThrow('versions');
  });
});

describe('本轮不支持的数据模式变更（ADMIN-US-246 AC#10）', () => {
  // 已登记编号 2 的清单含资产与项目；四份改动各提高编号到 3，另把项目换一个命名空间
  const changes: [string, SchemaManifest, string[]][] = [
    [
      '删掉项目实体',
      channelManifest(assetEntities, 3),
      ['planning/Project: workbench entity removed', 'planning/Milestone: workbench entity removed']
    ],
    [
      '删掉资产的一个字段',
      edited(v2, 3, copy => {
        const asset = entityOf(copy, 'Asset') as unknown as { fields: Record<string, unknown>[] };
        asset.fields = asset.fields.filter(field => field['field'] !== 'status');
      }),
      ['assets/Asset.status: field removed']
    ],
    [
      '给资产加一个必填字段',
      withField({ nullable: false, required: true }),
      ['assets/Asset.serial: field added to an existing workbench entity must be nullable and not required']
    ],
    [
      '给资产加一个没有值也不能为空的字段',
      withField({ nullable: false }),
      ['assets/Asset.serial: field added to an existing workbench entity must be nullable and not required']
    ],
    [
      '给资产加一个可空却必填的字段',
      withField({ required: true }),
      ['assets/Asset.serial: field added to an existing workbench entity must be nullable and not required']
    ],
    [
      '把项目的一个字段改成另一种取值类型',
      edited(v2, 3, copy => {
        fieldsOf(copy, 'Project').find(field => field['field'] === 'active')!['valueType'] = 'string';
      }),
      ['planning/Project.active: value type changed from "boolean" to "string"']
    ],
    [
      '把项目实体换一个命名空间',
      edited(v2, 3, copy => {
        (entityOf(copy, 'Project') as { namespace: string }).namespace = 'projects';
        const milestones = fieldsOf(copy, 'Project').find(field => field['field'] === 'milestones')!;
        (milestones['relation'] as Record<string, unknown>)['namespace'] = 'planning';
        const project = fieldsOf(copy, 'Milestone').find(field => field['field'] === 'project')!;
        (project['relation'] as Record<string, unknown>)['namespace'] = 'projects';
      }),
      [
        'planning/Project: workbench entity moved to namespace "projects"',
        'planning/Milestone.projectId: value type changed from "uuid -> planning/Project" to "uuid -> projects/Project"'
      ]
    ]
  ];

  it.each(changes)('%s：判为不支持，指出实体与字段并写明本轮不支持', async (_name, next, expected) => {
    const lock = await lockedV2();
    const found = unsupportedSchemaChanges(lock.versions[1], next);
    expect(found.map(line => line.split(' — ')[0])).toEqual(expected);
    for (const line of found) expect(line).toContain('not supported in this release');
    const plan = await planSchemaGeneration(next, lock, registered);
    expect(plan).toEqual({ kind: 'rejected', problems: found });
  });

  it('新增工作台实体与只改约束（必填、唯一、枚举取值）是本轮支持的变更：追加一行指纹', async () => {
    @Entity({
      name: 'Tag',
      namespace: 'planning',
      tableName: 'lock_tag',
      properties: [{ name: 'label', type: PropertyType.string, required: true }],
      relations: [{ name: 'project', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Project', mappedProperty: 'tags' }]
    })
    class Tag extends EntityBase {}
    const lock = await lockedV2();
    const added = channelManifest([...assetEntities, ...planningEntities, Tag as EntityType], 3);
    expect(unsupportedSchemaChanges(lock.versions[1], added)).toEqual([]);
    const tightened = edited(v2, 3, copy => {
      const label = fieldsOf(copy, 'Milestone').find(field => field['field'] === 'label')!;
      Object.assign(label, { unique: true });
    });
    expect(unsupportedSchemaChanges(lock.versions[1], tightened)).toEqual([]);
    const plan = await planSchemaGeneration(tightened, lock, registered);
    expect(plan).toEqual({
      kind: 'append',
      manifest: tightened,
      lock: { versions: [...lock.versions, await schemaLockEntry(tightened)] }
    });
  });
});

describe('给已有实体加可空字段（ADMIN-US-292）', () => {
  it('可空、非必填的字段与可空的单值关联：追加一行指纹，门禁通过', async () => {
    const lock = await lockedV2();
    const entities = assetsWithSerial();
    const next = channelManifest(entities, 3);
    expect(unsupportedSchemaChanges(lock.versions[1], next)).toEqual([]);
    const plan = await planSchemaGeneration(next, lock, entities);
    const locked = { versions: [...lock.versions, await schemaLockEntry(next)] };
    expect(plan).toEqual({ kind: 'append', manifest: next, lock: locked });
    expect(locked.versions[2].entities['assets/Asset']).toMatchObject({
      serial: 'string',
      spareId: 'uuid -> assets/AssetCategory'
    });
    expect(await checkSchemaManifest(next, next, locked, entities)).toEqual([]);
  });

  it('后加的字段带默认值或用在存储约束里：生成与门禁都拒绝，登记过这个字段之后再加默认值同样拒绝', async () => {
    const lock = await lockedV2();
    const locked = { versions: [...lock.versions, await schemaLockEntry(channelManifest(assetsWithSerial(), 3))] };
    const cases: [EntityType[], string][] = [
      [assetsWithSerial({ default: '无' }), 'assets/Asset.serial: a field added to an existing entity cannot'],
      [assetsWithSerial({ default: () => '无' }), 'assets/Asset.serial: a field added to an existing entity cannot'],
      [
        assetsWithSerial({ check: { operator: '!=', value: '' } }),
        'assets/Asset.serial: a field added to an existing entity cannot'
      ],
      [
        assetsWithSerial({}, { default: crypto.randomUUID() }),
        'assets/Asset.spareId: a field added to an existing entity cannot'
      ]
    ];
    for (const [entities, expected] of cases) {
      const next = channelManifest(entities, 3);
      const plan = await planSchemaGeneration(next, lock, entities);
      expect(plan).toEqual({ kind: 'rejected', problems: [expect.stringContaining(expected)] });
      // 清单里看不出默认值与存储约束：编号 3 已登记、内容也相同，照样拦下
      expect(await planSchemaGeneration(next, locked, entities)).toEqual(plan);
      expect(await checkSchemaManifest(next, next, locked, entities)).toEqual([expect.stringContaining(expected)]);
    }
  });

  it('登记过的后加字段收紧：改成必填放行，改成不可空拒绝（新设备重放加字段之前的新增会写不进去）', async () => {
    const lock = await lockedV2();
    const locked = { versions: [...lock.versions, await schemaLockEntry(channelManifest(assetsWithSerial(), 3))] };
    const required = assetsWithSerial({ required: true });
    expect(await planSchemaGeneration(channelManifest(required, 4), locked, required)).toMatchObject({
      kind: 'append'
    });
    const expected = expect.stringContaining(
      'assets/Asset.serial: a field added to an existing entity must stay nullable'
    );
    for (const entities of [
      assetsWithSerial({ nullable: false }),
      assetsWithSerial({ nullable: false, required: true })
    ]) {
      const next = channelManifest(entities, 4);
      expect(await planSchemaGeneration(next, locked, entities)).toEqual({ kind: 'rejected', problems: [expected] });
      const committed = { versions: [...locked.versions, await schemaLockEntry(next)] };
      expect(await checkSchemaManifest(next, next, committed, entities)).toEqual([expected]);
    }
  });

  it('一开始就有的字段带默认值不受影响', async () => {
    expect(getEntityMetadata(Asset).propertyMap.get('status')?.default).toBe('在用');
    expect(await checkSchemaManifest(v2, v2, await lockedV2(), registered)).toEqual([]);
  });
});

describe('清单的生成与门禁（ADMIN-US-246 AC#2 第四种、AC#10）', () => {
  it('生成：编号与内容都已登记时不追加；内容变了而编号没提高、编号低于已登记的、编号提高了内容却没变都判为失败', async () => {
    const lock = await lockedV2();
    expect(await planSchemaGeneration(v2, lock, registered)).toEqual({ kind: 'current', manifest: v2 });
    const sameVersion = edited(v2, 2, copy => {
      fieldsOf(copy, 'Milestone').find(field => field['field'] === 'points')!['required'] = true;
    });
    const unchanged = await planSchemaGeneration(sameVersion, lock, registered);
    expect(unchanged).toMatchObject({ kind: 'rejected' });
    expect(unchanged.kind === 'rejected' && unchanged.problems[0]).toContain(
      'content changed but the schema version was not raised: version 2'
    );
    expect(
      await planSchemaGeneration({ ...v1, schemaVersion: 1 }, { versions: [lock.versions[1]] }, assetEntities)
    ).toMatchObject({
      kind: 'rejected',
      problems: ['schema version 1 is lower than the latest locked version 2']
    });
    expect(await planSchemaGeneration({ ...v2, schemaVersion: 3 }, lock, registered)).toMatchObject({
      kind: 'rejected',
      problems: ['schema version raised to 3 but the content is the same as version 2']
    });
    expect(await planSchemaGeneration(v1, { versions: [] }, assetEntities)).toEqual({
      kind: 'append',
      manifest: v1,
      lock: { versions: [await schemaLockEntry(v1)] }
    });
  });

  it('门禁：清单与按注册清单生成的结果不同时失败并指出差异；内容改了而编号不变、指纹表缺行或有更高的编号同样失败', async () => {
    const lock = await lockedV2();
    expect(await checkSchemaManifest(v2, JSON.parse(JSON.stringify(v2)), lock, registered)).toEqual([]);
    const handEdited = edited(v2, 2, copy => {
      fieldsOf(copy, 'Asset').find(field => field['field'] === 'name')!['required'] = false;
    });
    const drift = await checkSchemaManifest(v2, handEdited, lock, registered);
    expect(drift[0]).toBe('schema/collaboration-schema.json differs from what the registration list generates:');
    expect(drift).toContain('  assets/Asset.name.required: expected true, found false');
    // 注册清单改了约束、清单也重新生成了，编号却没提高：指纹表里编号 2 的内容不是这一份
    const regenerated = edited(v2, 2, copy => {
      fieldsOf(copy, 'Asset').find(field => field['field'] === 'status')!['required'] = true;
    });
    expect(await checkSchemaManifest(regenerated, regenerated, lock, registered)).toEqual([
      expect.stringContaining('content changed but the schema version was not raised: version 2')
    ]);
    expect(await checkSchemaManifest(v2, v2, { versions: [lock.versions[0]] }, registered)).toEqual([
      'the lock has no entry for schema version 2; raise WORKBENCH_SCHEMA_VERSION and run the generator'
    ]);
    expect(await checkSchemaManifest(v1, v1, lock, assetEntities)).toEqual([
      'the lock already has schema version 2, higher than the built-in version 1'
    ]);
    expect(await checkSchemaManifest(v2, undefined, lock, registered)).toEqual([
      'schema/collaboration-schema.json is missing; run the generator'
    ]);
  });

  it('差异按实体与字段列出：缺的与多的实体、字段，改了的键', () => {
    expect(manifestDifferences(v2, v2)).toEqual([]);
    expect(manifestDifferences(v2, { ...v2, schemaVersion: 1 })).toEqual(['schemaVersion: expected 2, found 1']);
    expect(manifestDifferences(v2, v1)).toEqual([
      'schemaVersion: expected 2, found 1',
      'planning/Project: missing',
      'planning/Milestone: missing'
    ]);
    expect(manifestDifferences(v1, { ...v2, schemaVersion: 1 })).toEqual([
      'planning/Project: unexpected',
      'planning/Milestone: unexpected'
    ]);
    const removed = edited(v2, 2, copy => {
      const asset = entityOf(copy, 'Asset') as unknown as { fields: Record<string, unknown>[] };
      asset.fields = asset.fields.filter(field => field['field'] !== 'status');
    });
    expect(manifestDifferences(v2, removed)).toEqual(['assets/Asset.status: missing']);
    expect(manifestDifferences(v2, 'x')).toEqual(['the manifest is not a JSON object with schemaVersion and entities']);
  });
});
