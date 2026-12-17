/**
 * @fileoverview US-217 manifest 结构校验与兼容性判定（AC#5 / AC#13 / AC#14）。
 *
 * @remarks
 * 这一步发生在恢复写入目标**之前**，是「不兼容就不碰目标」的唯一闸门，所以每一项都要能单独
 * 触发、并在 `details.field` 里说清是哪一项。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRxBackupError, type AiaoRxBackupErrorCode } from '../../backup/backup-error.js';
import { assertAiaoRxBackupCompatible, parseAiaoRxBackupManifest } from '../../backup/backup-manifest.js';
import type { AiaoRxBackupCompatibility } from '../../backup/backup.interface.js';
import { RX_BACKUP_SCOPE } from '../../backup/backup.interface.js';
import { sampleManifest } from './fixtures/archive.js';

const expectThrows = (fn: () => unknown, code: AiaoRxBackupErrorCode, field?: string) => {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AiaoRxBackupError);
  expect((caught as AiaoRxBackupError).code).toBe(code);
  expect((caught as AiaoRxBackupError).details.field).toBe(field);
  return caught as AiaoRxBackupError;
};

const target = (overrides: Partial<AiaoRxBackupCompatibility> = {}): AiaoRxBackupCompatibility => ({
  adapterName: 'pglite',
  engine: 'postgres',
  engineCompatibility: 'postgres-17',
  extensions: ['vector', 'pg_trgm'],
  systemSchemaVersion: 6,
  changeCodecVersion: 1,
  schemaFingerprint: 'f'.repeat(64),
  constraintFingerprint: 'c'.repeat(64),
  authDomain: null,
  ...overrides
});

type Loose = Record<string, unknown>;

/**
 * 深拷贝样例 manifest，按点路径删除（`value` 省略）或改写一个字段。
 */
const edited = (path: string, ...value: [unknown?]): unknown => {
  const clone = structuredClone(sampleManifest()) as unknown as Loose;
  const segments = path.split('.');
  const last = segments.pop()!;
  const parent = segments.reduce<Loose>((node, key) => node[key] as Loose, clone);
  if (value.length === 0) delete parent[last];
  else parent[last] = value[0];
  return clone;
};

describe('parseAiaoRxBackupManifest', () => {
  it('合法 manifest 原样返回', () => {
    expect(parseAiaoRxBackupManifest(structuredClone(sampleManifest()))).toEqual(sampleManifest());
  });

  it('范围声明与冻结常量一致（AC#14）', () => {
    expect(sampleManifest().scope).toEqual(RX_BACKUP_SCOPE);
    expect(Object.isFrozen(RX_BACKUP_SCOPE)).toBe(true);
  });

  it.each([
    'format',
    'formatVersion',
    'createdAt',
    'scope',
    'scope.database',
    'scope.externalFiles',
    'adapter',
    'adapter.name',
    'adapter.engine',
    'adapter.engineVersion',
    'adapter.engineCompatibility',
    'adapter.extensions',
    'adapter.storage',
    'rx',
    'rx.version',
    'rx.systemSchemaVersion',
    'rx.changeCodecVersion',
    'schemaFingerprint',
    'encryption'
  ])('缺少 %s', path => {
    expectThrows(() => parseAiaoRxBackupManifest(edited(path)), 'incompatible_archive', path);
  });

  it.each<[string, string, unknown]>([
    ['format', 'format', 'tar'],
    ['formatVersion', 'formatVersion', 2],
    ['scope.database', 'scope.database', 'partial'],
    ['scope.externalFiles', 'scope.externalFiles', 'included'],
    ['adapter.extensions', 'adapter.extensions', ['ok', 3]],
    ['rx.systemSchemaVersion', 'rx.systemSchemaVersion', '6'],
    ['rx.changeCodecVersion', 'rx.changeCodecVersion', 1.5],
    ['schemaFingerprint', 'schemaFingerprint', 'not-hex'],
    ['encryption.authDomain', 'encryption', { authDomain: 1 }],
    ['createdAt', 'createdAt', 'yesterday']
  ])('%s 取值非法', (field, path, value) => {
    expectThrows(() => parseAiaoRxBackupManifest(edited(path, value)), 'incompatible_archive', field);
  });

  it.each([null, 'x', 1, []])('根不是对象：%j', value => {
    expectThrows(() => parseAiaoRxBackupManifest(value), 'incompatible_archive', 'manifest');
  });
});

