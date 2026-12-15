/**
 * 命名空间容器只能是本实例的普通对象，不能占用 AiaoRx 自己的成员。
 *
 * `rx.<namespace>.<Entity>` 的容器此前按 `Reflect.get` 取：读到继承来的 `__proto__` 就把实体挂进
 * 共享的 `AiaoRx.prototype`（其他实例也看得见、且不可删除）；读到 `destroy` 这类方法就用新对象把它盖掉，
 * 公开销毁入口从此失效；读到 `context` 这类成员返回的对象就把实体类写进去。注册期一律拒绝。
 */
import { describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import type { IAiaoRxAdapter } from '../../rx-adapter.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';

const { trackAiaoRx } = registerAiaoRxTeardown();

let databaseIndex = 0;

const createDatabase = (entities: EntityType[]): AiaoRx => {
  databaseIndex += 1;
  const database = trackAiaoRx(
    new AiaoRx({
      dbName: `schema-namespace-scope-${databaseIndex}`,
      entities,
      multiInstance: false,
      sync: { local: { adapter: 'schema-namespace-scope' }, type: SyncType.None }
    })
  );
  database.adapter('schema-namespace-scope', () => ({}) as unknown as IAiaoRxAdapter);
  return database;
};

const entityIn = (namespace: string, name: string): EntityType => {
  // 刻意绕过 `Lowercase` / `Capitalize` 的类型约束：要验的正是运行时拒绝
  @Entity({
    name: name as Capitalize<string>,
    namespace: namespace as Lowercase<string>,
    properties: [{ name: 'value', type: PropertyType.string }]
  })
  class Scoped extends EntityBase {}
  return Scoped;
};

describe('命名空间不能占用 AiaoRX 实例成员', () => {
  it('方法名（destroy）作命名空间时注册期拒绝，销毁入口保持可用', () => {
    const database = createDatabase([entityIn('destroy', 'DestroyScopedRow')]);

    expect(() => database.init()).toThrow(/destroy/);
    expect(typeof database.destroy).toBe('function');
  });

  it('__proto__ 作命名空间时注册期拒绝，共享原型与其他实例不受污染', () => {
    const database = createDatabase([entityIn('__proto__', 'PrototypeLeakedRow')]);
    const bystander = createDatabase([]);

    expect(() => database.init()).toThrow(/__proto__/);
    expect(Object.hasOwn(AiaoRx.prototype, 'PrototypeLeakedRow')).toBe(false);
    expect(Reflect.get(bystander, 'PrototypeLeakedRow')).toBeUndefined();
  });

  it.each(['context', 'entitySync', 'schemaManager'])('实例成员 %s 作命名空间时注册期拒绝', member => {
    const database = createDatabase([entityIn(member, 'MemberScopedRow')]);
    const before = Reflect.get(database, member) as object;

    expect(() => database.init()).toThrow(new RegExp(member));
    expect(Reflect.get(database, member)).toBe(before);
    expect(Reflect.get(before, 'MemberScopedRow')).toBeUndefined();
  });

  it('public 实体名与实例成员同名时注册期拒绝', () => {
    const database = createDatabase([entityIn('public', 'destroy')]);

    expect(() => database.init()).toThrow(/destroy/);
    expect(typeof database.destroy).toBe('function');
  });
});

describe('合法命名空间照常挂载', () => {
  it('新命名空间建本实例自有的容器，重入复用', () => {
    const Row = entityIn('review', 'ReviewScopedRow');
    const database = createDatabase([Row]);

    database.init();
    database.schemaManager.init();

    const scope = Reflect.get(database, 'review') as Record<string, unknown>;
    expect(Object.hasOwn(database, 'review')).toBe(true);
    expect(scope['ReviewScopedRow']).toBe(Row);
  });

  it('接入方事先挂在实例上的普通对象照旧当容器复用', () => {
    const Row = entityIn('catalog', 'CatalogScopedRow');
    const database = createDatabase([Row]);
    const catalog: Record<string, unknown> = { retained: true };
    Object.defineProperty(database, 'catalog', {
      configurable: true,
      enumerable: true,
      value: catalog,
      writable: true
    });

    database.init();

    expect(catalog).toMatchObject({ retained: true, CatalogScopedRow: Row });
  });

  // 插件约定（`rx-plugin-storage` 的 `rx.storage` + `storage` 命名空间、`rx-plugin-replay` 同理）：
  // 安装时把服务对象挂到实例上，同名命名空间的实体就挂在这个服务对象上，`rx.storage.StorageFileMeta` 可用
  it('插件安装时挂在实例上的同名服务对象照旧当命名空间容器', () => {
    class ProbeStorageService {
      readonly kind = 'probe-storage-service';
    }
    const service = new ProbeStorageService();
    const Row = entityIn('storage', 'StorageScopedRow');
    const database = createDatabase([Row]);
    database.use(rx => ({
      name: 'namespaceServiceProbe',
      install: () => {
        // 与 AiaoRxPluginStorage.install 同一个属性描述符
        Object.defineProperty(rx, 'storage', {
          value: service,
          enumerable: false,
          configurable: true,
          writable: false
        });
      }
    }));

    database.init();
    database.schemaManager.init();

    expect(Reflect.get(database, 'storage')).toBe(service);
    expect(Reflect.get(service, 'StorageScopedRow')).toBe(Row);
  });

  it('实例上同名的函数或原始值不能当容器，注册期拒绝而不是覆盖它', () => {
    const database = createDatabase([entityIn('probefn', 'FunctionScopedRow')]);
    const member = () => 'plugin api';
    Object.defineProperty(database, 'probefn', {
      value: member,
      enumerable: false,
      configurable: true,
      writable: false
    });

    expect(() => database.init()).toThrow(/probefn/);
    expect(Reflect.get(database, 'probefn')).toBe(member);
  });
});
