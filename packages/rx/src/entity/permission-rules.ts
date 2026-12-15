/**
 * @fileoverview 规则形式写权限的按行判定（US-029）
 *
 * @remarks
 * 判定点是公开写入口：`Repository` 的 create / update / remove / reorder 与 `EntityManager.mutations()`。
 * 系统写（同步合并、撤销重做回放、外键级联、迁移）走适配器 / 执行器层，不经这里。
 *
 * | 操作   | 按哪一行的作用域                               | 放行条件                     |
 * | ------ | ---------------------------------------------- | ---------------------------- |
 * | create | 新行                                           | 快照在该作用域上有所需权限   |
 * | update | 持久化前像；改了作用域属性时前像与写后都判     | 两个作用域都有：换租户两边都要能改 |
 * | delete | 持久化前像                                     | 快照在该作用域上有所需权限   |
 *
 * 前像在调用方的事务里按实体一次读（`WHERE id IN (…)`），读的是落库值（仓储读回之后实例的 `origin`，
 * 与手动排序读「落库值快照」同口径），不是内存里被改过的实例。读不到前像的行（库里已经没有）不判：
 * 存储层对它是空写。快照在全部前像读完之后取一次，整次调用按同一份快照判定；未取到时一律拒绝。
 *
 * 取库级作用域的实体（`access: { scope: 'database' }`，US-039）每一行都属于本库的作用域键
 * （{@link GrantSnapshotSource.databaseScope}），三个操作都按它判，不读前像。
 */

import type { AiaoRxGrantSnapshot } from '../grants/grant-snapshot.js';
import type { FindOptions } from '../repository/query-options.interface.js';
import type { IRepository } from '../repository/repository.interface.js';
import type { AiaoRxMutationsMap } from '../rx-adapter.js';
import { getEntityMetadata, getEntityStatus } from '../rx-utils.js';
import { getAiaoRxEntityIdentityKey } from '../system/change-codec.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import type { EntityOperation, EntityOperationRule } from './entity-options.interface.js';
import {
  ENTITY_OPERATIONS,
  getEntityAccessScope,
  getEntityPermissionRule,
  PermissionDeniedError,
  type EntityAccessScope,
  type PermissionRuleViolation,
  type PermissionRuleViolationReason
} from './entity-permissions.js';
import type { AiaoRxEntityId, EntityType } from './entity.interface.js';
import type { EntityMetadata } from './metadata.interface.js';
import { collectMutationEntityTypes } from './primary-adapter.js';

/** 判定时读的授权：在全部前像读完之后才取 `snapshot`，读前像期间设入的新快照也算数 */
export interface GrantSnapshotSource {
  readonly snapshot: AiaoRxGrantSnapshot;
  /**
   * 本库所属的作用域键（`rx.grants.databaseScope`，US-039）：取库级作用域的实体按它判
   *
   * @remarks
   * 没有时这类实体的写按「作用域没有值」拒绝；注册期校验已要求声明了库级作用域的实例给出它。
   */
  readonly databaseScope?: string | undefined;
}

/** 一次调用按同一份授权判定：快照与本库的作用域键 */
interface Judgement {
  readonly snapshot: AiaoRxGrantSnapshot;
  readonly databaseScope: string | undefined;
}

const judgementOf = (grants: GrantSnapshotSource): Judgement => ({
  snapshot: grants.snapshot,
  databaseScope: grants.databaseScope
});

type Row = Readonly<Record<string, unknown>>;
type Entity = InstanceType<EntityType>;

/** 一个实体在一个操作上的判定目标 */
interface RuleTarget {
  readonly metadata: EntityMetadata;
  readonly operation: EntityOperation;
  readonly rule: EntityOperationRule;
  readonly scope: EntityAccessScope;
}

/** 一条 update：门面 `update(entity, patch)` 给了 patch；批量写在判定时才取实例当前的 patch */
interface UpdateWrite {
  readonly entity: Entity;
  readonly patch?: Row;
}