describe('assertAiaoRxBackupCompatible', () => {
  it('完全一致时通过', () => {
    expect(() => assertAiaoRxBackupCompatible(sampleManifest(), target())).not.toThrow();
  });

  it('只记录不比较：AiaoRX 版本、引擎完整版本、源存储后端、创建时间', () => {
    const manifest = sampleManifest({
      rx: { version: '9.9.9', systemSchemaVersion: 6, changeCodecVersion: 1 },
      adapter: { ...sampleManifest().adapter, engineVersion: '17.9', storage: 'idb' },
      createdAt: '2000-01-01T00:00:00.000Z'
    });
    expect(() => assertAiaoRxBackupCompatible(manifest, target())).not.toThrow();
  });

  it.each<[string, Partial<AiaoRxBackupCompatibility>]>([
    ['adapter.name', { adapterName: 'sqlite' }],
    ['adapter.engine', { engine: 'sqlite' }],
    ['adapter.engineCompatibility', { engineCompatibility: 'postgres-18' }],
    ['adapter.extensions', { extensions: ['pg_trgm'] }],
    ['rx.systemSchemaVersion', { systemSchemaVersion: 7 }],
    ['rx.changeCodecVersion', { changeCodecVersion: 2 }],
    ['schemaFingerprint', { schemaFingerprint: 'e'.repeat(64) }]
  ])('%s 不匹配', (field, overrides) => {
    const error = expectThrows(
      () => assertAiaoRxBackupCompatible(sampleManifest(), target(overrides)),
      'incompatible_archive',
      field
    );
    expect(error.details.expected).toBeDefined();
    expect(error.details.actual).toBeDefined();
  });

  it('兼容读取旧格式和旧 manifest 键，并规范化为新键', () => {
    const legacy = structuredClone(sampleManifest()) as unknown as Loose;
    legacy.format = 'rxdb-backup';
    legacy.rxdb = legacy.rx;
    delete legacy.rx;
    const parsed = parseAiaoRxBackupManifest(legacy);
    expect(parsed.format).toBe('rx-backup');
    expect(parsed.rx).toEqual(sampleManifest().rx);
  });

  it('新旧 manifest 键同时存在但内容不一致时拒绝', () => {
    const legacy = structuredClone(sampleManifest()) as unknown as Loose;
    legacy.rxdb = { ...(legacy.rx as object), version: '0.0.28' };
    expectThrows(() => parseAiaoRxBackupManifest(legacy), 'incompatible_archive', 'rx');
  });

  it('目标多出的扩展不影响兼容', () => {
    expect(() =>
      assertAiaoRxBackupCompatible(
        sampleManifest({ adapter: { ...sampleManifest().adapter, extensions: [] } }),
        target()
      )
    ).not.toThrow();
  });

  it('认证域不同报 auth_domain_mismatch（AC#13）', () => {
    const manifest = sampleManifest({ encryption: { authDomain: 'notes@0_1' } });
    expectThrows(
      () => assertAiaoRxBackupCompatible(manifest, target({ authDomain: 'other@0_1' })),
      'auth_domain_mismatch',
      'encryption.authDomain'
    );
  });

  it('认证域相同即可，与物理位置无关', () => {
    const manifest = sampleManifest({ encryption: { authDomain: 'notes@0_1' } });
    expect(() => assertAiaoRxBackupCompatible(manifest, target({ authDomain: 'notes@0_1' }))).not.toThrow();
  });

  it('一边加密一边不加密', () => {
    const encrypted = sampleManifest({ encryption: { authDomain: 'notes@0_1' } });
    expectThrows(() => assertAiaoRxBackupCompatible(encrypted, target()), 'incompatible_archive', 'encryption');
    expectThrows(
      () => assertAiaoRxBackupCompatible(sampleManifest(), target({ authDomain: 'notes@0_1' })),
      'incompatible_archive',
      'encryption'
    );
  });
});

