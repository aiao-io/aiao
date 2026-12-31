import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applicationOverrides, mergeApplicationBaseline, readApplication } from './application.js';
import { readInstallBaseline } from './install-check.js';
import { readMigrations } from './migrate.js';
import { shopApplication, shopEntities, shopMigrations } from './shop-application.testing.js';

/** 商城的应用目录（US-344 AC#10）：不碰库就看得出的几件事。装进库里的见 `shop-install.integration.spec.ts`。 */
interface RollbackNote {
  readonly name: string;
  readonly rollback: string;
  readonly dataImpact: string;
}
const notesIn = async (file: string) =>
  (JSON.parse(await readFile(file, 'utf8')) as { migrations: RollbackNote[] }).migrations;
/** 去掉行注释之后的 SQL。 */
const code = (sql: string) => sql.replaceAll(/--.*$/gm, '');
const maskEmail = /(?:CREATE OR REPLACE|DROP) FUNCTION (?:IF EXISTS )?[^;(]*\bmask_email\b/;
const claimsTable = 'CREATE TABLE IF NOT EXISTS admin_private.catalog_item_ids';

describe('商城的应用目录', () => {
  it('安装程序认得它：迁移的写法都对，基线只新增条目，登记的实体与换掉的平台函数都写在里面', async () => {
    const { migrations, baseline } = await readApplication(shopApplication);
    expect(migrations.map(({ name }) => name)).toEqual(shopMigrations);
    expect(Object.keys(baseline.registrations).sort()).toEqual(shopEntities.map(([, entity]) => `public.${entity}`));
    expect(Object.keys(baseline.overrides).sort()).toEqual([...applicationOverrides].sort());
    const merged = mergeApplicationBaseline(await readInstallBaseline(), baseline);
    expect(merged.overrides).toMatchObject(baseline.overrides);
  });

  it('自带回滚说明，与它的迁移逐份对应；协作包的那一份里没有它们', async () => {
    const own = await notesIn(path.join(shopApplication, 'migrations.json'));
    expect(own.map(({ name }) => name)).toEqual(shopMigrations);
    const collaboration = await notesIn(path.join(shopApplication, '..', 'supabase', 'migrations.json'));
    expect(collaboration.filter(({ name }) => shopMigrations.includes(name))).toEqual([]);
  });

  it('遮掩邮箱的函数归协作包：商城不定义它，回滚也不删它，否则成员审计的触发器会跟着坏掉', async () => {
    const { migrations } = await readApplication(shopApplication);
    const notes = await notesIn(path.join(shopApplication, 'migrations.json'));
    expect(migrations.filter(({ sql }) => maskEmail.test(code(sql))).map(({ name }) => name)).toEqual([]);
    expect(notes.filter(({ rollback }) => maskEmail.test(rollback)).map(({ name }) => name)).toEqual([]);
    expect((await readMigrations()).filter(({ sql }) => maskEmail.test(code(sql)))).toHaveLength(1);
  });

  it('认领商品标识的表由商城建，写成已经有了就跳过；两边的迁移都不删它：旧版协作包在每个库里都建过它', async () => {
    const { migrations } = await readApplication(shopApplication);
    expect(migrations.filter(({ sql }) => code(sql).includes(claimsTable)).map(({ name }) => name)).toEqual([
      '202612130282_public_catalog.sql'
    ]);
    const all = [...(await readMigrations()), ...migrations];
    expect(all.filter(({ sql }) => /DROP TABLE[^;]*catalog_item_ids/.test(code(sql)))).toEqual([]);
  });

  it('商品的唯一性由认领表守着，不在 rx_team.records 上：那里的唯一冲突平台按可重试处理（ADMIN-US-290 构建计划 C15）', async () => {
    const { migrations } = await readApplication(shopApplication);
    const catalog = code(migrations.find(({ name }) => name === '202612130282_public_catalog.sql')?.sql ?? '');
    expect(catalog).toContain('ON rx_team.records');
    expect(catalog).toContain('INSERT INTO admin_private.catalog_item_ids');
    expect(catalog).not.toMatch(/CREATE UNIQUE INDEX[^;]*rx_team\.records/);
  });

  it('主干记录上的两个触发器声明在它的基线里，协作包自己的基线里没有', async () => {
    const { baseline } = await readApplication(shopApplication);
    const own = await readInstallBaseline();
    for (const trigger of ['rx_team.records.check_catalog_item', 'rx_team.records.publish_catalog_item']) {
      expect(baseline.triggers[trigger], trigger).toMatchObject({ enabled: true });
      expect(own.triggers[trigger], trigger).toBeUndefined();
    }
  });
});