/** 一个实体在一次调用里要判的写，以及要读前像的 id */
interface EntityPlan {
  readonly EntityType: EntityType;
  readonly creates: readonly Entity[];
  readonly updates: readonly UpdateWrite[];
  readonly removes: readonly Entity[];
  readonly create: RuleTarget | undefined;
  readonly update: RuleTarget | undefined;
  readonly remove: RuleTarget | undefined;
}

/** 前像：行的身份键 → 落库值 */
type PreImages = ReadonlyMap<string, Row>;

const ruleTargetOf = (EntityType: EntityType, operation: EntityOperation): RuleTarget | undefined => {
  const metadata = getEntityMetadata(EntityType);
  const rule = getEntityPermissionRule(metadata, operation);
  const scope = getEntityAccessScope(metadata);
  return rule && scope ? { metadata, operation, rule, scope } : undefined;
};

/**
 * 实体在这个操作上是不是规则形式
 *
 * @param EntityType - 实体类
 * @param operation - 写操作
 */
export const hasPermissionRule = (EntityType: EntityType, operation: EntityOperation): boolean =>
  ruleTargetOf(EntityType, operation) !== undefined;

const valueOf = (row: object, property: string): unknown => (row as Row)[property];

const scopeKeyOf = (prefix: string, value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? `${prefix}${value}` : null;

/**
 * 一行涉及的作用域键：按属性时由这一行的属性取值拼出（update 改了作用域时前像与写后是两个），去重；
 * 库级作用域恒为本库的作用域键，与行无关
 *
 * @param values - 按属性时这一行作用域属性的取值；库级作用域不看
 */
const rowScopesOf = (
  target: RuleTarget,
  values: readonly unknown[],
  { databaseScope }: Judgement
): (string | null)[] => {
  if (target.scope.kind === 'database') return [scopeKeyOf('', databaseScope)];
  const { prefix } = target.scope;
  return [...new Set(values.map(value => scopeKeyOf(prefix, value)))];
};

const reasonOf = (
  snapshot: AiaoRxGrantSnapshot,
  scope: string | null,
  requires: string
): PermissionRuleViolationReason | undefined => {
  if (snapshot.status === 'unknown') return 'grants-unknown';
  if (scope !== null && snapshot.has(scope, requires)) return undefined;
  return 'missing-permission';
};

/** 一行在它涉及的每个作用域上各判一次：update 改了作用域时前像与写后是两个作用域 */
const violationsOfRow = (
  target: RuleTarget,
  id: AiaoRxEntityId,
  values: readonly unknown[],
  judgement: Judgement
): PermissionRuleViolation[] => {
  const { metadata, operation, rule } = target;
  return rowScopesOf(target, values, judgement).flatMap(scope => {
    const reason = reasonOf(judgement.snapshot, scope, rule.requires);
    if (reason === undefined) return [];
    return [
      { namespace: metadata.namespace, entity: metadata.name, operation, id, scope, requires: rule.requires, reason }
    ];
  });
};

/** 按属性取作用域时，判定要读的那个属性；库级作用域不读任何属性 */
const scopePropertyOf = (target: RuleTarget): string | undefined =>
  target.scope.kind === 'property' ? target.scope.property : undefined;

/** 写后的作用域取值：patch 给了、且属性不是 readonly（会真的写进库）时取 patch，否则沿用前像 */
const afterValueOf = (target: RuleTarget, property: string, before: Row, patch: Row): unknown => {
  const writable = target.metadata.propertyMap.get(property)?.readonly !== true;
  return writable && property in patch ? patch[property] : before[property];
};

const createViolations = (plan: EntityPlan, judgement: Judgement): PermissionRuleViolation[] => {
  const target = plan.create;
  if (!target) return [];
  const property = scopePropertyOf(target);
  return plan.creates.flatMap(entity =>
    violationsOfRow(target, entity.id, property === undefined ? [] : [valueOf(entity, property)], judgement)
  );
};

const updateViolations = (plan: EntityPlan, preImages: PreImages, judgement: Judgement) => {
  const target = plan.update;
  if (!target) return [];
  const property = scopePropertyOf(target);
  return plan.updates.flatMap(({ entity, patch }) => {
    if (property === undefined) return violationsOfRow(target, entity.id, [], judgement);
    const before = preImages.get(getAiaoRxEntityIdentityKey(entity.id));
    if (!before) return [];
    const after = afterValueOf(target, property, before, patch ?? (getEntityStatus(entity).patch as Row));
    return violationsOfRow(target, entity.id, [before[property], after], judgement);
  });
};

const deleteViolations = (plan: EntityPlan, preImages: PreImages, judgement: Judgement) => {
  const target = plan.remove;
  if (!target) return [];
  const property = scopePropertyOf(target);
  return plan.removes.flatMap(entity => {
    if (property === undefined) return violationsOfRow(target, entity.id, [], judgement);
    const before = preImages.get(getAiaoRxEntityIdentityKey(entity.id));
    return before ? violationsOfRow(target, entity.id, [before[property]], judgement) : [];
  });
};

/** 要读前像的 id：按属性取作用域的 update 与 delete，去重；库级作用域不读前像 */
const preImageIdsOf = (plan: EntityPlan): AiaoRxEntityId[] => {
  const readsPreImage = (target: RuleTarget | undefined) =>
    target !== undefined && scopePropertyOf(target) !== undefined;
  const ids = [
    ...(readsPreImage(plan.update) ? plan.updates.map(write => write.entity.id) : []),
    ...(readsPreImage(plan.remove) ? plan.removes.map(entity => entity.id) : [])
  ];
  return [...new Map(ids.map(id => [getAiaoRxEntityIdentityKey(id), id])).values()];
};

/**
 * 按实体一次读前像
 *
 * @remarks
 * 显式给 `limit`：仓储的 `find` 不给就按 100 截断，批量超过 100 行时后面的行会读不到前像、被当成「库里没有」放过。
 */
const readPreImages = async (
  repository: IRepository<EntityType>,
  ids: readonly AiaoRxEntityId[]
): Promise<PreImages> => {
  if (ids.length === 0) return new Map();
  const options = {
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...ids] }] },
    limit: ids.length
  } as FindOptions;
  const rows = await repository.find(options);
  return new Map(rows.map(row => [getAiaoRxEntityIdentityKey(row.id), getEntityStatus(row).origin as Row]));
};