/**
 * `@aiao/rxdb` 0.0.29 及更早写的归档：格式标识 `rxdb-backup`、版本段键 `rxdb`。
 * 下面的旧值是**模拟旧归档的输入**，不是遗留的旧名——别随改名一起替换掉。
 */
describe('旧归档（rxdb-backup / rxdb 键）', () => {
  const legacyManifest = (): Loose => {
    const clone = structuredClone(sampleManifest()) as unknown as Loose;
    clone['format'] = 'rxdb-backup';
    clone['rxdb'] = clone['rx'];
    delete clone['rx'];
    return clone;
  };

  it('读取时认旧格式与旧键，并规范化成现名', () => {
    const parsed = parseAiaoRxBackupManifest(legacyManifest());
    expect(parsed).toEqual(sampleManifest());
    expect(parsed.format).toBe('rx-backup');
  });

  it('新旧版本段同时出现且一致时通过，不一致按 incompatible_archive 拒绝', () => {
    const both = legacyManifest();
    both['rx'] = structuredClone(both['rxdb']);
    expect(() => parseAiaoRxBackupManifest(both)).not.toThrow();

    const conflicting = legacyManifest();
    conflicting['rx'] = { ...(conflicting['rxdb'] as Loose), systemSchemaVersion: 9 };
    expectThrows(() => parseAiaoRxBackupManifest(conflicting), 'incompatible_archive', 'rx');
  });

  it('两种版本段键都没有时仍报 rx 缺失', () => {
    const none = legacyManifest();
    delete none['rxdb'];
    expectThrows(() => parseAiaoRxBackupManifest(none), 'incompatible_archive', 'rx');
  });

  it('未知格式标识照旧拒绝', () => {
    const unknown = legacyManifest();
    unknown['format'] = 'other-backup';
    expectThrows(() => parseAiaoRxBackupManifest(unknown), 'incompatible_archive', 'format');
  });
});

describe('系统 schema 版本窗口', () => {
  const withSchemaVersion = (version: number) =>
    sampleManifest({ rx: { version: '0.0.28', systemSchemaVersion: version, changeCodecVersion: 1 } });

  it('0.0.28 的 7 到目标版本之间的归档可恢复（首次 connect 时升级）', () => {
    for (const version of [7, 8, 9, 10]) {
      expect(() =>
        assertAiaoRxBackupCompatible(withSchemaVersion(version), target({ systemSchemaVersion: 10 }))
      ).not.toThrow();
    }
  });

  it('比 7 更旧、或比目标更新的归档拒绝，details.field 指出是版本', () => {
    for (const version of [6, 11]) {
      const error = expectThrows(
        () => assertAiaoRxBackupCompatible(withSchemaVersion(version), target({ systemSchemaVersion: 10 })),
        'incompatible_archive',
        'rx.systemSchemaVersion'
      );
      expect(error.details).toMatchObject({ expected: 10, actual: version });
    }
  });

  it('变更编码版本没有升级阶梯，仍要求严格相等', () => {
    const manifest = sampleManifest({ rx: { version: '0.0.28', systemSchemaVersion: 7, changeCodecVersion: 2 } });
    expectThrows(
      () => assertAiaoRxBackupCompatible(manifest, target({ systemSchemaVersion: 10, changeCodecVersion: 1 })),
      'incompatible_archive',
      'rx.changeCodecVersion'
    );
  });
});
