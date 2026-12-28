import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  Entity,
  EntityBase,
  getEntityMetadata,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  RelationKind,
  SyncType,
  type UUID
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

/** 与 SQLite 侧 `shared-version-branch.suite.ts` 的同名一组对照。 */
describe('切分支只写净变化', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeEach(async () => {
    rx = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    adapter = await rx.getAdapter('pglite');
    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
  });

  afterEach(async () => {
    if (rx) await rx.disconnectAll();
  });

  const titleOf = async (id: UUID) =>
    (
      await adapter.getRepository(Todo).find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
      })
    )[0]?.title;

  /** 照拉取的写法改一行：只写表，不进变更日志 */
  const pulled = (id: string, title: string) => {
    const { namespace, name } = getEntityMetadata(Todo);
    const updates = new Map([[`${namespace}:${name}:${id}`, { patch: { title }, inversePatch: {} }]]);
    return adapter.mergeChanges({ inserts: new Map(), updates, deletes: new Map() }, undefined, true);
  };

  /** 在 main 上存一行 a，再分出 feature */
  const forked = async () => {
    const todo = new Todo();
    todo.title = 'a';
    await todo.save();
    await rx.versionManager.createBranch('feature');
    return todo;
  };

  const roundTrip = async () => {
    await rx.versionManager.switchBranch('feature');
    await rx.versionManager.switchBranch('main');
  };

  it('改了又改回去的字段：切走再切回来，拉来的值还在', async () => {
    const todo = await forked();
    todo.title = 'b';
    await todo.save();
    todo.title = 'a';
    await todo.save();
    await pulled(todo.id, 'remote');

    await roundTrip();
    expect(await titleOf(todo.id)).toBe('remote');
  });

  it('删掉又恢复的行：切走再切回来，拉来的值还在', async () => {
    const todo = await forked();
    const { id } = todo;
    await todo.remove();
    const [removal] = await adapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [{ field: 'type', operator: '=', value: 'DELETE' }] }
    });
    await rx.versionManager.restoreEntity(todo, { changeId: String(removal.id) });
    await pulled(id, 'remote');

    await roundTrip();
    expect(await titleOf(id)).toBe('remote');
  });

  it('删掉之后用同一个 id 另建的行：两边各看到自己的那一行，创建时间也是', async () => {
    const createdAtOf = async (id: UUID) =>
      (
        await adapter.getRepository(Todo).find({
          where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
        })
      )[0]?.createdAt.getTime();
    const todo = await forked();
    const { id } = todo;
    const first = await createdAtOf(id);
    await todo.remove();
    await new Promise(resolve => setTimeout(resolve, 5));
    const rebuilt = Object.assign(new Todo(), { id, title: 'rebuilt' });
    await rebuilt.save();
    const second = await createdAtOf(id);
    expect(second).not.toBe(first);

    await rx.versionManager.switchBranch('feature');
    expect([await titleOf(id), await createdAtOf(id)]).toEqual(['a', first]);
    await rx.versionManager.switchBranch('main');
    expect([await titleOf(id), await createdAtOf(id)]).toEqual(['rebuilt', second]);
  });
});

@Entity({
  name: 'Place',
  tableName: 'Place',
  properties: [{ name: 'slot', type: PropertyType.string }],
  indexes: [{ name: 'place_slot', properties: ['slot'], unique: true }]
})
class Place extends EntityBase {}