const byOperation = (a: PermissionRuleViolation, b: PermissionRuleViolation): number =>
  ENTITY_OPERATIONS.indexOf(a.operation) - ENTITY_OPERATIONS.indexOf(b.operation);

const throwIfDenied = (violations: PermissionRuleViolation[]): void => {
  if (violations.length > 0) throw new PermissionDeniedError(violations.sort(byOperation));
};

/** 读完前像之后按同一份快照判一组实体 */
const judge = async (
  plans: readonly EntityPlan[],
  repositoryOf: (EntityType: EntityType) => IRepository<EntityType>,
  grants: GrantSnapshotSource
): Promise<void> => {
  const loaded: (readonly [EntityPlan, PreImages])[] = [];
  for (const plan of plans) {
    loaded.push([plan, await readPreImages(repositoryOf(plan.EntityType), preImageIdsOf(plan))]);
  }
  const judgement = judgementOf(grants);
  throwIfDenied(
    loaded.flatMap(([plan, preImages]) => [
      ...createViolations(plan, judgement),
      ...updateViolations(plan, preImages, judgement),
      ...deleteViolations(plan, preImages, judgement)
    ])
  );
};

const planOf = (
  EntityType: EntityType,
  writes: Pick<EntityPlan, 'creates' | 'updates' | 'removes'>
): EntityPlan | undefined => {
  const plan: EntityPlan = {
    EntityType,
    ...writes,
    create: writes.creates.length > 0 ? ruleTargetOf(EntityType, 'create') : undefined,
    update: writes.updates.length > 0 ? ruleTargetOf(EntityType, 'update') : undefined,
    remove: writes.removes.length > 0 ? ruleTargetOf(EntityType, 'delete') : undefined
  };
  return plan.create || plan.update || plan.remove ? plan : undefined;
};

const mutationPlansOf = (options: AiaoRxMutationsMap): EntityPlan[] =>
  collectMutationEntityTypes(options).flatMap(EntityType => {
    const plan = planOf(EntityType, {
      creates: [...(options.create.get(EntityType) ?? [])],
      updates: [...(options.update.get(EntityType) ?? [])].map(entity => ({ entity })),
      removes: [...(options.remove.get(EntityType) ?? [])]
    });
    return plan ? [plan] : [];
  });

