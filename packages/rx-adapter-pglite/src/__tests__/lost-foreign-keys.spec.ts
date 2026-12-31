/**
 * @fileoverview 随列一起删掉的复合外键，实体仍声明着的是哪几条（US-045）：在真实 PostgreSQL 上读。
 */
import { Entity, EntityBase, getEntityMetadata, PropertyType, WorktreeTableSet } from '@aiao/rx';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compositeForeignKeysUsing,
  lostDeclaredForeignKeys,
  type TargetedForeignKey
} from '../table/foreign-key-constraints.js';

@Entity({
  name: 'Note',
  namespace: 'app',
  tableName: 'note',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class Note extends EntityBase {}

const note = getEntityMetadata(Note);
const FOLDER = 'FOREIGN KEY (region, tenant, folder_code) REFERENCES app.folder(region, tenant, code)';

describe('lostDeclaredForeignKeys', () => {
  let db: PGlite;
  let folder: number;
  let other: number;
  beforeEach(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE SCHEMA app;
      CREATE TABLE app.folder (region text, tenant text, code text, UNIQUE (region, tenant, code), UNIQUE (tenant, code));
      CREATE TABLE app.other (tenant text, code text, UNIQUE (tenant, code));
      CREATE TABLE app.note (region text, tenant text, folder_code text, parent_code text, area text);
      ALTER TABLE app.note ADD CONSTRAINT note_folder_fk ${FOLDER};
    `);
    const { rows } = await db.query<{ folder: number; other: number }>(
      `SELECT 'app.folder'::regclass::oid::integer AS folder, 'app.other'::regclass::oid::integer AS other`
    );
    ({ folder, other } = rows[0]);
  });
  afterEach(() => db.close());

  const declare = (name: string, columns: readonly string[], target = folder): TargetedForeignKey => ({
    name,
    columns,
    mapped: note,
    mappedColumns: ['tenant', 'code'],
    create: '',
    target
  });
  const using = (column: string) => compositeForeignKeysUsing(db, note, column, WorktreeTableSet.MAIN);
  /** 查好用着 `region` 的外键，跑完 `migrated`，看声明着的里面丢了哪几条 */
  const lost = async (declared: readonly TargetedForeignKey[], migrated: string): Promise<string[]> => {
    const [stored] = await using('region');
    await db.exec(migrated);
    return (await lostDeclaredForeignKeys(db, stored, declared)).map(({ name }) => name);
  };
  const DROP = 'ALTER TABLE app.note DROP COLUMN region;';

  it('只查用着这一列的复合外键；单列的不算', async () => {
    await db.exec('ALTER TABLE app.folder ADD UNIQUE (code)');
    await db.exec('ALTER TABLE app.note ADD CONSTRAINT single FOREIGN KEY (parent_code) REFERENCES app.folder(code)');
    expect((await using('region')).map(({ name }) => name)).toEqual(['note_folder_fk']);
    expect(await using('parent_code')).toEqual([]);
    expect(await using('area')).toEqual([]);
  });

  it('引用同一张表的声明有几条：是列都在丢掉的那条里的那一条，别的早就没有约束也不管', async () => {
    const declared = [declare('parent', ['tenant', 'parent_code']), declare('folder', ['tenant', 'folder_code'])];
    expect(await lost(declared, DROP)).toEqual(['folder']);
  });

  it('建回来了就不算丢：看列与引用的列，不看名字、不看顺序', async () => {
    const rebuilt = 'ALTER TABLE app.note ADD CONSTRAINT x FOREIGN KEY (folder_code, tenant) REFERENCES app.folder';
    const declared = [declare('folder', ['tenant', 'folder_code'])];
    expect(await lost(declared, `${DROP} ${rebuilt}(code, tenant);`)).toEqual([]);
  });

  it('列与引用的列对不上、引用了别的表：不是它', async () => {
    const add = 'ALTER TABLE app.note ADD FOREIGN KEY (tenant, folder_code) REFERENCES';
    const declared = [declare('folder', ['tenant', 'folder_code'])];
    const wrong = `${DROP} ${add} app.folder(code, tenant); ${add} app.other(tenant, code);`;
    expect(await lost(declared, wrong)).toEqual(['folder']);
  });

  it('列在删列之后改了名：按列号认得出', async () => {
    const renamed = `${DROP} ALTER TABLE app.note RENAME COLUMN tenant TO org; ALTER TABLE app.note RENAME COLUMN folder_code TO code;`;
    expect(await lost([declare('folder', ['org', 'code'])], renamed)).toEqual(['folder']);
  });

  it.each([
    ['没有引用同一张表的声明', () => [declare('folder', ['tenant', 'folder_code'], other)], DROP],
    ['引用同一张表，一列也不重合', () => [declare('area', ['area', 'parent_code'])], DROP],
    ['丢的那条不声明了，另一条共用着一列，从来没有约束', () => [declare('parent', ['tenant', 'parent_code'])], DROP],
    [
      '它的列全删掉了',
      () => [declare('folder', ['area', 'parent_code'])],
      `${DROP} ALTER TABLE app.note DROP COLUMN tenant, DROP COLUMN folder_code;`
    ],
    ['约束其实还在', () => [declare('folder', ['tenant', 'folder_code'])], '']
  ])('%s：没有丢', async (_what, declared, migrated) => {
    expect(await lost(declared(), migrated)).toEqual([]);
  });
});
