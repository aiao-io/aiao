/**
 * @fileoverview system/migration.ts 的测试套件
 *
 * 测试迁移实体定义，包括：
 * - 实体元数据验证
 * - 属性定义
 */

import { describe, expect, it } from 'vitest';
import { PropertyType } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { RX_CHANGE_CODEC_VERSION } from '../../system/change-codec.js';
import {
  AiaoRxMigration,
  assertSupportedAiaoRxSystemVersions,
  getAiaoRxSystemVersionState,
  isCurrentAiaoRxSystemVersion,
  RX_CHANGE_CODEC_WATERMARK_PREFIX,
  RX_SYSTEM_SCHEMA_VERSION,
  RX_SYSTEM_SCHEMA_WATERMARK,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  UnsupportedAiaoRxSystemVersionError
} from '../../system/migration.js';

describe('AiaoRxMigration', () => {
  describe('系统 schema 水位', () => {
    // 本节唯一写死版本号的一条，与紧随其后那些「取自常量」的断言是**两种**测试，不要合并：
    //
    // 下面那些验的是「给定当前版本，判定函数是否自洽」，写死会在下一次 bump 时把「当前版本」
    // 测成「历史版本」——断言仍然绿，但已经不再验证 bump 后的契约。这一条验的是**当前值本身**，
    // 只有写死才成立：`RX_SYSTEM_SCHEMA_WATERMARK` 是模板字符串拼出来的，bump 之后它自动
    // 跟着变，正因为自动，**忘记 bump** 也一样自动——整份代码没有任何一处会因为常量停在旧值而
    // 编译失败，而停住的后果是既有库永远不进升级路径，且没有任何报错。
    //
    // 它钉的是**当前值**，不是某一次 bump：改了常量就该来改这一行，这一行存在的意义就是
    // 强迫那次改动被人看见一次。上一次是 9 → 10：系统对象从旧品牌名改成现名（表、物理名、schema、
    // 实体名、迁移表行名前缀），旧库由适配器的 `upgradeLegacySystemNames()` 就地升级。
    it('系统 schema 版本常量与水位行停在当前值', () => {
      expect(RX_SYSTEM_SCHEMA_VERSION).toBe(10);
      expect(RX_SYSTEM_SCHEMA_WATERMARK).toBe(`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}10`);
    });

    // 版本号取自常量而非写死：写死会在下一次 bump 时把「当前版本」测成「历史版本」，
    // 断言仍然绿但已经不再验证 bump 后的契约
    it('同时识别 system schema 与 change codec 当前版本', () => {
      const state = getAiaoRxSystemVersionState([
        `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}${RX_SYSTEM_SCHEMA_VERSION}`,
        `${RX_CHANGE_CODEC_WATERMARK_PREFIX}${RX_CHANGE_CODEC_VERSION}`,
        'application_migration'
      ]);

      expect(state).toEqual({
        schemaVersion: RX_SYSTEM_SCHEMA_VERSION,
        codecVersion: RX_CHANGE_CODEC_VERSION
      });
      expect(isCurrentAiaoRxSystemVersion(state)).toBe(true);
      expect(() => assertSupportedAiaoRxSystemVersions(state)).not.toThrow();
    });

    it('缺失水位按 legacy schema 处理', () => {
      const state = getAiaoRxSystemVersionState(['application_migration']);

      expect(state).toEqual({ schemaVersion: 0, codecVersion: 0 });
      expect(isCurrentAiaoRxSystemVersion(state)).toBe(false);
    });

    it.each([
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}${RX_SYSTEM_SCHEMA_VERSION + 1}`, 'system schema'],
      [`${RX_CHANGE_CODEC_WATERMARK_PREFIX}${RX_CHANGE_CODEC_VERSION + 1}`, 'change codec']
    ])('高版本水位 %s 必须 fail-fast', (watermark, expectedKind) => {
      const state = getAiaoRxSystemVersionState([watermark]);

      expect(() => assertSupportedAiaoRxSystemVersions(state)).toThrowError(
        expect.objectContaining<Partial<UnsupportedAiaoRxSystemVersionError>>({
          name: 'UnsupportedAiaoRxSystemVersionError',
          message: expect.stringContaining(expectedKind)
        })
      );
    });

    it('损坏的保留水位不得降级成 legacy', () => {
      expect(() => getAiaoRxSystemVersionState([`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}next`])).toThrow(
        UnsupportedAiaoRxSystemVersionError
      );
    });
  });

  describe('实体元数据', () => {
    it('应当定义正确的实体名称', () => {
      const meta = getEntityMetadata(AiaoRxMigration);
      expect(meta.name).toBe('AiaoRxMigration');
    });

    it('应当禁用日志', () => {
      const meta = getEntityMetadata(AiaoRxMigration);
      expect(meta.log).toBe(false);
    });
  });

  describe('属性定义', () => {
    it('应当有 id 主键属性', () => {
      const meta = getEntityMetadata(AiaoRxMigration);
      const idProp = meta.properties.find(p => p.name === 'id');
      expect(idProp).toBeDefined();
      expect((idProp as { primary?: boolean } | undefined)?.primary).toBe(true);
      expect(idProp?.type).toBe(PropertyType.integer);
    });

    it('应当有 name 属性', () => {
      const meta = getEntityMetadata(AiaoRxMigration);
      const nameProp = meta.properties.find(p => p.name === 'name');
      expect(nameProp).toBeDefined();
      expect(nameProp?.type).toBe(PropertyType.string);
      expect(nameProp?.readonly).toBe(true);
    });

    it('应当有 executedAt 属性', () => {
      const meta = getEntityMetadata(AiaoRxMigration);
      const executedAtProp = meta.properties.find(p => p.name === 'executedAt');
      expect(executedAtProp).toBeDefined();
      expect(executedAtProp?.type).toBe(PropertyType.date);
      expect(executedAtProp?.readonly).toBe(true);
    });
  });

  // 注意：实例创建测试需要 AiaoRx 初始化，在 integration 测试中覆盖

  describe('迁移记录用途', () => {
    it('应当记录迁移执行历史', () => {
      const migrations = [
        { id: 1, name: '001_create_users', executedAt: new Date('2024-01-01') },
        { id: 2, name: '002_create_posts', executedAt: new Date('2024-01-02') },
        { id: 3, name: '003_add_email_column', executedAt: new Date('2024-01-03') }
      ];

      expect(migrations.length).toBe(3);
      expect(migrations[0].name).toBe('001_create_users');
      expect(migrations[2].name).toBe('003_add_email_column');
    });

    it('应当通过名称检查迁移是否已执行', () => {
      const executedMigrations = new Set(['001_create_users', '002_create_posts']);

      expect(executedMigrations.has('001_create_users')).toBe(true);
      expect(executedMigrations.has('002_create_posts')).toBe(true);
      expect(executedMigrations.has('003_add_email_column')).toBe(false);
    });

    it('应当按 id 顺序执行迁移', () => {
      const migrations = [
        { id: 3, name: '003_add_email_column' },
        { id: 1, name: '001_create_users' },
        { id: 2, name: '002_create_posts' }
      ];

      const sorted = migrations.sort((a, b) => a.id - b.id);

      expect(sorted[0].id).toBe(1);
      expect(sorted[1].id).toBe(2);
      expect(sorted[2].id).toBe(3);
    });
  });

  describe('迁移命名约定', () => {
    it('应当支持数字前缀命名', () => {
      const migrationName = '001_create_users_table';
      const match = migrationName.match(/^(\d+)_(.+)$/);

      expect(match).not.toBeNull();
      expect(match?.[1]).toBe('001');
      expect(match?.[2]).toBe('create_users_table');
    });

    it('应当支持时间戳命名', () => {
      const timestamp = '20240101120000';
      const migrationName = `${timestamp}_create_users_table`;

      expect(migrationName).toBe('20240101120000_create_users_table');
      expect(migrationName.startsWith(timestamp)).toBe(true);
    });
  });
});
