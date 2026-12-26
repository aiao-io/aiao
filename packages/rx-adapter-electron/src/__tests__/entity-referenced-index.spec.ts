/**
 * @fileoverview 旧表后来才声明唯一索引，又被新实体的复合外键引用（US-045）：能建就补上，建不了就在打开库时说清楚。
 *
 * 外键引用的列上没有唯一索引时，PostgreSQL 不让建表，只说没有匹配的唯一约束；SQLite 照样建表，之后外键两头都写不了。
 * SQLite 与 PGlite 跑同一组用例，报错的说法也相同（AC#14）。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityIndexMetadataOptions,
  type EntityMetadataOptions,
  type EntityType,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationExecutor,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { migration, REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

const text = (name: Uncapitalize<string>) => ({ name, type: PropertyType.string, nullable: true }) as const;
const ORG: EntityMetadataOptions = {
  name: 'Org',
  namespace: 'app',
  tableName: 'org',
  properties: [text('title'), text('region'), text('code')]
};
const NOTE: EntityMetadataOptions = {
  name: 'Note',
  namespace: 'app',
  tableName: 'note',
  properties: [text('title')]
};
const owner = (properties: [string, ...string[]], mappedProperties: [string, ...string[]]): EntityMetadataOptions => ({
  name: 'Owner',
  namespace: 'app',
  tableName: 'owner',
  properties: [text('title'), text('region'), text('orgCode'), { ...text('orgId'), type: PropertyType.uuid }],
  foreignKeys: [{ name: 'owner_org', properties, mappedEntity: 'Org', mappedNamespace: 'app', mappedProperties }]
});

@Entity(ORG)
class Org extends EntityBase {}

@Entity({ ...ORG, indexes: [{ name: 'region_code', properties: ['region', 'code'], unique: true }] })
class OrgKeyed extends EntityBase {}

@Entity({
  ...ORG,
  indexes: [{ name: 'region_code', properties: ['region', 'code'], unique: true, normalized: true }]
})
class OrgNormalized extends EntityBase {}

@Entity({ ...ORG, properties: [text('title'), text('region'), { ...text('code'), unique: true }] })
class OrgWithUniqueCode extends EntityBase {}

@Entity(owner(['region', 'orgCode'], ['region', 'code']))
class Owner extends EntityBase {}

/** 外键里列的先后与索引里的相反 */
@Entity(owner(['orgCode', 'region'], ['code', 'region']))
class OwnerReversed extends EntityBase {}

@Entity(owner(['orgCode'], ['code']))
class OwnerOfCode extends EntityBase {}

/** 引用的是主键，用不着另外的唯一索引 */
@Entity(owner(['orgId'], ['id']))
class OwnerOfId extends EntityBase {}

const versionOf = (metadata: EntityMetadataOptions): EntityType => {
  @Entity(metadata)
  class Version extends EntityBase {}
  return Version;
};
const PAIR: EntityIndexMetadataOptions = { name: 'pair', properties: ['region', 'code'], unique: true };
const ORG_WITH_KIND = [text('title'), text('region'), text('code'), text('kind')];
/** `key` 先是两列，后来的版本加了一列，两列的另起了名字 */
const OrgOldKey = versionOf({ ...ORG, properties: ORG_WITH_KIND, indexes: [{ ...PAIR, name: 'key' }] });
const OrgNewKey = versionOf({
  ...ORG,
  properties: ORG_WITH_KIND,
  indexes: [{ name: 'key', properties: ['region', 'code', 'kind'], unique: true }, PAIR]
});
/** 只有 `key` 这两列的旧版本，还没有 `kind` */
const OrgKey = versionOf({ ...ORG, indexes: [{ ...PAIR, name: 'key' }] });
const Deal = versionOf({
  name: 'Deal',
  namespace: 'app',
  tableName: 'deal',
  properties: [text('region'), text('orgCode'), text('kind')],
  foreignKeys: [
    {
      name: 'deal_org',
      properties: ['region', 'orgCode', 'kind'],
      mappedEntity: 'Org',
      mappedNamespace: 'app',
      mappedProperties: ['region', 'code', 'kind']
    }
  ]
});

@Entity(NOTE)
class Note extends EntityBase {}

@Entity({
  ...NOTE,
  relations: [
    {
      name: 'owner',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Owner',
      mappedNamespace: 'app',
      mappedProperty: 'id',
      nullable: true
    }
  ]
})
class NoteWithOwner extends EntityBase {}

