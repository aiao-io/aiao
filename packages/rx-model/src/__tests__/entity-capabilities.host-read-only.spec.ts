/**
 * @fileoverview US-542 — 宿主页面传入的外部只读并入能力派生
 *
 * 外部只读（`hostReadOnly`）与只读实例一样关掉新增、编辑、删除三项，原因单列为 `'read-only-host'`；
 * 改回假时结论回到只按实体声明、授权快照与实例派生，按行派生不变。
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
const plain: Declared = {};
const scoped: Declared = {
  access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
  permissions: { create: EDIT, update: EDIT, delete: EDIT }
};

describe('外部只读（US-542）', () => {
  it('为真时三项能力全关，不论权限声明', () => {
    expect(deriveEntityCapabilities(plain, { hostReadOnly: true })).toEqual({
      canCreate: false,
      canEdit: false,
      canDelete: false
    });
  });

  it('按行与待建的行都关闭，原因是 read-only-host', () => {
    expect(deriveRowCapabilities(plain, { id: 'r1' }, { hostReadOnly: true })).toEqual({
      canEdit: false,
      canDelete: false,
      editReason: 'read-only-host',
      deleteReason: 'read-only-host'
    });
    expect(deriveCreateCapability(plain, {}, { hostReadOnly: true })).toEqual({
      canCreate: false,
      createReason: 'read-only-host'
    });
  });

  it('写入口全关的原因：外部只读为 read-only-host，只读实例优先', () => {
    expect(deriveWriteBlockedReason(plain, { hostReadOnly: true })).toBe('read-only-host');
    expect(deriveWriteBlockedReason(plain, { hostReadOnly: true, readOnly: true })).toBe('read-only-instance');
  });

  it('改回假：回到按授权快照逐行派生', () => {
    const grants = AiaoRxGrantSnapshot.known(
      [
        { scope: 'tenant:a', permissions: ['read', 'edit'] },
        { scope: 'tenant:b', permissions: ['read'] }
      ],
      'app',
      new Date(0)
    );
    const context = { hostReadOnly: false, grants };
    expect(deriveWriteBlockedReason(scoped, context)).toBeUndefined();
    expect(deriveRowCapabilities(scoped, { tenantId: 'a' }, context).canEdit).toBe(true);
    expect(deriveRowCapabilities(scoped, { tenantId: 'b' }, context)).toMatchObject({
      canEdit: false,
      editReason: 'missing-permission'
    });
  });
});
