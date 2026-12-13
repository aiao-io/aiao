/**
 * @fileoverview US-039 — 整库一个作用域：实体声明 `access: { scope: 'database' }`，写判定按实例的
 * `RxDBOptions.access.scope` 查授权快照，不读前像。
 *
 * unit 层的替身适配器不存行（同 `entity-access-enforcement.spec.ts`）：仓储桩按 id 交出前像，断言的是写有没有发出去、
 * 前像读没读。库里的行原样与各本地后端一致由 PGlite / SQLite 集成层的同名用例验证（AC#8）。
 *
 * 1. AC#1 快照有 `team:t1` 的 `edit`：各入口的增删改全部放行，update / delete 不读前像；
 * 2. AC#2 只有 `read`：都被拒，违规带作用域、所需权限与原因；含一条违规的批量一条都不写；
 * 3. AC#3 快照未取到：fail-closed，原因是授权未知；
 * 4. AC#4 实体声明库级作用域而实例没给作用域键、作用域键为空、声明形状不对，都在配置期报错；
 * 5. 与按属性作用域的实体同在一个实例里，各按各的声明判定。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EntityBase } from '../../entity/entity-base.js';
import {
  getEntityAccessScope,
  isPermissionRuleViolation,
  PermissionDeniedError,
  type PermissionRuleViolation
} from '../../entity/entity-permissions.js';
import { Entity } from '../../entity/entity.decorator.js';
import { ENTITY_STATIC_TYPES, type EntityType, type UUID } from '../../entity/entity.interface.js';
import {
  PropertyType,
  SyncType,
  type EntityMetadataOptions,
  type EntityPropertyMetadataOptions
} from '../../entity/metadata-options.interface.js';
import { transitionMetadata } from '../../entity/metadata-transition.js';
import { validateEntityMetadata } from '../../entity/metadata-validate.js';
import { assertReorderRule } from '../../entity/permission-rules.js';
import { RxDBGrantSnapshot } from '../../grants/grant-snapshot.js';
import { RxDBGrantState } from '../../grants/grant-state.js';
import type { IRepository } from '../../repository/repository.interface.js';
import { getEntityMetadata, uuid } from '../../rxdb-utils.js';
import { RxDB } from '../../RxDB.js';
import { RxDBError } from '../../RxDBError.js';
import { registerRxDBTeardown } from '../fixtures/rxdb-lifecycle.js';
import { createMockAdapter, createTestDB, type MockLocalAdapter } from '../fixtures/test-db-setup.js';

const { trackRxDB } = registerRxDBTeardown();

const TEAM = 'team:t1';

const PROPERTIES: EntityPropertyMetadataOptions[] = [
  { name: 'title', type: PropertyType.string },
  { name: 'tenantId', type: PropertyType.string }
];

const EDIT_RULES = {
  create: { requires: 'edit' },
  update: { requires: 'edit' },
  delete: { requires: 'edit' }
} as const;

/** 库里每一行都属于实例的作用域：实体上没有承载作用域的列 */
@Entity({
  name: 'TeamAsset',
  properties: [{ name: 'title', type: PropertyType.string }],
  access: { scope: 'database' },
  permissions: EDIT_RULES
})
class TeamAsset extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare title: string;
}

@Entity({
  name: 'TeamTask',
  properties: [{ name: 'title', type: PropertyType.string }],
  access: { scope: 'database' },
  permissions: EDIT_RULES
})
class TeamTask extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare title: string;
}

/** 同一个实例里按属性判的实体：US-029 的形状 */
@Entity({
  name: 'TenantAsset',
  properties: PROPERTIES,
  access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
  permissions: EDIT_RULES
})
class TenantAsset extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare title: string;
  declare tenantId: string;
}

type Titled = EntityBase & { title: string };
type TitledType = EntityType & (new () => Titled);

const ENTITIES = [TeamAsset, TeamTask, TenantAsset] as const;

const EDITOR = [
  { scope: TEAM, permissions: ['read', 'edit'] },
  { scope: 'tenant:a', permissions: ['read', 'edit'] }
];
const READER = [
  { scope: TEAM, permissions: ['read'] },
  { scope: 'tenant:a', permissions: ['read', 'edit'] }
];

interface Context {
  rxdb: RxDB;
  adapter: MockLocalAdapter;
  stores: Map<EntityType, Titled[]>;
  repositories: Map<EntityType, IRepository<EntityType>>;
  cleanup: () => Promise<void>;
}

const idsOf = (options: unknown): readonly unknown[] => {
  const rules = (options as { where?: { rules?: { field: string; operator: string; value: unknown }[] } }).where?.rules;
  const idRule = rules?.find(rule => rule.field === 'id');
  if (!idRule) return [];
  return idRule.operator === 'in' ? (idRule.value as unknown[]) : [idRule.value];
};

