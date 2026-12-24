/**
 * @fileoverview US-217 备份目标的两项身份：加密认证域与实体结构指纹，所有 adapter 共用同一个算法。
 */

import { describe, expect, it } from 'vitest';
import type { AiaoRx } from '../../AiaoRx.js';
import { isAiaoRxBackupError } from '../../backup/backup-error.js';
import {
  assertAiaoRxRestoreIdentity,
  getAiaoRxBackupAuthDomain,
  getAiaoRxBackupSchemaFingerprint
} from '../../backup/backup-target.js';
import { computeAiaoRxSchemaFingerprint } from '../../backup/schema-fingerprint.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { PropertyType } from '../../entity/metadata-options.interface.js';
import {
  getAiaoRxIdentityKey,
  identityClaimName,
  identityWatermarkName,
  type AiaoRxIdentity
} from '../../system/identity-binding.js';

@Entity({
  name: 'TargetPlain',
  namespace: 'bt',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class TargetPlain extends EntityBase {}

@Entity({
  name: 'TargetSecret',
  namespace: 'bt',
  properties: [{ name: 'secret', type: PropertyType.string, encrypted: true }]
})
class TargetSecret extends EntityBase {}

const fakeAiaoRx = (entities: EntityType[]): AiaoRx => ({ config: { dbName: 'notes', entities } }) as unknown as AiaoRx;

describe('getAiaoRxBackupAuthDomain', () => {
  it('没有加密列时为 null', () => {
    expect(getAiaoRxBackupAuthDomain(fakeAiaoRx([TargetPlain]))).toBeNull();
  });

  it('任一实体声明加密列时为库名', () => {
    expect(getAiaoRxBackupAuthDomain(fakeAiaoRx([TargetPlain, TargetSecret]))).toBe('notes');
  });
});

describe('getAiaoRxBackupSchemaFingerprint', () => {
  it('等于实体集合的结构指纹', () => {
    const entities = [TargetPlain, TargetSecret];
    expect(getAiaoRxBackupSchemaFingerprint(fakeAiaoRx(entities))).toBe(computeAiaoRxSchemaFingerprint(entities));
  });
});

describe('assertAiaoRxRestoreIdentity（US-040）', () => {
  const alice: AiaoRxIdentity = { scope: 'https://backup.test', subject: 'alice' };
  const bob: AiaoRxIdentity = { scope: 'https://backup.test', subject: 'bob' };
  const target = (identity?: AiaoRxIdentity): AiaoRx =>
    ({ config: { dbName: 'notes', identity } }) as unknown as AiaoRx;
  const boundTo = (identity: AiaoRxIdentity) => [
    identityClaimName(),
    identityWatermarkName(getAiaoRxIdentityKey(identity))
  ];
  const failure = (run: () => void): unknown => {
    try {
      run();
    } catch (error) {
      return error;
    }
    return undefined;
  };

  it('目标没有声明身份时放行，库绑定了谁都一样（与 US-035「不声明时行为不变」一致）', () => {
    expect(() => assertAiaoRxRestoreIdentity(target(), boundTo(alice))).not.toThrow();
  });

  it('库没有绑定、或绑定的正是目标的身份时放行', () => {
    expect(() => assertAiaoRxRestoreIdentity(target(bob), ['__rx_system_schema__:8'])).not.toThrow();
    expect(() => assertAiaoRxRestoreIdentity(target(alice), boundTo(alice))).not.toThrow();
  });

  it('库绑定的是别的身份时报 incompatible_archive，details.field 为 identity', () => {
    const error = failure(() => assertAiaoRxRestoreIdentity(target(bob), boundTo(alice)));
    expect(isAiaoRxBackupError(error) && error.code).toBe('incompatible_archive');
    expect(isAiaoRxBackupError(error) && error.details.field).toBe('identity');
  });

  it('库绑定的是 0.0.29 写的旧摘要：原主人放行，别人照样拒绝', () => {
    // npm 上 0.0.29 对 alice 算出的摘要，写死的真实值；行名前缀由适配器读归档时换成现名
    const legacyBoundToAlice = [
      identityClaimName(),
      '__rx_identity__:32165e471f79fb9ddfd1345f28b5999f4235095c8907b12eabab0278f0e5fbfc'
    ];
    expect(() => assertAiaoRxRestoreIdentity(target(alice), legacyBoundToAlice)).not.toThrow();
    const error = failure(() => assertAiaoRxRestoreIdentity(target(bob), legacyBoundToAlice));
    expect(isAiaoRxBackupError(error) && error.code).toBe('incompatible_archive');
    expect(isAiaoRxBackupError(error) && error.details.field).toBe('identity');
  });

  it('库里的首次绑定没有完成（只有竞争行、没有水位行）时报 corrupt_archive', () => {
    const error = failure(() => assertAiaoRxRestoreIdentity(target(bob), [identityClaimName()]));
    expect(isAiaoRxBackupError(error) && error.code).toBe('corrupt_archive');
    expect(isAiaoRxBackupError(error) && error.details.field).toBe('identity');
  });
});
