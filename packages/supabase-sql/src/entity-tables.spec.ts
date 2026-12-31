import {
  AiaoRx,
  createEntitySyncResolver,
  Entity,
  EntityBase,
  getEntityMetadata,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType,
  WorktreeTableSet,
  type EntityMetadata,
  type EntityMetadataOptions,
  type EntityPropertyMetadata,
  type EntityType,
  type SyncOptions
} from '@aiao/rx';
import { aiaoRxColumnTypeToPGliteType, create_tables_sql, type AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginTree, TreeAdjacencyListEntityBase, TreeEntity } from '@aiao/rx-plugin-tree';
import { entityTablesSql, type EntityTableMetadata, type EntityTableProperty } from './entity-tables.js';
import { SqlTemplateError } from './template.js';

/** 生成的 SQL 里内嵌的一列要守的规矩。 */
interface GeneratedRules {
  required?: true;
  default?: unknown;
  now?: true;
  parent?: [schema: string, table: string, key: string];
  onDelete?: string;
}

/** 生成的 SQL 里内嵌的一张表。 */
interface GeneratedTable {
  schema: string;
  table: string;
  entity: string;
  columns: [name: string, type: string, rules?: GeneratedRules][];
}

const local = { adapter: 'sqlite' };
const remote = { adapter: 'supabase' };
const full: SyncOptions = { type: SyncType.Full, local, remote };

/** 从生成的 SQL 里取回内嵌的表定义。 */
function tablesOf(sql: string): GeneratedTable[] {
  const [, json] = sql.split('$tables$');
  return JSON.parse(json) as GeneratedTable[];
}

/** 每张表的列，键是 `schema.table`。 */
function columnsOf(sql: string): Record<string, Record<string, string>> {
  const typed = ({ columns }: GeneratedTable) => Object.fromEntries(columns.map(([name, type]) => [name, type]));
  return Object.fromEntries(tablesOf(sql).map(t => [`${t.schema}.${t.table}`, typed(t)]));
}

/** 每一列的规矩，键是「表名.列名」；没有规矩的列是空对象。 */
function rulesOf(sql: string): Record<string, GeneratedRules> {
  return Object.fromEntries(
    tablesOf(sql).flatMap(({ table, columns }) => columns.map(([name, , rules]) => [`${table}.${name}`, rules ?? {}]))
  );
}

/** 用装饰器声明一个继承 EntityBase 的实体。 */
function declare(options: EntityMetadataOptions): EntityType {
  class Declared extends EntityBase {}
  Entity(options)(Declared);
  return Declared;
}

/** 一个只有 id 与一个属性的实体，直接手写元数据：类型对应与报错的用例用它，不受装饰器校验限制。 */
function probe(property: EntityTableProperty): EntityTableMetadata {
  return {
    name: 'Probe',
    namespace: 'public',
    tableName: 'probe',
    propertyMap: new Map<string, EntityTableProperty>([
      ['id', { name: 'id', type: 'uuid', primary: true }],
      [property.name, property]
    ]),
    relationMap: new Map(),
    foreignKeyRelationMap: new Map()
  };
}