/**
 * 批量写里有没有要按行判的写
 *
 * @param options - `mutations()` 的入参
 * @returns 某个非空的组里有实体在对应操作上是规则形式时为 `true`；为 `false` 时写路径与没有本功能时一致
 */
export const hasRuleWrites = (options: AiaoRxMutationsMap): boolean => mutationPlansOf(options).length > 0;

/**
 * 批量写的规则判定：在调用方的事务里按实体一次读前像，判定整批
 *
 * @param executor - 随后执行这批写的那个事务
 * @param options - `mutations()` 的入参
 * @param grants - 授权快照的来源
 * @throws {@link PermissionDeniedError} 任一行被拒；清单列出整批的规则违规，一条都不写
 */
export const assertMutationRules = (
  executor: TransactionExecutor,
  options: AiaoRxMutationsMap,
  grants: GrantSnapshotSource
): Promise<void> => judge(mutationPlansOf(options), EntityType => executor.getRepository(EntityType), grants);

/**
 * 单条 create 的规则判定：只看新行，不读库
 *
 * @throws {@link PermissionDeniedError} 新行的作用域上没有所需权限，或快照未取到
 */
export const assertCreateRule = <T extends EntityType>(
  EntityType: T,
  entity: InstanceType<T>,
  grants: GrantSnapshotSource
): void => {
  const plan = planOf(EntityType, { creates: [entity], updates: [], removes: [] });
  if (plan) throwIfDenied(createViolations(plan, judgementOf(grants)));
};

/**
 * 单条 update 的规则判定：在调用方的事务里读前像
 *
 * @param repository - 随后执行这次写的那个事务里的仓储
 * @param patch - 门面 `update(entity, patch)` 要写的字段
 * @throws {@link PermissionDeniedError} 前像或写后的作用域上没有所需权限，或快照未取到
 */
export const assertUpdateRule = async <T extends EntityType>(
  repository: IRepository<T>,
  EntityType: T,
  entity: InstanceType<T>,
  patch: object,
  grants: GrantSnapshotSource
): Promise<void> => {
  const plan = planOf(EntityType, { creates: [], updates: [{ entity, patch: patch as Row }], removes: [] });
  if (plan) await judge([plan], () => repository as unknown as IRepository<EntityType>, grants);
};

/**
 * 单条 delete 的规则判定：在调用方的事务里读前像
 *
 * @param repository - 随后执行这次写的那个事务里的仓储
 * @throws {@link PermissionDeniedError} 前像的作用域上没有所需权限，或快照未取到
 */
export const assertDeleteRule = async <T extends EntityType>(
  repository: IRepository<T>,
  EntityType: T,
  entity: InstanceType<T>,
  grants: GrantSnapshotSource
): Promise<void> => {
  const plan = planOf(EntityType, { creates: [], updates: [], removes: [entity] });
  if (plan) await judge([plan], () => repository as unknown as IRepository<EntityType>, grants);
};

/**
 * 重排的规则判定（按 update）：要移动的行已在事务里读出，它的 `origin` 就是前像
 *
 * @param moving - 事务里读出的那一行
 * @param placement - 要写的字段（排序键与分组字段）；已在目标位置、零写时为 `null`，仍按前像判
 * @throws {@link PermissionDeniedError} 前像或写后的作用域上没有所需权限，或快照未取到
 */
export const assertReorderRule = <T extends EntityType>(
  EntityType: T,
  moving: InstanceType<T>,
  placement: object | null,
  grants: GrantSnapshotSource
): void => {
  const target = ruleTargetOf(EntityType, 'update');
  if (!target) return;
  const property = scopePropertyOf(target);
  const before = getEntityStatus(moving).origin as Row;
  const values =
    property === undefined ? [] : [before[property], afterValueOf(target, property, before, (placement ?? {}) as Row)];
  throwIfDenied(violationsOfRow(target, moving.id, values, judgementOf(grants)));
};