type Row = Record<string, unknown>;
type Up = (executor: MigrationExecutor, entities: EntityType[]) => Promise<unknown>;
const ALL = { combinator: 'and', rules: [] } as const;
const EU_A = { title: '甲', region: 'eu', code: 'a' };
const EU_B = { title: '乙', region: 'eu', code: 'b' };
const DUPLICATED = [EU_A, { title: '丙', region: 'eu', code: 'a' }, { title: '空的' }, { title: '也是空的' }];

const HAS_DUPLICATES = /建不了 app\/Owner 的表：复合外键 owner_org 引用了 app\/Org 的 region、code，.*有 1 组重复的值/s;
const NOT_DECLARED =
  /建不了 app\/Owner 的表：复合外键 owner_org 引用了 app\/Org 的 region、code，.*没有声明外键用得上的唯一索引/s;

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '复合外键引用后来才声明的唯一索引（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const opened: AiaoRx[] = [];

    const open = async (dbName: string, versions: EntityType[], up?: Up) => {
      const entities = cloneEntityClasses(versions);
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities,
        migrations: up ? [migration('0001', executor => up(executor, entities))] : [],
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const save = async (EntityType: EntityType, values: Row) => {
        const entity = Object.assign(new (EntityType as new () => EntityBase & Row)(), values);
        await entity.save();
        return entity;
      };
      return {
        query: async (sql: string) =>
          (await adapter.transaction(executor => executor.query(sql), false)).rows as unknown[][],
        saveOrg: (values: Row) => save(entities[0], values),
        saveOwner: (values: Row) => save(entities[1], values),
        orgs: () =>
          adapter.transaction(
            executor =>
              executor.getRepository(entities[0]).find({ where: ALL, orderBy: [{ field: 'createdAt', sort: 'asc' }] }),
            false
          ) as Promise<(EntityBase & Row)[]>
      };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    /** 还没有唯一索引的旧库 */
    const oldLibrary = async (rows: readonly Row[], entities: EntityType[] = [Org]): Promise<string> => {
      const dbName = `entity-referenced-${crypto.randomUUID()}`;
      const { saveOrg } = await open(dbName, entities);
      for (const row of rows) await saveOrg(row);
      await closeAll();
      return dbName;
    };
    /** 外键两头都写得进去，悬空的写不进去 */
    const expectWritable = async ({ saveOrg, saveOwner, orgs }: Awaited<ReturnType<typeof open>>): Promise<void> => {
      await saveOrg({ title: '新的', region: 'us', code: 'n' });
      const [org] = await orgs();
      org['title'] = '改过';
      await org.save();
      const [{ region, code, id }] = await orgs();
      await saveOwner({ title: '负责人', region, orgCode: code, orgId: id });
      const nobody = { region: 'us', orgCode: '没有', orgId: crypto.randomUUID() };
      await expect(saveOwner({ title: '悬空', ...nobody })).rejects.toThrow();
    };
    const fixDuplicates: Up = (executor, [OrgType]) =>
      executor.query(`UPDATE ${executor.tableRef(OrgType)} SET "code" = 'c' WHERE "title" = '丙'`);
    const createOwner: Up = (executor, entities) => executor.ensureSchema([entities[1]]);

    afterEach(closeAll);

    it.each<[string, EntityType, EntityType]>([
      ['组合索引', OrgKeyed, Owner],
      ['外键里列的先后与索引不同', OrgKeyed, OwnerReversed],
      ['字段自己的唯一', OrgWithUniqueCode, OwnerOfCode],
      ['引用的是主键', Org, OwnerOfId]
    ])('旧数据没有重复：%s，打开时补上索引，两头都写得进去', async (_what, OrgType, OwnerType) => {
      await expectWritable(await open(await oldLibrary([EU_A, EU_B, { title: '空的' }]), [OrgType, OwnerType]));
    });

    it('旧数据有重复：打开时报错点名外键与列，库停在升级之前；在迁移里改好就打得开', async () => {
      const dbName = await oldLibrary(DUPLICATED);
      await expect(open(dbName, [OrgKeyed, Owner])).rejects.toThrow(HAS_DUPLICATES);
      await closeAll();
      expect((await (await open(dbName, [Org])).orgs()).map(({ title }) => title)).toEqual(
        DUPLICATED.map(({ title }) => title)
      );
      await closeAll();
      await expectWritable(await open(dbName, [OrgKeyed, Owner], fixDuplicates));
    });

    it.each<[string, EntityType]>([
      ['没有声明唯一索引', Org],
      ['声明的是归一化的唯一索引', OrgNormalized]
    ])('%s：打开时报同一种错；迁移里自己建过就打得开', async (_what, OrgType) => {
      const dbName = await oldLibrary([EU_A]);
      await expect(open(dbName, [OrgType, Owner])).rejects.toThrow(NOT_DECLARED);
      await closeAll();
      const createIndex: Up = (executor, [Referenced]) =>
        executor.query(`CREATE UNIQUE INDEX "by_hand" ON ${executor.tableRef(Referenced)} ("code", "region")`);
      await expectWritable(await open(dbName, [OrgType, Owner], createIndex));
    });

    it('迁移途中建引用它的表：当场补上索引；旧数据有重复就点名迁移，先改好再建就行', async () => {
      const createThenWrite: Up = async (executor, entities) => {
        await createOwner(executor, entities);
        const first = Object.assign(new (entities[1] as new () => EntityBase & Row)(), { region: 'eu', orgCode: 'a' });
        await executor.getRepository(entities[1]).create(first);
        await executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "title" = '迁移改的' WHERE "code" = 'b'`);
      };
      await expectWritable(await open(await oldLibrary([EU_A, EU_B]), [OrgKeyed, Owner], createThenWrite));
      await closeAll();

      const dbName = await oldLibrary(DUPLICATED);
      const upgrading = open(dbName, [OrgKeyed, Owner], createThenWrite);
      await expect(upgrading).rejects.toThrow(HAS_DUPLICATES);
      await expect(upgrading).rejects.toThrow('迁移 0001 建不了');
      await closeAll();
      const fixThenCreate: Up = async (executor, entities) => {
        await fixDuplicates(executor, entities);
        await createThenWrite(executor, entities);
      };
      await expectWritable(await open(dbName, [OrgKeyed, Owner], fixThenCreate));
    });

    it('补关系列时顺带建了引用它的表：重复的值先改好就打得开，没改好照样报错', async () => {
      const addOwner: Up = (executor, [, , NoteType]) =>
        executor.addColumn(NoteType, { name: 'ownerId', type: PropertyType.uuid });
      const versions = [OrgKeyed, Owner, NoteWithOwner];
      const dbName = await oldLibrary(DUPLICATED, [Org, Note]);
      await expect(open(dbName, versions, addOwner)).rejects.toThrow(HAS_DUPLICATES);
      await closeAll();
      const addThenFix: Up = async (executor, entities) => {
        await addOwner(executor, entities);
        await fixDuplicates(executor, entities);
      };
      const fixThenAdd: Up = async (executor, entities) => {
        await fixDuplicates(executor, entities);
        await addOwner(executor, entities);
      };
      // SQLite 补关系列时就建好了 `Owner`，之后写 `Org` 要查外键；PGlite 等迁移跑完才建
      if (name === 'SQLite') {
        const upgrading = open(dbName, versions, addThenFix);
        await expect(upgrading).rejects.toThrow(/迁移 0001 里，平台建了 app\/Owner 的表.*先把重复的值改好/s);
        await closeAll();
      }
      await expectWritable(await open(dbName, versions, name === 'SQLite' ? fixThenAdd : addThenFix));
    });

    it('途中建的表被后来的迁移换成改了名的旧表：照样补索引，有重复照样报错', async () => {
      const OldOrg = versionOf({ ...ORG, tableName: 'organisation' });
      const createThenRename: Up = async (executor, [OrgType]) => {
        await executor.ensureSchema([OrgType]);
        await executor.query(`DROP TABLE ${executor.tableRef(OrgType)}`);
        const [oldTable, newName] =
          name === 'SQLite' ? ['"app$organisation"', '"app$org"'] : ['"app"."organisation"', '"org"'];
        await executor.query(`ALTER TABLE ${oldTable} RENAME TO ${newName}`);
      };
      const clean = await oldLibrary([EU_A, EU_B], [OldOrg]);
      await expectWritable(await open(clean, [OrgKeyed, Owner], createThenRename));
      const duplicated = await oldLibrary(DUPLICATED, [OldOrg]);
      await expect(open(duplicated, [OrgKeyed, Owner], createThenRename)).rejects.toThrow(HAS_DUPLICATES);
    });

    it.each<[string, EntityType, EntityType]>([
      ['没有声明唯一索引', Org, Org],
      ['引用的列还没补上', versionOf({ ...ORG, properties: [text('title'), text('region')] }), OrgKeyed]
    ])('途中建的引用方被后来的迁移换成改了名、没有外键的旧表，%s：照样打得开', async (_what, before, after) => {
      const OldOwner = versionOf({ ...owner(['region'], ['region']), tableName: 'proprietor', foreignKeys: [] });
      const createThenRename: Up = async (executor, [, OwnerType, NoteType]) => {
        await executor.addColumn(NoteType, { name: 'ownerId', type: PropertyType.uuid });
        await executor.query(`DROP TABLE IF EXISTS ${executor.tableRef(OwnerType)}`);
        const [oldTable, newName] =
          name === 'SQLite' ? ['"app$proprietor"', '"app$owner"'] : ['"app"."proprietor"', '"owner"'];
        await executor.query(`ALTER TABLE ${oldTable} RENAME TO ${newName}`);
        await executor.ensureSchema([OwnerType]);
      };
      const dbName = await oldLibrary([{ title: '甲', region: 'eu' }], [before, OldOwner, Note]);
      const { saveOrg, saveOwner } = await open(dbName, [after, Owner, NoteWithOwner], createThenRename);
      await saveOrg({ title: '新的', region: 'us', code: 'n' });
      await saveOwner({ title: '负责人', region: 'us', orgCode: 'n' });
    });

    const renameCode =
      (to: string): Up =>
      (executor, [OrgType]) =>
        executor.query(`ALTER TABLE ${executor.tableRef(OrgType)} RENAME COLUMN "code" TO "${to}"`);

    it('索引加上一列，原来的几列另起了名字，引用方由迁移顺带建：打得开，写得进去', async () => {
      const dbName = await oldLibrary([EU_A, EU_B], [OrgKey, Note]);
      const addOwner: Up = (executor, [, , NoteType]) =>
        executor.addColumn(NoteType, { name: 'ownerId', type: PropertyType.uuid });
      await expectWritable(await open(dbName, [OrgNewKey, Owner, NoteWithOwner], addOwner));
    });

    it('被引用的列改了名，索引加上一列，原来的几列另起了名字：SQLite 打得开；PGlite 换不掉，说明怎么办', async () => {
      const OrgRenamed = versionOf({
        ...ORG,
        properties: [text('title'), text('region'), { ...text('code'), columnName: 'mark' }, text('kind')],
        indexes: [{ name: 'key', properties: ['region', 'code', 'kind'], unique: true }, PAIR]
      });
      const opening = open(await oldLibrary([EU_A, EU_B], [OrgKey, Owner]), [OrgRenamed, Owner], renameCode('mark'));
      if (name === 'SQLite') await expectWritable(await opening);
      else await expect(opening).rejects.toThrow(/换不了 app\/Org 的索引 idx_.*key.*外键.*换一个名字/s);
    });

    it('被引用的列改了名，索引只换了列的先后：打得开，写得进去', async () => {
      const OrgReordered = versionOf({
        ...ORG,
        properties: [text('title'), text('region'), { ...text('code'), columnName: 'mark' }],
        indexes: [{ name: 'key', properties: ['code', 'region'], unique: true }]
      });
      const dbName = await oldLibrary([EU_A, EU_B], [OrgKey, Owner]);
      await expectWritable(await open(dbName, [OrgReordered, Owner], renameCode('mark')));
    });

    it('被引用的唯一列改名让开、再补一个同名的：外键跟着旧列走了，报错说直接在原来的列上改', async () => {
      const dbName = await oldLibrary([EU_A, EU_B], [OrgWithUniqueCode, OwnerOfCode]);
      const makeWay: Up = async (executor, entities) => {
        await renameCode('code_old')(executor, entities);
        await executor.addColumn(entities[0], { name: 'code', type: PropertyType.string });
        await executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "code" = "code_old"`);
      };
      await expect(open(dbName, [OrgWithUniqueCode, OwnerOfCode], makeWay)).rejects.toThrow(
        /换不了 app\/Org 的索引 idx_.*code.*外键引用着 code_old.*直接在原来的列上改值/s
      );
    });

    it('要删的列还被别的表的外键引用着：删不掉，说明是哪张表', async () => {
      const required = { name: 'code', type: PropertyType.string } as const;
      const before = versionOf({ ...ORG, properties: [text('title'), text('region'), required], indexes: [PAIR] });
      const dbName = await oldLibrary([EU_A], [before, Owner]);
      const versions = [
        versionOf({ ...ORG, properties: [text('title'), text('region')] }),
        versionOf({ ...owner(['region'], ['region']), foreignKeys: [] })
      ];
      const opening = open(dbName, versions);
      await expect(opening).rejects.toMatchObject({
        drifts: [{ extra: [{ column: 'code', blockedBy: expect.stringMatching(/owner/) }] }]
      });
      await expect(opening).rejects.toThrow(/foreign key of another table uses the column, declare the field again/);
    });

    it.runIf(name === 'SQLite')('手写的外键列引用着一张不存在的表：照旧打得开、读得到', async () => {
      const dbName = await oldLibrary([{ title: '旧的' }], [Note]);
      const { orgs } = await open(dbName, [NoteWithOwner, Owner, OrgKeyed], executor =>
        executor.query('ALTER TABLE "app$note" ADD COLUMN "ownerId" TEXT REFERENCES "app$person"("id")')
      );
      expect(await orgs()).toMatchObject([{ title: '旧的' }]);
    });

    it.each<[string, Up | undefined]>([
      ['平台补', undefined],
      ['迁移补', (executor, [OrgType]) => executor.addColumn(OrgType, { name: 'kind', type: PropertyType.string })]
    ])('正被外键用着的索引加上一列，那一列由%s：报错让新的换个名字，不会打开之后写不了', async (_what, up) => {
      const OrgWiderKey = versionOf({
        ...ORG,
        properties: ORG_WITH_KIND,
        indexes: [{ name: 'key', properties: ['region', 'code', 'kind'], unique: true }]
      });
      for (const versions of [
        [OrgWiderKey, Owner],
        [OrgWiderKey, Note]
      ]) {
        const dbName = await oldLibrary([EU_A, EU_B], [OrgKey, Owner]);
        await expect(open(dbName, versions, up)).rejects.toThrow(/换不了 app\/Org 的索引 idx_.*key.*外键.*换一个名字/s);
        await closeAll();
        await expectWritable(await open(dbName, [OrgKey, Owner]));
        await closeAll();
      }
    });

    it('同名的旧索引正被外键用着，其中一列已经不再声明：照样报错让新的换个名字', async () => {
      const OrgWithoutCode = versionOf({
        ...ORG,
        properties: [text('title'), text('region'), text('kind')],
        indexes: [{ name: 'key', properties: ['region', 'kind'], unique: true }]
      });
      const DealOfKind = versionOf({
        name: 'Deal',
        namespace: 'app',
        tableName: 'deal',
        properties: [text('region'), text('kind')],
        foreignKeys: [
          {
            name: 'deal_org',
            properties: ['region', 'kind'],
            mappedEntity: 'Org',
            mappedNamespace: 'app',
            mappedProperties: ['region', 'kind']
          }
        ]
      });
      const dbName = await oldLibrary([EU_A, EU_B], [OrgOldKey, Owner]);
      await expect(open(dbName, [OrgWithoutCode, DealOfKind])).rejects.toThrow(
        /建不了 app\/Deal 的表：.*idx_.*key.*换一个名字/s
      );
    });

    it('途中补建的索引名字很长：后面的迁移撞上它，照样说明是哪来的', async () => {
      const longName = 'region_code_of_every_registered_organization_in_the_directory';
      const OrgLongKey = versionOf({ ...ORG, indexes: [{ ...PAIR, name: longName }] });
      const createThenRepeat: Up = async (executor, entities) => {
        await createOwner(executor, entities);
        await executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "code" = 'x'`);
      };
      await expect(open(await oldLibrary([EU_A, EU_B]), [OrgLongKey, Owner], createThenRepeat)).rejects.toThrow(
        /迁移 0001 里，平台.*补建了唯一索引/s
      );
    });

    it('要建的索引与旧索引同名、列不同：另一条外键正靠旧的那个，就把它的也建上', async () => {
      const dbName = await oldLibrary([EU_A, EU_B], [OrgOldKey]);
      await expectWritable(await open(dbName, [OrgNewKey, Owner, Deal]));
    });

    it.each<[string, EntityType[]]>([
      ['还在用', [OrgNewKey, Owner, Deal]],
      ['已经停用', [OrgNewKey, Deal]]
    ])('要建的索引与旧索引同名、列不同，旧的被%s的表的外键用着：报错让新的换个名字', async (_what, versions) => {
      const dbName = await oldLibrary([EU_A, EU_B], [OrgOldKey, Owner]);
      await expect(open(dbName, versions)).rejects.toThrow(
        /建不了 app\/Deal 的表：复合外键 deal_org 引用了 app\/Org 的 region、code、kind，.*idx_.*key.*换一个名字/s
      );
      await closeAll();
      await expectWritable(await open(dbName, [OrgOldKey, Owner]));
    });

    it('声明的是高级索引：报错写明要在迁移里自己建，以及约束名', async () => {
      const OrgAdvanced = versionOf({ ...ORG, indexes: [{ ...PAIR, method: 'btree' }] });
      const upgrading = open(await oldLibrary([EU_A]), [OrgAdvanced, Owner]);
      await expect(upgrading).rejects.toThrow(/建不了 app\/Owner 的表：.*高级索引.*sx_org_pair_\w+/s);
    });

    it('被引用的列是迁移刚补的，回填出了重复：报同一种错', async () => {
      const addThenFill: Up = async (executor, [OrgType]) => {
        for (const column of ['region', 'code'])
          await executor.addColumn(OrgType, { name: column, type: PropertyType.string });
        await executor.query(`UPDATE ${executor.tableRef(OrgType)} SET "region" = 'eu', "code" = 'a'`);
      };
      const dbName = await oldLibrary(
        [{ title: '甲' }, { title: '乙' }],
        [versionOf({ ...ORG, properties: [text('title')] })]
      );
      await expect(open(dbName, [OrgKeyed, Owner], addThenFill)).rejects.toThrow(HAS_DUPLICATES);
    });

    it.each<[string, (table: string) => string, RegExp]>([
      ['写出重复的值', table => `UPDATE ${table} SET "code" = 'x'`, /中途暂时重复也不行/],
      [
        '再建同名的索引',
        table =>
          `CREATE UNIQUE INDEX "idx_${name === 'SQLite' ? 'app$' : ''}org_region_code" ON ${table} ("region", "code")`,
        /要加上 IF NOT EXISTS/
      ]
    ])('途中补建了索引，后面的迁移又%s：报错说明索引是哪条迁移里建的', async (_what, sql, advice) => {
      const createThenRun: Up = async (executor, entities) => {
        await createOwner(executor, entities);
        await executor.query(sql(executor.tableRef(entities[0])));
      };
      const upgrading = open(await oldLibrary([EU_A, EU_B]), [OrgKeyed, Owner], createThenRun);
      await expect(upgrading).rejects.toThrow(/迁移 0001 里，平台.*app\/Org 的 region、code.*唯一索引 idx_/s);
      await expect(upgrading).rejects.toThrow(advice);
    });

    it('引用它的表以前就有、没有这条外键：旧数据有重复也打得开', async () => {
      @Entity({ ...owner(['region', 'orgCode'], ['region', 'code']), foreignKeys: [] })
      class OwnerWithoutKey extends EntityBase {}
      const dbName = await oldLibrary(DUPLICATED, [Org, OwnerWithoutKey]);
      expect(await (await open(dbName, [Org, Owner])).orgs()).toHaveLength(DUPLICATED.length);
    });

    // PGlite 上没有这样的库：没有唯一索引，带外键的表当时就建不了
    describe.runIf(name === 'SQLite')('以前的版本不查索引就建了带外键的表', () => {
      const OWNER_SQL = `SELECT "sql" FROM sqlite_master WHERE type = 'table' AND name = 'app$owner'`;
      /** 0.0.31 升级出来的样子：`Owner` 带着外键，`Org` 上没有唯一索引 */
      const brokenLibrary = async (rows: readonly Row[]): Promise<string> => {
        const healthy = await open(await oldLibrary([]), [OrgKeyed, Owner]);
        const [[sql]] = await healthy.query(OWNER_SQL);
        await closeAll();
        const dbName = await oldLibrary(rows);
        const { query, saveOrg } = await open(dbName, [Org]);
        await query(String(sql));
        await expect(saveOrg({ title: '写不了' })).rejects.toThrow('foreign key mismatch');
        await closeAll();
        return dbName;
      };

      it('旧数据没有重复：打开时补上索引，两头又写得进去', async () => {
        await expectWritable(await open(await brokenLibrary([EU_A, EU_B]), [OrgKeyed, Owner]));
      });

      it.each<[string, EntityType, readonly Row[]]>([
        ['旧数据有重复', OrgKeyed, DUPLICATED],
        ['没有声明唯一索引', Org, [EU_A]]
      ])('%s：补不了，照样打得开、读得到', async (_what, OrgType, rows) => {
        const { orgs } = await open(await brokenLibrary(rows), [OrgType, Owner]);
        expect(await orgs()).toHaveLength(rows.length);
      });

      it('索引的名字是另一张表的唯一索引，让不开：补不了，照样打得开、读得到，不动那个索引', async () => {
        const dbName = await brokenLibrary([EU_A, EU_B]);
        const { query } = await open(dbName, [Org]);
        await query('CREATE TABLE "app$other" ("label" TEXT)');
        await query('CREATE UNIQUE INDEX "idx_app$org_region_code" ON "app$other" ("label")');
        await closeAll();

        const library = await open(dbName, [OrgKeyed, Owner]);

        expect(await library.orgs()).toHaveLength(2);
        expect(
          await library.query(`SELECT tbl_name FROM sqlite_master WHERE name = 'idx_app$org_region_code'`)
        ).toEqual([['app$other']]);
      });

      it('让名字要连带换掉的索引，正被另一条外键靠着：补不了，照样打得开、读得到', async () => {
        const dbName = await brokenLibrary([EU_A, EU_B]);
        const { query } = await open(dbName, [Org]);
        await query('CREATE UNIQUE INDEX "idx_app$org_region_code" ON "app$org" ("title")');
        await query('CREATE UNIQUE INDEX "idx_app$org_by_title" ON "app$org" ("code")');
        await query('CREATE TABLE "app$label" ("code" TEXT REFERENCES "app$org" ("code"))');
        await query(`INSERT INTO "app$label" VALUES ('a')`);
        await closeAll();
        const indexes: EntityIndexMetadataOptions[] = [
          { ...PAIR, name: 'region_code' },
          { name: 'by_title', properties: ['title'], unique: true }
        ];

        const library = await open(dbName, [versionOf({ ...ORG, indexes }), Owner]);

        expect(await library.orgs()).toHaveLength(2);
      });

      it('旧数据有重复：迁移里先删掉那张写不进去的空表，再改好重复的值，就好了；好的库里有数据，不删', async () => {
        const dropEmptyThenFix: Up = async (executor, entities) => {
          const ownerTable = executor.tableRef(entities[1]);
          const { rows } = await executor.query(`SELECT 1 FROM ${ownerTable} LIMIT 1`);
          if (rows.length === 0) await executor.query(`DROP TABLE ${ownerTable}`);
          await fixDuplicates(executor, entities);
        };
        await expectWritable(await open(await brokenLibrary(DUPLICATED), [OrgKeyed, Owner], dropEmptyThenFix));
        await closeAll();

        const healthy = await oldLibrary([EU_A], [OrgKeyed, Owner]);
        await (await open(healthy, [OrgKeyed, Owner])).saveOwner({ title: '原有的', region: 'eu', orgCode: 'a' });
        await closeAll();
        const { query } = await open(healthy, [OrgKeyed, Owner], dropEmptyThenFix);
        expect(await query('SELECT "title" FROM "app$owner"')).toEqual([['原有的']]);
      });

      it('旧数据有重复：迁移里不删表就改，改不动，报错写明怎么办', async () => {
        const upgrading = open(await brokenLibrary(DUPLICATED), [OrgKeyed, Owner], fixDuplicates);
        await expect(upgrading).rejects.toThrow('foreign key mismatch');
        await expect(upgrading).rejects.toThrow(/app\$owner 的复合外键引用的列上现在没有唯一索引.*DROP TABLE/s);
      });

      const indexName = `"idx_app$org_region_code"`;
      const running =
        (statements: (table: string) => string[]): Up =>
        async (executor, [OrgType]) => {
          for (const statement of statements(executor.tableRef(OrgType))) await executor.query(statement);
        };
      /** 文档里删列的写法：先摘掉触发器 */
      const replaceCode = (table: string): string[] => [
        ...['insert', 'update', 'delete'].map(action => `DROP TRIGGER IF EXISTS "app$org_${action}"`),
        `ALTER TABLE ${table} ADD COLUMN "code2" TEXT`,
        `UPDATE ${table} SET "code2" = "code"`,
        `ALTER TABLE ${table} DROP COLUMN "code"`,
        `ALTER TABLE ${table} RENAME COLUMN "code2" TO "code"`
      ];
      const createIndex = (table: string): string => `CREATE UNIQUE INDEX ${indexName} ON ${table} ("region", "code")`;

      it.each<[string, (table: string) => string[]]>([
        ['自己建这个索引', table => [createIndex(table)]],
        ['换掉被引用的列', replaceCode],
        ['先建索引，再改那几列', table => [createIndex(table), `UPDATE ${table} SET "code" = upper("code")`]],
        [
          '删掉空表，值中途重复',
          table => [
            'DROP TABLE "app$owner"',
            `UPDATE ${table} SET "code" = 'x'`,
            `UPDATE ${table} SET "code" = "title"`
          ]
        ]
      ])('旧数据没有重复：迁移里%s，照样打得开，打开后写得进去', async (_what, statements) => {
        await expectWritable(await open(await brokenLibrary([EU_A, EU_B]), [OrgKeyed, Owner], running(statements)));
      });

      it('旧数据没有重复：迁移里直接改那几列，报错写明先建索引', async () => {
        const upgrading = open(
          await brokenLibrary([EU_A, EU_B]),
          [OrgKeyed, Owner],
          running(table => [`UPDATE ${table} SET "code" = upper("code")`])
        );
        await expect(upgrading).rejects.toThrow(/app\$owner 的复合外键引用的列上.*CREATE UNIQUE INDEX IF NOT EXISTS/s);
      });

      it('好的库里，迁移先删了索引再改那几列：报错写明不要删', async () => {
        const healthy = await oldLibrary([EU_A], [OrgKeyed, Owner]);
        await (await open(healthy, [OrgKeyed, Owner])).saveOwner({ title: '原有的', region: 'eu', orgCode: 'a' });
        await closeAll();
        const dropFirst = running(table => [`DROP INDEX ${indexName}`, `UPDATE ${table} SET "code" = "code"  || '1'`]);
        await expect(open(healthy, [OrgKeyed, Owner], dropFirst)).rejects.toThrow(
          /app\$owner 的复合外键引用的列上.*这条迁移刚删掉.*不要删/s
        );
      });

      it('旧数据有重复：迁移给写不了的表补关系列，照样打得开', async () => {
        const withNote: EntityMetadataOptions = {
          ...owner(['region', 'orgCode'], ['region', 'code']),
          relations: [
            {
              name: 'note',
              kind: RelationKind.MANY_TO_ONE,
              mappedEntity: 'Note',
              mappedNamespace: 'app',
              mappedProperty: 'id',
              nullable: true
            }
          ]
        };
        const OwnerWithNote = versionOf(withNote);
        const addNote: Up = (executor, [, OwnerType]) =>
          executor.addColumn(OwnerType, { name: 'noteId', type: PropertyType.uuid });
        const { orgs } = await open(await brokenLibrary(DUPLICATED), [OrgKeyed, OwnerWithNote, Note], addNote);
        expect(await orgs()).toHaveLength(DUPLICATED.length);
        await closeAll();

        const plain = versionOf({ ...withNote, foreignKeys: [] });
        const OrgWithoutCode = versionOf({ ...ORG, properties: [text('title'), text('region')] });
        const addNoteTo =
          (position: number): Up =>
          (executor, entities) =>
            executor.addColumn(entities[position], { name: 'noteId', type: PropertyType.uuid });
        await open(await brokenLibrary(DUPLICATED), [OrgWithoutCode, plain, Note], addNoteTo(1));
        await open(await brokenLibrary(DUPLICATED), [plain, Note], addNoteTo(0));
      });

      it.each<[string, EntityType[]]>([
        ['停用了引用它的实体', [OrgKeyed]],
        ['去掉了外键的声明', [OrgKeyed, versionOf({ ...owner(['region'], ['region']), foreignKeys: [] })]]
      ])('%s：外键还在表里，照样补上索引', async (_what, versions) => {
        const { saveOrg } = await open(await brokenLibrary([EU_A, EU_B]), versions);
        await saveOrg({ title: '新的', region: 'us', code: 'n' });
      });
    });

    describe.runIf(name === 'SQLite')('SQLite 上的索引与外键', () => {
      it('手写的唯一索引不分大小写：外键用不了，照声明另建一个', async () => {
        const createIndex: Up = (executor, [OrgType]) =>
          executor.query(
            `CREATE UNIQUE INDEX "by_hand" ON ${executor.tableRef(OrgType)} ("region" COLLATE NOCASE, "code" COLLATE NOCASE)`
          );
        await expectWritable(await open(await oldLibrary([EU_A, EU_B]), [OrgKeyed, Owner], createIndex));
      });

      it('旧表后来才声明、表里没有的外键：不替它建索引', async () => {
        const [region, orgCode] = [text('region'), text('orgCode')];
        const team: EntityMetadataOptions = {
          name: 'Team',
          namespace: 'app',
          tableName: 'team',
          properties: [region, text('code')]
        };
        const toOrg = owner(['region', 'orgCode'], ['region', 'code']);
        const [orgKey] = toOrg.foreignKeys!;
        const OwnerOfBoth = versionOf({
          ...toOrg,
          properties: [text('title'), region, orgCode, { ...text('orgId'), type: PropertyType.uuid }],
          foreignKeys: [orgKey, { ...orgKey, name: 'owner_team', mappedEntity: 'Team' }]
        });
        const dbName = await oldLibrary([EU_A], [OrgKeyed, Owner, versionOf(team)]);
        const { query } = await open(dbName, [OrgKeyed, OwnerOfBoth, versionOf({ ...team, indexes: [PAIR] })]);
        const indexes = `SELECT "name" FROM sqlite_master WHERE type = 'index' AND name = 'idx_app$team_pair'`;
        expect(await query(indexes)).toEqual([]);
      });
    });
  }
);

afterAll(stopReopenableLocals);