@Entity({
  name: 'Author',
  namespace: 'library',
  tableName: 'author',
  properties: [
    { name: 'id', type: PropertyType.string, primary: true },
    { name: 'displayName', columnName: 'display_name', type: PropertyType.string },
    { name: 'secret', type: PropertyType.json, encrypted: true, nullable: true }
  ],
  computedProperties: [{ name: 'initials', type: PropertyType.string }],
  relations: [{ name: 'books', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Book', mappedProperty: 'author' }]
})
class Author extends EntityBase {}

@Entity({
  name: 'Book',
  namespace: 'library',
  tableName: 'book',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'author', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Author', mappedProperty: 'books' },
    { name: 'tags', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Tag', mappedProperty: 'books' },
    {
      name: 'notes',
      kind: RelationKind.MANY_TO_MANY,
      mappedNamespace: 'public',
      mappedEntity: 'Note',
      mappedProperty: 'books'
    }
  ]
})
class Book extends EntityBase {}

@Entity({
  name: 'Tag',
  namespace: 'library',
  tableName: 'tag',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [
    { name: 'books', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Book', mappedProperty: 'tags' },
    { name: 'similar', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Tag', mappedProperty: 'similarTo' },
    { name: 'similarTo', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Tag', mappedProperty: 'similar' }
  ]
})
class Tag extends EntityBase {}

@Entity({
  name: 'Note',
  tableName: 'note',
  properties: [{ name: 'body', type: PropertyType.string }],
  relations: [
    {
      name: 'books',
      kind: RelationKind.MANY_TO_MANY,
      mappedNamespace: 'library',
      mappedEntity: 'Book',
      mappedProperty: 'notes'
    }
  ]
})
class Note extends EntityBase {}

@TreeEntity({
  name: 'Page',
  tableName: 'page',
  properties: [{ name: 'sortOrder', columnName: 'sort_order', type: PropertyType.string, nullable: true }],
  features: { tree: { type: 'adjacency-list', hasChildren: true } }
})
class Page extends TreeAdjacencyListEntityBase {}

const library = [Author, Book, Tag, Note, Page] as EntityType[];

/** 只建实例、不连接：平台自己生成的实体在 `init()` 之后就能查。 */
function initialized(): AiaoRx {
  const rx = new AiaoRx({ dbName: 'entity-tables', entities: [...library], multiInstance: false, sync: full });
  rx.use(aiaoRxPluginTree);
  rx.init();
  return rx;
}

const baseColumns = {
  id: 'uuid',
  createdAt: 'timestamptz',
  updatedAt: 'timestamptz',
  createdBy: 'varchar',
  updatedBy: 'varchar'
};

describe('entityTablesSql：列的类型', () => {
  const cases = Object.values(PropertyType).flatMap(type => [
    { type, encrypted: false },
    { type, encrypted: true }
  ]);

  it.each(cases)('$type（加密：$encrypted）与 PGlite 适配器给同一个属性建的列类型一致', ({ type, encrypted }) => {
    const property = { name: 'value', type, encrypted };
    const { value } = columnsOf(entityTablesSql({ entities: [probe(property)], sync: full }))['public.probe'];
    expect(value).toBe(aiaoRxColumnTypeToPGliteType(property as unknown as EntityPropertyMetadata));
  });

  it('不认识的属性类型报错，说出是哪个实体的哪个属性', () => {
    const run = () => entityTablesSql({ entities: [probe({ name: 'value', type: 'point' })], sync: full });
    expect(run).toThrow(SqlTemplateError);
    expect(run).toThrow(/Probe\.value.*point/);
  });
});

describe('entityTablesSql：表和列', () => {
  const columns = columnsOf(entityTablesSql({ entities: library.map(getEntityMetadata), sync: full }));

  it('列名就是属性名：columnName 只管设备上的库；系统列都在，计算列不在，一对多不产生列', () => {
    expect(columns['library.author']).toEqual({
      ...baseColumns,
      id: 'varchar',
      displayName: 'varchar',
      secret: 'text'
    });
  });

  it('关系的外键列叫「关系名 + Id」，类型跟着对方的主键', () => {
    expect(columns['library.book']).toEqual({ ...baseColumns, title: 'varchar', authorId: 'varchar' });
  });

  it('外键列写明指着哪张表的哪一列，中间表的两端也写：对方没有的行，脚本不填', () => {
    const parents = tablesOf(entityTablesSql({ entities: library.map(getEntityMetadata), sync: full })).flatMap(t =>
      t.columns
        .filter(([, , rules]) => rules?.parent)
        .map(([name, , rules]) => `${t.table}.${name} → ${rules?.parent?.join('.')}`)
    );
    expect(parents.sort()).toEqual([
      'Book_Note.booksId → library.book.id',
      'Book_Note.notesId → public.note.id',
      'Book_Tag.booksId → library.book.id',
      'Book_Tag.tagsId → library.tag.id',
      'Tag_Tag.similarId → library.tag.id',
      'Tag_Tag.similarToId → library.tag.id',
      'book.authorId → library.author.id',
      'page.parentId → public.page.id'
    ]);
  });

  it('树实体带上指向上级的外键列，hasChildren 是计算出来的，不在表里', () => {
    expect(columns['public.page']).toEqual({ ...baseColumns, sortOrder: 'varchar', parentId: 'uuid' });
  });

  it('多对多的中间表与 AiaoRx 实例自己生成的实体一致：表名、实体名、每一列', () => {
    const rx = initialized();
    const generated = rx.schemaManager.generatedEntities.map(getEntityMetadata);
    expect(generated.map(entity => `${entity.namespace}.${entity.tableName}`).sort()).toEqual([
      'library.Book_Tag',
      'library.Tag_Tag',
      'library_public.Book_Note'
    ]);
    const primaryType = (entity: EntityMetadata) =>
      aiaoRxColumnTypeToPGliteType([...entity.propertyMap.values()].find(property => 'primary' in property)!);
    for (const junction of generated) {
      const properties = [...junction.propertyMap.values()].map(p => [p.name, aiaoRxColumnTypeToPGliteType(p)]);
      const foreignKeys = [...junction.foreignKeyRelationMap].map(([name, relation]) => [
        name,
        primaryType(rx.schemaManager.getEntityMetadata(relation.mappedEntity, relation.mappedNamespace!)!)
      ]);
      expect(columns[`${junction.namespace}.${junction.tableName}`], junction.name).toEqual(
        Object.fromEntries([...properties, ...foreignKeys])
      );
    }
  });

  it('传实例 init() 之后的全部实体，结果一样：平台自己的表不算，生成的中间表不重复', () => {
    const rx = initialized();
    const all = entityTablesSql({ entities: rx.config.entities.map(getEntityMetadata), sync: full });
    expect(columnsOf(all)).toEqual(columns);
  });

  it('日志里的实体名是实体的 name，不是表名；schema 是实体的 namespace', () => {
    const entity = { ...probe({ name: 'value', type: 'string' }), name: 'Memo', namespace: 'desk', tableName: 'memos' };
    const [table] = tablesOf(entityTablesSql({ entities: [entity], sync: full }));
    expect([table.schema, table.table, table.entity]).toEqual(['desk', 'memos', 'Memo']);
  });
});

describe('entityTablesSql：必填、默认值、对方删掉时怎么办', () => {
  const nullable = true;
  const album = declare({
    name: 'Album',
    tableName: 'albums',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'subtitle', type: PropertyType.string, nullable },
      { name: 'isDone', type: PropertyType.boolean, default: false },
      { name: 'level', type: PropertyType.integer, default: 3, nullable },
      { name: 'huge', type: PropertyType.bigint, default: 9_007_199_254_740_993n },
      { name: 'motto', type: PropertyType.string, default: `it's "ok"` },
      { name: 'blank', type: PropertyType.string, default: '' },
      { name: 'meta', type: PropertyType.json, default: { k: [1, '二'] } },
      { name: 'tags', type: PropertyType.stringArray, default: ['a', 'b'] },
      { name: 'startedAt', type: PropertyType.date, default: 'CURRENT_TIMESTAMP' },
      { name: 'token', type: PropertyType.string, default: () => 'random' },
      { name: 'secret', type: PropertyType.string, encrypted: true, default: 'hidden' },
      { name: 'bytes', type: PropertyType.binary, default: new Uint8Array([1]) }
    ],
    relations: [
      { name: 'photos', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Photo', mappedProperty: 'album' },
      { name: 'cover', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'Photo', mappedProperty: 'coverOf', nullable },
      { name: 'fans', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Fan', mappedProperty: 'albums' }
    ]
  } as EntityMetadataOptions);
  const photo = declare({
    name: 'Photo',
    tableName: 'photos',
    relations: [
      { name: 'album', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Album', mappedProperty: 'photos' },
      { name: 'copyOf', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Photo', mappedProperty: 'copies', nullable },
      {
        name: 'source',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'Photo',
        mappedProperty: 'derived',
        nullable,
        onDelete: OnDeleteAction.RESTRICT
      }
    ]
  } as unknown as EntityMetadataOptions);

  const fan = declare({
    name: 'Fan',
    tableName: 'fans',
    relations: [{ name: 'albums', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Album', mappedProperty: 'fans' }]
  });
  const entities = [album, photo, fan];

  /** 设备建表的语句里，每一列的 `NOT NULL`、`DEFAULT` 与外键的 `ON DELETE`，键是「表名.列名」。 */
  async function deviceRules(rx: AiaoRx, declared: EntityType[]) {
    const adapter = { rx, encryptionContext: { resolveEntityMetadata: () => undefined } };
    const sql = await create_tables_sql(adapter as unknown as AiaoRxAdapterPGlite, WorktreeTableSet.MAIN, declared);
    const found: Record<string, { required: boolean; defaults: boolean; onDelete?: string }> = {};
    let table = '';
    for (const line of sql.split('\n')) {
      table = /^(?:CREATE|ALTER) TABLE (?:"[^"]+"\.)?"([^"]+)"/.exec(line)?.[1] ?? table;
      const reference = /FOREIGN KEY \("([^"]+)"\) .* ON DELETE (CASCADE|SET NULL|RESTRICT|NO ACTION|SET DEFAULT)/.exec(
        line
      );
      if (reference) found[`${table}.${reference[1]}`].onDelete = reference[2];
      const column = /^(?:ALTER TABLE .* ADD COLUMN )?"([^"]+)" (?!.*PRIMARY KEY)/.exec(line);
      if (column) {
        found[`${table}.${column[1]}`] = { required: line.includes(' NOT NULL'), defaults: line.includes(' DEFAULT ') };
      }
    }
    return found;
  }

  it('与设备建表时写进列定义的一致，中间表也是', async () => {
    const rx = new AiaoRx({ dbName: 'entity-rules', entities, multiInstance: false, sync: full });
    rx.init();
    const device = await deviceRules(rx, [...entities, ...rx.schemaManager.generatedEntities]);
    const written = rulesOf(entityTablesSql({ entities: entities.map(getEntityMetadata), sync: full }));
    const compared = Object.entries(written).filter(([name]) => !name.endsWith('.id'));
    expect(compared.map(([name]) => name)).toEqual(expect.arrayContaining(['Album_Fan.albumsId', 'Album_Fan.fansId']));
    for (const [name, { required, default: value, now, onDelete }] of compared) {
      // 创建、更新时间的默认值是个函数，设备不写进列定义；服务端写得出来
      const clock = /\.(createdAt|updatedAt)$/.test(name);
      expect(
        { required: required === true, defaults: !clock && (value !== undefined || now === true), onDelete },
        name
      ).toEqual({ onDelete: undefined, ...device[name] });
    }
  });

  it('默认值照声明的写；取当前时刻的写成 now；函数、加密的、二进制的写不出来', () => {
    const rules = rulesOf(entityTablesSql({ entities: entities.map(getEntityMetadata), sync: full }));
    const required = true;
    expect(rules).toMatchObject({
      'albums.title': { required },
      'albums.subtitle': {},
      'albums.isDone': { required, default: false },
      'albums.level': { default: 3 },
      'albums.huge': { required, default: '9007199254740993' },
      'albums.motto': { required, default: `it's "ok"` },
      'albums.blank': { required, default: '' },
      'albums.meta': { required, default: { k: [1, '二'] } },
      'albums.tags': { required, default: ['a', 'b'] },
      'albums.startedAt': { required, now: true },
      'albums.createdAt': { required, now: true },
      'albums.updatedAt': { required, now: true },
      'albums.coverId': { parent: ['public', 'photos', 'id'], onDelete: 'CASCADE' },
      'photos.albumId': { required, parent: ['public', 'albums', 'id'], onDelete: 'RESTRICT' },
      'photos.copyOfId': { parent: ['public', 'photos', 'id'], onDelete: 'SET NULL' },
      'photos.sourceId': { parent: ['public', 'photos', 'id'], onDelete: 'RESTRICT' }
    });
    for (const name of ['token', 'secret', 'bytes']) expect(rules[`albums.${name}`], name).toEqual({ required });
    expect(rules['albums.subtitle']).toEqual({});
    expect(rules['albums.id']).toEqual({});
  });

  it('不认识的 onDelete 报错：它会原样进建外键的语句', () => {
    const relation = {
      name: 'owner',
      kind: 'm:1',
      mappedNamespace: 'public',
      mappedEntity: 'Probe',
      mappedProperty: 'x'
    };
    const entity = {
      ...probe({ name: 'value', type: 'string' }),
      foreignKeyRelationMap: new Map([['ownerId', { ...relation, onDelete: 'CASCADE; DROP TABLE x' }]])
    };
    const run = () => entityTablesSql({ entities: [entity], sync: full });
    expect(run).toThrow(SqlTemplateError);
    expect(run).toThrow(/ownerId.*unknown onDelete/);
  });
});

describe('entityTablesSql：哪些实体要写', () => {
  const syncs: Record<string, SyncOptions | undefined> = {
    没写: undefined,
    full: full,
    filter: { type: SyncType.Filter, local, remote: { ...remote, filter: () => ({ combinator: 'and', rules: [] }) } },
    QueryCache: { type: SyncType.QueryCache, local, remote },
    'none，两端都配': { type: SyncType.None, local, remote } as SyncOptions,
    'none，只有本机': { type: SyncType.None, local },
    'none，只有远端': { type: SyncType.None, remote } as SyncOptions,
    'none，两端都没有': { type: SyncType.None } as SyncOptions
  };
  const databases = Object.entries(syncs).filter(([, sync]) => sync) as [string, SyncOptions][];
  const cases = databases.flatMap(([database, databaseSync]) =>
    Object.entries(syncs).map(([entity, sync]) => ({ database, databaseSync, entity, sync }))
  );
  /** 总要有一个同步的实体：一个都没有时报错。 */
  const always = { ...probe({ name: 'value', type: 'string' }), name: 'Always', tableName: 'always', sync: full };

  it.each(cases)('库级 $database、实体 $entity：只写走变更日志的，与平台判的一致', ({ databaseSync, sync }) => {
    const entity = getEntityMetadata(declare({ name: 'Item', tableName: 'item', sync }));
    const type = createEntitySyncResolver(databaseSync).resolveType(entity);
    const written = 'public.item' in columnsOf(entityTablesSql({ entities: [always, entity], sync: databaseSync }));
    expect(written).toBe(type === 'full' || type === 'filter');
  });

  it('实例单独改过同步方式的，以改过的为准', () => {
    const item = getEntityMetadata(declare({ name: 'Item', tableName: 'item' }));
    const shared = getEntityMetadata(
      declare({ name: 'Shared', tableName: 'shared', sync: { type: SyncType.None, local } })
    );
    const syncOverrides = [
      { entity: item, sync: { type: SyncType.None, local } },
      { entity: shared, sync: full }
    ];
    expect(Object.keys(columnsOf(entityTablesSql({ entities: [item, shared], sync: full, syncOverrides })))).toEqual([
      'public.shared'
    ]);
  });

  it('一端只存本机，中间表也只在本机：不写', () => {
    const draft = declare({
      name: 'Draft',
      tableName: 'draft',
      sync: { type: SyncType.None, local },
      relations: [{ name: 'labels', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Label', mappedProperty: 'drafts' }]
    });
    const label = declare({
      name: 'Label',
      tableName: 'label',
      relations: [{ name: 'drafts', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Draft', mappedProperty: 'labels' }]
    });
    const entities = [draft, label];
    expect(Object.keys(columnsOf(entityTablesSql({ entities: entities.map(getEntityMetadata), sync: full })))).toEqual([
      'public.label'
    ]);
  });

  it('外键指向只存本机的实体时，列照样写，类型仍跟着对方的主键；服务器上没有对方的行，不写指着谁', () => {
    const owner = declare({
      name: 'Owner',
      tableName: 'owner',
      sync: { type: SyncType.None, local },
      properties: [{ name: 'id', type: PropertyType.integer, primary: true }]
    });
    const pet = declare({
      name: 'Pet',
      tableName: 'pet',
      relations: [{ name: 'owner', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Owner', mappedProperty: 'pets' }]
    });
    const sql = entityTablesSql({ entities: [owner, pet].map(getEntityMetadata), sync: full });
    expect(columnsOf(sql)).toEqual({ 'public.pet': { ...baseColumns, ownerId: 'integer' } });
    expect(tablesOf(sql)[0].columns).toContainEqual(['ownerId', 'integer', { required: true }]);
  });

  it('抽象实体没有表，不写', () => {
    const base = { ...probe({ name: 'value', type: 'string' }), name: 'Base', tableName: 'base', abstract: true };
    expect(Object.keys(columnsOf(entityTablesSql({ entities: [base, always], sync: full })))).toEqual([
      'public.always'
    ]);
  });
});

describe('entityTablesSql：参数不对就报错', () => {
  it('一个要同步的实体都没有：多半是拿了只存本机的那份配置', () => {
    const run = () =>
      entityTablesSql({ entities: [probe({ name: 'value', type: 'string' })], sync: { type: 'none', local } });
    expect(run).toThrow(SqlTemplateError);
    expect(run).toThrow(/no entity syncs/);
  });

  const pet = getEntityMetadata(
    declare({
      name: 'Pet',
      tableName: 'pet',
      relations: [{ name: 'owner', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Owner', mappedProperty: 'pets' }]
    })
  );

  it('外键指向的实体、多对多的另一端不在清单里', () => {
    expect(() => entityTablesSql({ entities: [pet], sync: full })).toThrow(/Pet\.owner.*public:Owner/);
    expect(() => entityTablesSql({ entities: [getEntityMetadata(Note)], sync: full })).toThrow(
      /Note\.books.*library:Book/
    );
  });

  it('外键指向的实体没有主键：定不了外键列的类型', () => {
    const propertyMap = new Map([['code', { name: 'code', type: 'string' }]]);
    const owner = { ...probe({ name: 'code', type: 'string' }), name: 'Owner', propertyMap };
    expect(() => entityTablesSql({ entities: [pet, owner], sync: full })).toThrow(/Owner: no primary property/);
  });

  it('多对多的另一端没有指回来的关系', () => {
    const lonely = { ...probe({ name: 'label', type: 'string' }), name: 'Tag', namespace: 'library', tableName: 'tag' };
    const entities = [Author, Book, Note].map(getEntityMetadata);
    expect(() => entityTablesSql({ entities: [...entities, lonely], sync: full })).toThrow(/Book\.tags.*library:Tag/);
  });

  it('没有叫 id 的属性：服务端按 id 定位行', () => {
    const keyed = probe({ name: 'value', type: 'string' });
    const propertyMap = new Map([['code', { name: 'code', type: 'string', primary: true }]]);
    expect(() => entityTablesSql({ entities: [{ ...keyed, propertyMap }], sync: full })).toThrow(/Probe.*"id"/);
  });

  it('两个实体用同一张表：一张表的日志只能记在一个实体名下', () => {
    const one = probe({ name: 'value', type: 'string' });
    expect(() => entityTablesSql({ entities: [one, { ...one, name: 'Copy' }], sync: full })).toThrow(
      /public\.probe.*Probe.*Copy/
    );
  });

  it('PostgreSQL 会截短的名字（超过 63 字节）', () => {
    const name = 'n'.repeat(64);
    expect(() => entityTablesSql({ entities: [probe({ name, type: 'string' })], sync: full })).toThrow(/63/);
  });
});

/** `scripts/supabase-change-log-rebuild-columns.spec.mjs` 用的应用：待办放在文件夹里，标签单独一张表 */
const upgraded = [
  declare({
    name: 'Folder',
    tableName: 'folders',
    properties: [{ name: 'name', type: PropertyType.string }],
    relations: [{ name: 'todos', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Todo', mappedProperty: 'folder' }]
  }),
  declare({
    name: 'Todo',
    tableName: 'todos',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'meta', type: PropertyType.json, nullable: true },
      { name: 'color', type: PropertyType.string, nullable: true },
      { name: 'size', type: PropertyType.integer, nullable: true }
    ],
    relations: [
      {
        name: 'folder',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'Folder',
        mappedProperty: 'todos',
        nullable: true
      }
    ]
  }),
  declare({ name: 'Tag', tableName: 'tags', properties: [{ name: 'label', type: PropertyType.string }] })
];

describe('entityTablesSql：输出', () => {
  const entities = [probe({ name: 'value', type: 'string' })];

  it('header 写在开头，默认末尾通知 PostgREST，notify: false 时不通知', () => {
    const sql = entityTablesSql({ entities, sync: full, header: ['照 src/entities 生成，不要手改'] });
    expect(sql.startsWith('-- 照 src/entities 生成，不要手改\n')).toBe(true);
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
    expect(entityTablesSql({ entities, sync: full, notify: false })).not.toContain('NOTIFY');
  });

  it('不带 BEGIN / COMMIT：升级命令已经包了一个事务，带了会提前提交', () => {
    expect(entityTablesSql({ entities, sync: full })).not.toMatch(/^(BEGIN|COMMIT);/m);
  });

  it('同样的定义每次生成的都一样；没有留下占位符', () => {
    const sql = entityTablesSql({ entities, sync: full });
    expect(entityTablesSql({ entities, sync: full })).toBe(sql);
    expect(sql).not.toContain('{{');
  });

  it('名字里有引号、反斜杠、$ 也照原样带进去，不会截断 SQL', () => {
    const odd = `it's "$tables$" \\ {{x}}`;
    const entity = { ...probe({ name: odd, type: 'string' }), tableName: odd };
    const sql = entityTablesSql({ entities: [entity], sync: full });
    expect(columnsOf(sql)).toEqual({ [`public.${odd}`]: { id: 'uuid', [odd]: 'varchar' } });
  });

  it('升级旧库的用例签入的那一份，和照实体定义生成的一字不差（改了模板就用 -u 重新生成）', async () => {
    const sql = entityTablesSql({ entities: upgraded.map(entity => getEntityMetadata(entity)), sync: full });
    await expect(sql).toMatchFileSnapshot('../../../scripts/__fixtures__/upgrade-entity-tables.sql');
  });
});