/** 按货位号挂在 `Place` 下面 */
@Entity({
  name: 'Parcel',
  tableName: 'Parcel',
  properties: [{ name: 'slot', type: PropertyType.string, nullable: true }],
  foreignKeys: [
    {
      name: 'parcel_place',
      properties: ['slot'],
      mappedEntity: 'Place',
      mappedProperties: ['slot'],
      onUpdate: OnUpdateAction.CASCADE,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Parcel extends EntityBase {}

@Entity({
  name: 'Folder',
  tableName: 'Folder',
  relations: [{ name: 'notes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Note', mappedProperty: 'folder' }]
})
class Folder extends EntityBase {}

@Entity({
  name: 'Note',
  tableName: 'Note',
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Folder',
      mappedProperty: 'notes',
      nullable: true,
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class Note extends EntityBase {}

type Name = 'Place' | 'Parcel' | 'Folder' | 'Note';

interface Saved {
  save(): Promise<unknown>;
  remove(): Promise<unknown>;
}

interface DynamicEntity {
  new (): Saved;
  get(id: string): Observable<Saved>;
}

/** 与 SQLite 侧 rx-adapter-electron 的 `switch-kept-references.spec.ts` 同一组对照。 */
describe('切分支：净变化里没变的外键列', () => {
  let rx: AiaoRx;
  let entities: ReturnType<typeof cloneEntityClasses>;

  beforeEach(async () => {
    entities = cloneEntityClasses([Place, Parcel, Folder, Note]);
    rx = new AiaoRx({
      dbName: generateDbName(),
      entities,
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
  });

  afterEach(async () => {
    if (rx) await rx.disconnectAll();
  });

  // `get` 与构造器都在实体类上，克隆出来的实体没有静态类型
  const classOf = (name: Name) =>
    entities[['Place', 'Parcel', 'Folder', 'Note'].indexOf(name)] as unknown as DynamicEntity;
  const find = async (name: Name, id: string) => await firstValueFrom(classOf(name).get(id));
  const create = async (name: Name, values: object, id: string = crypto.randomUUID()) => {
    await Object.assign(new (classOf(name))(), { ...values, id }).save();
    return id;
  };
  const update = async (name: Name, id: string, values: object) => {
    await Object.assign(await find(name, id), values).save();
  };

  /** 切走再切回，两头读到的都要和离开时一样 */
  const expectRoundTrip = async (read: () => Promise<unknown>, scenario: () => Promise<void>) => {
    const onMain = await read();
    await rx.versionManager.createBranch('feature');
    await rx.versionManager.switchBranch('feature');
    await scenario();
    const onFeature = await read();
    await rx.versionManager.switchBranch('main');
    expect(await read()).toEqual(onMain);
    await rx.versionManager.switchBranch('feature');
    expect(await read()).toEqual(onFeature);
  };

  /** 直接查表：实体缓存看不到数据库自己做的级联 */
  const columnOf = async (name: Name, column: string, id: string) => {
    const adapter = (await rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    const result = await adapter.query(`SELECT "${column}" FROM "public"."${name}" WHERE "id" = $1`, [id]);
    return result.rows[0];
  };

  it('接力改号：上级改走了它挂着的号，下级没变的外键照写', async () => {
    const t1 = await create('Place', { slot: 'a' });
    const t2 = await create('Place', { slot: 'b' });
    const parcel = await create('Parcel', { slot: 'a' });

    await expectRoundTrip(
      () => columnOf('Parcel', 'slot', parcel),
      async () => {
        await update('Place', t2, { slot: 'tmp' });
        await update('Place', t1, { slot: 'c' });
        await update('Place', t2, { slot: 'a' });
        await update('Parcel', parcel, { slot: 'a' });
        await update('Place', t2, { slot: 'd' });
        await update('Place', t2, { slot: 'a' });
        await update('Place', t1, { slot: 'e' });
      }
    );
  });

  it('上级删掉又用同一个 id 另建：置空过的外键照写回来', async () => {
    const folder = await create('Folder', {});
    const note = await create('Note', { folderId: folder });

    await expectRoundTrip(
      () => columnOf('Note', 'folderId', note),
      async () => {
        await (await find('Folder', folder)).remove();
        await new Promise(resolve => setTimeout(resolve, 5));
        await create('Folder', {}, folder);
        await update('Note', note, { folderId: folder });
      }
    );
  });
});