const setup = async (): Promise<Context> => {
  const { rxdb, adapter, cleanup } = await createTestDB({ entities: [...ENTITIES], access: { scope: TEAM } });
  adapter.stubEntityRepository(RxDBGrantState);
  const stores = new Map<EntityType, Titled[]>();
  const repositories = new Map<EntityType, IRepository<EntityType>>();
  for (const EntityType of ENTITIES) {
    const store: Titled[] = [];
    const repository = adapter.stubEntityRepository(EntityType);
    (
      repository.find as unknown as { mockImplementation: (fn: (options: unknown) => unknown) => void }
    ).mockImplementation(async options => store.filter(row => idsOf(options).includes(row.id)));
    stores.set(EntityType, store);
    repositories.set(EntityType, repository);
  }
  return { rxdb, adapter, stores, repositories, cleanup };
};

const fresh = <T extends TitledType>(ctx: Context, EntityType: T, fields: object = {}): InstanceType<T> => {
  const entity = ctx.rxdb.entityManager.createEntityRef(EntityType, { id: uuid() } as never) as InstanceType<T>;
  Object.assign(entity, { title: 'fresh', ...fields });
  return entity;
};

const stored = <T extends TitledType>(ctx: Context, EntityType: T, fields: object = {}): InstanceType<T> => {
  const entity = ctx.rxdb.entityManager.createEntityRef(
    EntityType,
    { id: uuid(), title: 'stored', ...fields } as never,
    { local: true, modified: false }
  ) as InstanceType<T>;
  ctx.stores.get(EntityType)?.push(entity);
  return entity;
};

const edited = <T extends TitledType>(ctx: Context, EntityType: T, fields: object = {}): InstanceType<T> => {
  const entity = stored(ctx, EntityType, fields);
  entity.title = 'edited';
  return entity;
};

const rejectionOf = (write: Promise<unknown>): Promise<PermissionDeniedError> =>
  write.then(
    () => {
      throw new Error('写入应被拒绝，却成功了');
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(PermissionDeniedError);
      return error as PermissionDeniedError;
    }
  );

const ruleViolationsOf = (error: PermissionDeniedError): PermissionRuleViolation[] =>
  error.violations.filter(isPermissionRuleViolation);

const expectNothingWritten = (ctx: Context): void => {
  for (const repository of ctx.repositories.values()) {
    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.remove).not.toHaveBeenCalled();
  }
  expect(ctx.adapter.mutations).not.toHaveBeenCalled();
};

type Write = (ctx: Context) => Promise<unknown>;

const MATRIX: readonly (readonly ['create' | 'update' | 'delete', string, Write])[] = [
  [
    'create',
    '门面 Repository.create()',
    c => c.rxdb.entityManager.getRepository(TeamAsset).create(fresh(c, TeamAsset))
  ],
  ['create', 'EntityManager.save()', c => c.rxdb.entityManager.save(fresh(c, TeamAsset))],
  ['create', '实体实例 save()', c => fresh(c, TeamAsset).save()],
  [
    'update',
    '门面 Repository.update()',
    c => c.rxdb.entityManager.getRepository(TeamAsset).update(stored(c, TeamAsset), { title: 'x' })
  ],
  ['update', 'EntityManager.update()', c => c.rxdb.entityManager.update(edited(c, TeamAsset))],
  ['update', '实体实例 save()', c => edited(c, TeamAsset).save()],
  [
    'delete',
    '门面 Repository.remove()',
    c => c.rxdb.entityManager.getRepository(TeamAsset).remove(stored(c, TeamAsset))
  ],
  ['delete', 'EntityManager.remove()', c => c.rxdb.entityManager.remove(stored(c, TeamAsset))],
  ['delete', '实体实例 remove()', c => stored(c, TeamAsset).remove()]
];

