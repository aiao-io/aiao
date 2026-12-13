/**
 * @fileoverview 实体类克隆：让同一组实体类同时注册到多个 RxDB 实例而互不干扰。
 *
 * @remarks
 * 同一个页面里开第二个实例（只读检出位的快照库、失败现场的导入库）和适配器的集成套件
 * 并发开几个隔离实例，都撞同一件事——实体类是**模块级单例**：
 * {@link https://github.com/aiao-io/rxdb | `EntityManager`} 注册时会往类与
 * `类.prototype` 上写实例相关的槽位，第二个实例注册同一个类就会撞上第一个实例留下的那份。
 * 克隆给每个实例一份**独立的构造器对象**，于是那些写各自落在各自的克隆体上。
 *
 * 这份实现原本在 `@aiao/rxdb-adapter-sqlite-core/testing` 与 `@aiao/rxdb-adapter-pglite/testing`
 * 各有一份逐字等价的副本，两份都靠 `symbol.description === 'ɵMetadata'` 找元数据槽位。
 * 那个字面量**从来没匹配上过**——核心的槽位是 `Symbol.for('@aiao/rxdb/ɵMetadata')`，
 * 描述字符串带包名前缀。后果不是报错而是静默降级：元数据分支是死代码，元数据槽位被当成
 * 普通静态 symbol **按引用抄**给了克隆体。今天没出事，只因为元数据对象在 `@Entity` 装饰那一刻
 * 就构造完、此后不再被改；它哪天变成可变的，两份副本会同时、无声地失去隔离。
 *
 * 所以搬到核心之后判据换成 {@link METADATA} 这个 `unique symbol` **本身**：核心给它改名，
 * 这里就是一次编译错误，而不是又一次安静的降级。
 */

import { METADATA } from '../rxdb.private.js';
import type { EntityAccessOptions, EntityPermissionOptions } from './entity-options.interface.js';
import type { EntityType } from './entity.interface.js';

/** 不随类复制的三个内建静态名：复制它们会把克隆体的身份也一起盖掉。 */
const OWN_IDENTITY_NAMES: ReadonlySet<string> = new Set(['prototype', 'length', 'name']);

/**
 * 判定一个 symbol 槽位是否属于核心内部
 *
 * @remarks
 * 两种写法都要认：核心自己的 `Symbol.for('@aiao/rxdb/ɵX')`（描述带包名前缀），以及包外为了
 * 造夹具手写的 `Symbol('ɵX')`。内部槽位一律不抄——它们要么由 {@link cloneEntityClasses}
 * 亲自重建（元数据），要么必须让克隆体从零开始（实例管理器、代理、状态）。
 */
const isInternalSlot = (slot: symbol): boolean => {
  const description = slot.description;
  if (description === undefined) return false;
  return description.startsWith('ɵ') || description.startsWith('@aiao/rxdb/ɵ');
};

/** 槽位值不是对象时按「没有元数据」处理，而不是把一个原始值当元数据克隆。 */
const asObject = (value: unknown): object | undefined =>
  value !== null && typeof value === 'object' ? value : undefined;

/**
 * 沿原型链找元数据槽位
 *
 * @remarks
 * 命中即终止——子类不自带槽位时继承父类那一份，这也正是 `tryGetEntityMetadata` 的查找方式。
 * 命中但值不是对象时返回 `undefined` 而**不继续往上找**：那一层已经明确声明了自己的元数据，
 * 只是声明得不对；越过它去用父类的会让一个坏夹具悄悄跑成"好像对了"。
 */
function findMetadata(EntityClass: EntityType): object | undefined {
  let current: object | null = EntityClass;
  while (current) {
    const descriptor = Object.getOwnPropertyDescriptor(current, METADATA);
    if (descriptor) return asObject(descriptor.value as unknown);
    current = Reflect.getPrototypeOf(current);
  }
  return undefined;
}

/**
 * 克隆体的元数据：以源元数据为原型，关系表单独一份
 *
 * @remarks
 * 关系对象不能共享：`SchemaManager.init()` 把生成的多对多中间表实体类直接赋到关系对象上
 * （`relation.junctionEntityType = …`）。沿原型链共享的话，第二个实例一初始化，源类以及别的克隆体的
 * 多对多就指向这个实例的中间表类。关系对象浅拷贝即可：初始化只往它们身上写这一个字段。
 */
