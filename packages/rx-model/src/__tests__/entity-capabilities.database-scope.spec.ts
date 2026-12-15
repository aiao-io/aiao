/**
 * @fileoverview US-039 — 库级作用域的界面能力派生
 *
 * 实体声明 `access: { scope: 'database' }` 时，实体级、按行与待建的行都看同一个作用域键：上下文的 `databaseScope`
 * （界面传 `rx.grants.databaseScope`）。不再像按属性的作用域那样在实体级猜前缀：别的团队有 `edit` 不能让本库开入口。
 * 快照没传或未取到时规则形式一律关闭，没传作用域键时按缺权限关闭，与写入口的 fail-closed 同口径。
 */
import { AiaoRxGrantSnapshot, type EntityMetadata } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import {
  deriveCreateCapability,
  deriveEntityCapabilities,
  deriveRowCapabilities,
  deriveWriteBlockedReason
} from '../entity-capabilities.js';

type Declared = Pick<EntityMetadata, 'permissions' | 'access'>;

const EDIT = { requires: 'edit' } as const;
const TEAM = 'team:t1';

const DATABASE_SCOPED: Declared = {
  access: { scope: 'database' },
  permissions: { create: EDIT, update: EDIT, delete: EDIT }
};

const known = (grants: { scope: string; permissions: string[] }[]) =>
  AiaoRxGrantSnapshot.known(grants, 'app', new Date(0));

/** 本库的作用域有 edit */
const EDITOR = known([{ scope: TEAM, permissions: ['read', 'edit'] }]);
/** 本库的作用域只有 read；别的团队有 edit */
const READER = known([
  { scope: TEAM, permissions: ['read'] },
  { scope: 'team:t2', permissions: ['read', 'edit'] }
]);

const ROW = { id: 'r1', title: 'any' };

describe('deriveEntityCapabilities：库级作用域（US-039）', () => {
  it('本库的作用域有 edit：三项都开', () => {
    expect(deriveEntityCapabilities(DATABASE_SCOPED, { grants: EDITOR, databaseScope: TEAM })).toEqual({
      canCreate: true,
      canEdit: true,
      canDelete: true
    });
  });

  it('本库的作用域只有 read：三项都关，别的团队的 edit 不算数', () => {
    expect(deriveEntityCapabilities(DATABASE_SCOPED, { grants: READER, databaseScope: TEAM })).toEqual({
      canCreate: false,
      canEdit: false,
      canDelete: false
    });
  });

  it('没传本库的作用域键：按缺权限关闭', () => {
    expect(deriveEntityCapabilities(DATABASE_SCOPED, { grants: EDITOR })).toEqual({
      canCreate: false,
      canEdit: false,
      canDelete: false
    });
  });

  it.each([
    ['快照未取到', AiaoRxGrantSnapshot.UNKNOWN],
    ['没传快照', undefined]
  ])('%s：一律关闭，写入口全关的原因是授权未知', (_label, grants) => {
    const context = { grants, databaseScope: TEAM };

    expect(deriveEntityCapabilities(DATABASE_SCOPED, context)).toEqual({
      canCreate: false,
      canEdit: false,
      canDelete: false
    });
    expect(deriveWriteBlockedReason(DATABASE_SCOPED, context)).toBe('grants-unknown');
  });
});

describe('deriveRowCapabilities / deriveCreateCapability：库级作用域（US-039）', () => {
  it('每一行、每条草稿都看本库的作用域：有 edit 就能改、能删、能建', () => {
    const context = { grants: EDITOR, databaseScope: TEAM };

    expect(deriveRowCapabilities(DATABASE_SCOPED, ROW, context)).toEqual({ canEdit: true, canDelete: true });
    expect(deriveCreateCapability(DATABASE_SCOPED, {}, context)).toEqual({ canCreate: true });
  });

  it('只有 read：行只读、不能删、不能建，原因是缺权限；行上的字段不参与', () => {
    const context = { grants: READER, databaseScope: TEAM };

    expect(deriveRowCapabilities(DATABASE_SCOPED, { ...ROW, teamId: 't2' }, context)).toEqual({
      canEdit: false,
      canDelete: false,
      editReason: 'missing-permission',
      deleteReason: 'missing-permission'
    });
    expect(deriveCreateCapability(DATABASE_SCOPED, { teamId: 't2' }, context)).toEqual({
      canCreate: false,
      createReason: 'missing-permission'
    });
  });

  it('快照未取到：原因是授权未知', () => {
    expect(deriveRowCapabilities(DATABASE_SCOPED, ROW, { databaseScope: TEAM })).toMatchObject({
      editReason: 'grants-unknown',
      deleteReason: 'grants-unknown'
    });
  });
});