describe('US-039 库级作用域的写判定', () => {
  let ctx: Context;

  beforeEach(async () => {
    ctx = await setup();
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('实例的库级作用域键随授权一起交给判定：rxdb.grants.databaseScope', () => {
    expect(ctx.rxdb.grants.databaseScope).toBe(TEAM);
    expect(ctx.rxdb.config.access).toEqual({ scope: TEAM });
  });

  describe('AC#1 快照有 team:t1 的 edit：全部放行，不读前像', () => {
    beforeEach(async () => {
      await ctx.rxdb.grants.set(EDITOR);
    });

    it.each(MATRIX)('%s · %s：写出，判定没读前像', async (operation, _label, write) => {
      await write(ctx);

      const repository = ctx.repositories.get(TeamAsset);
      const method = { create: repository?.create, update: repository?.update, delete: repository?.remove }[operation];
      expect(method).toHaveBeenCalledTimes(1);
      expect(repository?.find).not.toHaveBeenCalled();
    });

    it('批量：两个库级作用域实体的增删改整批写出，一行前像都不读', async () => {
      await ctx.rxdb.entityManager.mutations({
        create: new Map<EntityType, Set<EntityBase>>([[TeamAsset, new Set([fresh(ctx, TeamAsset)])]]),
        update: new Map<EntityType, Set<EntityBase>>([[TeamTask, new Set([edited(ctx, TeamTask)])]]),
        remove: new Map<EntityType, Set<EntityBase>>([[TeamAsset, new Set([stored(ctx, TeamAsset)])]])
      });

      expect(ctx.adapter.mutations).toHaveBeenCalledTimes(1);
      expect(ctx.repositories.get(TeamAsset)?.find).not.toHaveBeenCalled();
      expect(ctx.repositories.get(TeamTask)?.find).not.toHaveBeenCalled();
    });
  });

  describe('AC#2 只有 team:t1 的 read：都被拒', () => {
    beforeEach(async () => {
      await ctx.rxdb.grants.set(READER);
    });

    it.each(MATRIX)('%s · %s：违规带作用域、所需权限与原因，一条都没写', async (operation, _label, write) => {
      const error = await rejectionOf(write(ctx));

      expect(error.violations).toHaveLength(1);
      expect(ruleViolationsOf(error)[0]).toEqual({
        namespace: 'public',
        entity: 'TeamAsset',
        operation,
        id: expect.any(String),
        scope: TEAM,
        requires: 'edit',
        reason: 'missing-permission'
      });
      expect(error.message).toMatch(/team:t1[\s\S]*edit[\s\S]*缺权限/);
      expectNothingWritten(ctx);
    });

    it('批量里只有一条违规：整批拒绝，合规的按属性作用域那一行也没写', async () => {
      const allowed = fresh(ctx, TenantAsset, { tenantId: 'a' });
      const denied = fresh(ctx, TeamAsset);

      const error = await rejectionOf(ctx.rxdb.entityManager.saveMany([allowed, denied]));

      expect(ruleViolationsOf(error)).toEqual([
        expect.objectContaining({ entity: 'TeamAsset', id: denied.id, scope: TEAM, reason: 'missing-permission' })
      ]);
      expectNothingWritten(ctx);
    });

    it('removeMany()：违规按行列出，作用域都是库级的那一个', async () => {
      const rows = [stored(ctx, TeamAsset), stored(ctx, TeamAsset)];

      const error = await rejectionOf(ctx.rxdb.entityManager.removeMany(rows));

      expect(ruleViolationsOf(error).map(violation => [violation.id, violation.scope])).toEqual(
        rows.map(row => [row.id, TEAM])
      );
      expectNothingWritten(ctx);
    });
  });

  describe('AC#3 快照未取到：fail-closed', () => {
    it.each(MATRIX)('%s · %s：授权未知，一条写都没发出', async (operation, _label, write) => {
      const error = await rejectionOf(write(ctx));

      expect(ruleViolationsOf(error)).toEqual([
        expect.objectContaining({ entity: 'TeamAsset', operation, scope: TEAM, reason: 'grants-unknown' })
      ]);
      expect(error.message).toMatch(/授权未知/);
      expectNothingWritten(ctx);
    });
  });

  describe('与按属性作用域的实体同在一个实例', () => {
    it('按属性的实体照旧按行判：tenant:a 放行，tenant:b 被拒，与库级作用域无关', async () => {
      await ctx.rxdb.grants.set(READER);

      await fresh(ctx, TenantAsset, { tenantId: 'a' }).save();
      const error = await rejectionOf(fresh(ctx, TenantAsset, { tenantId: 'b' }).save());

      expect(ruleViolationsOf(error).map(violation => violation.scope)).toEqual(['tenant:b']);
      expect(ctx.repositories.get(TenantAsset)?.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('重排按 update 判，作用域取库级', () => {
    const reorderViolations = (grants: RxDBGrantSnapshot, databaseScope: string | undefined): (string | null)[] => {
      const moving = stored(ctx, TeamAsset);
      try {
        assertReorderRule(TeamAsset, moving, { title: 'moved' }, { snapshot: grants, databaseScope });
        return [];
      } catch (error) {
        return ruleViolationsOf(error as PermissionDeniedError).map(violation => violation.scope);
      }
    };

    it('有 edit 放行、只有 read 拒绝；没有库级作用域键时作用域记为 null、按缺权限拒绝', () => {
      expect(reorderViolations(RxDBGrantSnapshot.known(EDITOR, 'app', new Date(0)), TEAM)).toEqual([]);
      expect(reorderViolations(RxDBGrantSnapshot.known(READER, 'app', new Date(0)), TEAM)).toEqual([TEAM]);
      expect(reorderViolations(RxDBGrantSnapshot.known(EDITOR, 'app', new Date(0)), undefined)).toEqual([null]);
    });
  });
});

const SHELF_PROPERTIES: EntityPropertyMetadataOptions[] = [{ name: 'title', type: PropertyType.string }];

const shelf = (overrides: Partial<EntityMetadataOptions> | Record<string, unknown>): EntityMetadataOptions =>
  ({
    name: 'Shelf',
    namespace: 'public',
    properties: SHELF_PROPERTIES,
    permissions: EDIT_RULES,
    ...overrides
  }) as EntityMetadataOptions;

const accessViolationsOf = (
  overrides: Partial<EntityMetadataOptions> | Record<string, unknown>,
  instance?: Pick<RxDB['config'], 'access'>
) =>
  validateEntityMetadata(
    transitionMetadata(shelf(overrides)),
    { type: SyncType.None, local: { adapter: 'sqlite' } },
    undefined,
    undefined,
    instance
  ).filter(violation => violation.rule === 'invalidAccess');

describe('US-039 读取与声明', () => {
  it('库级作用域读成 { kind: database }，按属性的读成 { kind: property, property, prefix }', () => {
    expect(getEntityAccessScope(getEntityMetadata(TeamAsset))).toEqual({ kind: 'database' });
    expect(getEntityAccessScope(getEntityMetadata(TenantAsset))).toEqual({
      kind: 'property',
      property: 'tenantId',
      prefix: 'tenant:'
    });
  });

  it('实例给了作用域键：库级作用域的实体零违规；只校验装饰器声明（不传实例）时不判实例那一侧', () => {
    expect(accessViolationsOf({ access: { scope: 'database' } }, { access: { scope: TEAM } })).toEqual([]);
    expect(accessViolationsOf({ access: { scope: 'database' } })).toEqual([]);
  });
});

describe('US-039 AC#4 配置期报错', () => {
  it('实体声明库级作用域而实例没给作用域键：invalidAccess 写明实体与缺的配置', () => {
    const [violation] = accessViolationsOf({ access: { scope: 'database' } }, { access: undefined });

    expect(violation).toMatchObject({ entity: 'Shelf', field: 'access.scope', rule: 'invalidAccess' });
    expect(violation.message).toMatch(/RxDBOptions\.access\.scope/);
  });

  it('打开库时同样报出：RxDB.init() 列出实体与缺的配置，一个实体都不绑定', () => {
    const rxdb = trackRxDB(
      new RxDB({
        dbName: `database-scope-${uuid()}`,
        entities: [TeamAsset],
        sync: { type: SyncType.None, local: { adapter: 'sqlite' } }
      })
    );
    rxdb.adapter('sqlite', () => createMockAdapter(rxdb));

    expect(() => rxdb.init()).toThrow(/TeamAsset[\s\S]*access\.scope[\s\S]*RxDBOptions\.access\.scope/);
  });

  it.each([
    ['作用域键为空串', { scope: '' }],
    ['作用域键不是字符串', { scope: 42 }],
    ['不是 { scope } 对象', 'team:t1'],
    ['多了别的键', { scope: TEAM, team: 't1' }]
  ])('实例的 access %s：构造时报错', (_label, access) => {
    expect(
      () =>
        new RxDB({
          dbName: `database-scope-${uuid()}`,
          entities: [],
          sync: { type: SyncType.None, local: { adapter: 'sqlite' } },
          access: access as never
        })
    ).toThrow(RxDBError);
  });

  it('构造时取自有副本：之后改调用方的对象影响不到本实例', () => {
    const access = { scope: TEAM };
    const rxdb = trackRxDB(
      new RxDB({
        dbName: `database-scope-${uuid()}`,
        entities: [],
        sync: { type: SyncType.None, local: { adapter: 'sqlite' } },
        access
      })
    );
    access.scope = 'team:other';

    expect(rxdb.config.access).toEqual({ scope: TEAM });
    expect(rxdb.grants.databaseScope).toBe(TEAM);
  });

  it.each([
    ['别的字符串', { scope: 'tenant' }, /'database'/],
    ['按属性的声明里混进 database 键', { scope: { property: 'title', database: true } }, /database/]
  ])('作用域声明 %s：invalidAccess，说明只有两种写法', (_label, access, reason) => {
    const [violation] = accessViolationsOf({ access }, { access: { scope: TEAM } });

    expect(violation).toMatchObject({ entity: 'Shelf', rule: 'invalidAccess' });
    expect(violation.message).toMatch(reason);
  });
});
