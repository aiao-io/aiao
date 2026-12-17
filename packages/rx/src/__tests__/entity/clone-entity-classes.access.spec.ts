/**
 * @fileoverview `cloneEntityClasses()` 给克隆体换上访问声明与写权限（ADMIN-US-224 消费）
 *
 * @remarks
 * 同一组业务实体在不同库里按不同口径判定：按团队分库时，团队库里的克隆取库级作用域（US-039）、增删改要 `edit`，
 * 另一个库里的原类照旧没有规则。`access` 整份替换源类的声明；`permissions` 按操作覆盖在源类之上，与子类声明同一个就近规则。
 * 形状照旧在 `AiaoRx.init()` 校验。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { cloneEntityClasses } from '../../entity/clone-entity-classes.js';
import { EntityBase } from '../../entity/entity-base.js';
import { getEntityAccessScope, getEntityPermission } from '../../entity/entity-permissions.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata, uuid } from '../../rx-utils.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';
import { createMockAdapter } from '../fixtures/test-db-setup.js';

const { trackAiaoRx } = registerAiaoRxTeardown();

const EDIT_RULES = {
  create: { requires: 'edit' },
  update: { requires: 'edit' },
  delete: { requires: 'edit' }
} as const;

@Entity({ name: 'ClonedAsset', properties: [{ name: 'name', type: PropertyType.string }] })
class ClonedAsset extends EntityBase {
  declare name: string;
}

/** 源类自己收紧了 delete：克隆体只覆盖它给出的操作 */
@Entity({
  name: 'ClonedLedger',
  properties: [{ name: 'name', type: PropertyType.string }],
  permissions: { delete: 'system' }
})
class ClonedLedger extends EntityBase {
  declare name: string;
}

const openInstance = (entities: EntityType[], access?: { scope: string }): AiaoRx => {
  const rx = trackAiaoRx(
    new AiaoRx({
      dbName: `clone-access-${uuid()}`,
      entities,
      ...(access === undefined ? {} : { access }),
      sync: { type: SyncType.None, local: { adapter: 'sqlite' } }
    })
  );
  rx.adapter('sqlite', () => createMockAdapter(rx));
  return rx;
};

describe('cloneEntityClasses 的 access / permissions', () => {
  it('克隆体换上库级作用域与 edit 规则；源类的元数据不受影响', () => {
    const [Clone] = cloneEntityClasses([ClonedAsset], { access: { scope: 'database' }, permissions: EDIT_RULES });

    expect(getEntityAccessScope(getEntityMetadata(Clone))).toEqual({ kind: 'database' });
    expect(getEntityPermission(getEntityMetadata(Clone), 'update')).toEqual({ requires: 'edit' });
    expect(getEntityAccessScope(getEntityMetadata(ClonedAsset))).toBeUndefined();
    expect(getEntityPermission(getEntityMetadata(ClonedAsset), 'update')).toBe('both');
  });

  it('permissions 按操作覆盖在源类之上：没给的操作沿用源类的声明', () => {
    const [Clone] = cloneEntityClasses([ClonedLedger], {
      access: { scope: 'database' },
      permissions: { update: { requires: 'edit' } }
    });
    const metadata = getEntityMetadata(Clone);

    expect(metadata.permissions).toEqual({ create: 'both', update: { requires: 'edit' }, delete: 'system' });
    expect(getEntityMetadata(ClonedLedger).permissions).toEqual({ create: 'both', update: 'both', delete: 'system' });
  });

  it('只给 log 时与之前一样：access 与 permissions 都沿用源类', () => {
    const [Clone] = cloneEntityClasses([ClonedLedger], { log: false });
    const metadata = getEntityMetadata(Clone);

    expect(metadata.log).toBe(false);
    expect(getEntityAccessScope(metadata)).toBeUndefined();
    expect(metadata.permissions).toEqual({ create: 'both', update: 'both', delete: 'system' });
  });

  it('克隆体注册进给了作用域键的实例照常初始化，源类注册进另一个实例照旧没有规则', () => {
    const [Clone] = cloneEntityClasses([ClonedAsset], { access: { scope: 'database' }, permissions: EDIT_RULES });
    const team = openInstance([Clone], { scope: 'team:t1' });
    const workbench = openInstance([ClonedAsset]);

    expect(() => team.init()).not.toThrow();
    expect(() => workbench.init()).not.toThrow();
    expect(team.grants.databaseScope).toBe('team:t1');
  });

  it('形状照旧在 AiaoRx.init() 校验：克隆体取库级作用域而实例没给作用域键时报错', () => {
    const [Clone] = cloneEntityClasses([ClonedAsset], { access: { scope: 'database' }, permissions: EDIT_RULES });
    const rx = openInstance([Clone]);

    expect(() => rx.init()).toThrow(/ClonedAsset[\s\S]*AiaoRxOptions\.access\.scope/);
  });
});