function cloneMetadata(metadata: object, options: CloneEntityClassesOptions): object {
  const cloned: object = Object.create(metadata);
  const own = (key: string, value: unknown): void => {
    Object.defineProperty(cloned, key, { value, enumerable: true, configurable: true, writable: true });
  };
  if (options.log === false) own('log', false);
  if (options.access !== undefined) own('access', options.access);
  if (options.permissions !== undefined) {
    // 与子类声明同一个就近规则：只覆盖给出的操作，其余沿用源类（源类没声明的取 'both'）
    const inherited = (metadata as { permissions?: object }).permissions;
    own('permissions', { create: 'both', update: 'both', delete: 'both', ...inherited, ...options.permissions });
  }
  const relationMap = (metadata as { relationMap?: unknown }).relationMap;
  if (relationMap instanceof Map) {
    Object.defineProperty(cloned, 'relationMap', {
      value: new Map([...relationMap].map(([name, relation]) => [name, { ...(relation as object) }])),
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  return cloned;
}

/**
 * 把源类的自有静态属性搬到克隆体上；内部槽位与身份三件套除外。
 *
 * @remarks
 * 复制的是属性描述符，其中的 `value` 是引用而非深拷贝：静态属性若是原始值，复制后各自
 * 独立；若是可变对象（数组、普通对象……），源类与所有克隆体会共享同一个引用——其中
 * 任意一方原地修改，其余各方都会看到。{@link cloneEntityClasses} 事后用一个新对象覆盖
 * {@link METADATA} 槽位，单独补上隔离；除此之外的可变静态状态本函数不作处理，测试夹具
 * 里的其余静态属性应当只存不可变值。
 */
function copyStaticProperties(source: EntityType, target: EntityType): void {
  for (const key of Object.getOwnPropertyNames(source)) {
    if (OWN_IDENTITY_NAMES.has(key)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (descriptor) Object.defineProperty(target, key, descriptor);
  }

  for (const slot of Object.getOwnPropertySymbols(source)) {
    if (isInternalSlot(slot)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(source, slot);
    if (descriptor) Object.defineProperty(target, slot, { ...descriptor, configurable: true });
  }
}

/** {@link cloneEntityClasses} 的选项。 */
export interface CloneEntityClassesOptions {
  /**
   * 克隆体不写变更日志（元数据 `log: false`）：新实例的库不建变更日志触发器
   *
   * @remarks
   * 只读检出位的快照库用它：快照是另一条线建立时刻的数据，不在任何分支上，没有变更可记。
   */
  readonly log?: false;
  /**
   * 克隆体的访问声明（US-029、US-039），整份替换源类的 `access`
   *
   * @remarks
   * 同一组业务实体在不同库里按不同口径判定时用它：按团队分库时，团队库里的克隆取库级作用域
   * （`{ scope: 'database' }`，实例要给 `RxDBOptions.access.scope`），另一个库里的原类照旧不判。形状在 `RxDB.init()` 校验。
   */
  readonly access?: EntityAccessOptions;
  /**
   * 克隆体的写权限（US-027、US-029）：按操作覆盖在源类的声明之上，没给的操作沿用源类，与子类声明同一个就近规则
   *
   * @example
   * ```ts
   * cloneEntityClasses(entities, {
   *   access: { scope: 'database' },
   *   permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } }
   * });
   * ```
   */
  readonly permissions?: EntityPermissionOptions;
}

/**
 * 克隆一组实体类，隔离跨实例 / 跨套件的注册副作用
 *
 * @param entities - 待克隆的实体类，顺序保留
 * @param options - 见 {@link CloneEntityClassesOptions}
 * @returns 与入参一一对应的克隆体；每个克隆体 `extends` 它的源类
 *
 * @remarks
 * 克隆体的元数据是一个**以源元数据为原型**的新对象，不是同一个引用：读取照常沿原型链走，
 * 而克隆体这一侧的写入停在自己身上，不会回流到源类或另一个实例的克隆体。关系表单独一份
 * （见 {@link cloneMetadata}），否则多对多中间表会被后初始化的实例改写。
 *
 * 克隆体的类名是 `<源类名>Clone`：与源类区分得开（两个实例的错误消息里不会是同一个名字），
 * 又看得出它从哪个实体类来。
 *
 * @example
 * ```ts
 * const [IsolatedUser] = cloneEntityClasses([User]);
 * const rxdb = new RxDB({ entities: [IsolatedUser], ... });
 * ```
 *
 * @public
 */
export function cloneEntityClasses(entities: EntityType[], options: CloneEntityClassesOptions = {}): EntityType[] {
  return entities.map(EntityClass => {
    const Clone: EntityType = class extends EntityClass {};
    Object.defineProperty(Clone, 'name', { value: `${EntityClass.name}Clone`, configurable: true });
    const metadata = findMetadata(EntityClass);
    copyStaticProperties(EntityClass, Clone);
    if (metadata) {
      Object.defineProperty(Clone, METADATA, {
        value: cloneMetadata(metadata, options),
        enumerable: false,
        configurable: true,
        writable: false
      });
    }
    return Clone;
  });
}
